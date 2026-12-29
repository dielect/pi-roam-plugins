// The pictures a mini app is given: files of the session, made small enough for a phone and kept with the mini app.
import { MOST, type Picture } from "./live.ts";

/** Twice what a phone shows, and what fits through a connection beside everything else. */
const LIMITS = { maxWidth: 1600, maxHeight: 1600, maxBytes: MOST.picture };
const FILE = 30 * 1024 * 1024;
type Env = {
	fileInfo(path: string, context: unknown): Promise<any>;
	readBinaryFile(path: string, context: unknown): Promise<any>;
};
type Images = { prepare(bytes: Uint8Array, mimeType: string, limits: typeof LIMITS): Promise<{ data: string; mimeType: string; resized?: { to: { width: number; height: number } } } | undefined> };

/** What the bytes are, whatever the file is called. */
function typeOf(bytes: Uint8Array): string | undefined {
	const begins = Buffer.from(bytes.subarray(0, 12)).toString("latin1");
	return begins.startsWith("\x89PNG") ? "image/png" : begins.startsWith("\xff\xd8\xff") ? "image/jpeg" : begins.startsWith("GIF8") ? "image/gif" : begins.startsWith("RIFF") && begins.endsWith("WEBP") ? "image/webp" : begins.startsWith("BM") ? "image/bmp" : undefined;
}
/** How large it is, from its own head. None: it doesn't say so where it is looked for. */
export function sizeOf(bytes: Buffer): { width: number; height: number } | undefined {
	switch (typeOf(bytes)) {
		case "image/png":
			return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
		case "image/gif":
			return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
		case "image/webp": {
			const form = bytes.toString("latin1", 12, 16);
			if (form === "VP8X") return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
			if (form === "VP8 ") return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
			const bits = bytes.readUInt32LE(21);
			return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
		}
		case "image/jpeg":
			for (let at = 2; at + 9 < bytes.length; at += 2 + bytes.readUInt16BE(at + 2)) {
				if (bytes[at] !== 0xff) return undefined;
				const mark = bytes[at + 1]!;
				if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
			}
	}
	return undefined;
}

/** Read and made ready, all of them, before any is kept. A failure says which one, and what to do. */
export async function prepared(paths: Readonly<Record<string, string | null>>, env: Env | undefined, images: Images, context: unknown): Promise<Picture[]> {
	const given = Object.entries(paths).filter((one): one is [string, string] => one[1] !== null);
	if (given.length > 0 && env === undefined) throw new Error("pictures: this session has no files to take them from");
	if (given.length > MOST.pictures) throw new Error(`pictures: a mini app has ${MOST.pictures} at most`);
	const all: Picture[] = [];
	for (const [id, path] of given) {
		const no = (why: string): never => { throw new Error(`pictures.${id}: ${path} ${why}`); };
		const info = await env!.fileInfo(path, context);
		if (!info.ok) no(`can't be read (${info.error.message})`);
		if (info.value.size > FILE) no(`has ${Math.round(info.value.size / 1024 / 1024)} MB, and ${FILE / 1024 / 1024} at most are taken`);
		const read = await env!.readBinaryFile(path, context);
		if (!read.ok) no(`can't be read (${read.error.message})`);
		const type = typeOf(read.value) ?? no("is no picture a mini app takes: make it a PNG, JPEG, WebP or GIF"), made = (await images.prepare(read.value, type, LIMITS)) ?? no("can't be opened as a picture");
		const { width, height } = made.resized?.to ?? sizeOf(Buffer.from(made.data, "base64")) ?? { width: 0, height: 0 };
		all.push({ id, type: made.mimeType, width, height, data: made.data });
	}
	return all;
}

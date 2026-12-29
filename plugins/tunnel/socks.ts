// What a browser says to its proxy (SOCKS5, RFC 1928, without a password: Chrome has none for it), and where it is to go.
import { lookup } from "node:dns/promises";
import { BlockList, connect, isIP, type Socket } from "node:net";
import type { Why } from "./contract.ts";

/** Names that a device's own pages use, which only its network knows, or which are somebody else's outside. */
export type Names = Map<string, string>;
type Asked =
	| { readonly kind: "phone"; readonly host: string; readonly port: number; accept(): void; refuse(why: Why): void }
	| { readonly kind: "direct"; join(): void };

const PRIVATE = new BlockList(), SERVER = new BlockList();
for (const [net, bits] of [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16]] as const) PRIVATE.addSubnet(net, bits, "ipv4");
// This server itself and what its provider tells it alone (169.254.169.254): no page has business there.
for (const [net, bits] of [["0.0.0.0", 8], ["127.0.0.0", 8], ["169.254.0.0", 16]] as const) SERVER.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10]] as const) SERVER.addSubnet(net, bits, "ipv6");
const within = (list: BlockList, address: string) => list.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

const CODES: Partial<Record<Why, number>> = { rule: 2, unreachable: 4, refused: 5, timeout: 6 };
const reply = (code: number) => Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]);

/** Exactly `count` bytes; what comes after them stays in the socket for whoever reads next. */
async function read(program: Socket, count: number): Promise<Buffer> {
	for (;;) {
		const bytes: Buffer | null = program.read(count);
		if (bytes !== null && bytes.length === count) return bytes;
		if (bytes !== null || program.readableEnded || program.destroyed) throw new Error("socks: cut short");
		await new Promise<void>((done) => {
			const go = () => {
				for (const what of ["readable", "end", "close"]) program.off(what, go);
				done();
			};
			for (const what of ["readable", "end", "close"]) program.on(what, go);
		});
	}
}

/** Its last word. What it says itself is read no more, and must not keep it from closing. */
const no = (program: Socket, bytes: Buffer): undefined => void program.resume().end(bytes);

/** `undefined`: it was told no. */
export async function negotiate(program: Socket, names: Names): Promise<Asked | undefined> {
	const clock = setTimeout(() => program.destroy(), 10_000);
	try {
		const [version, ways] = await read(program, 2);
		if (version !== 5) throw new Error("socks: not version 5");
		if (!(await read(program, ways!)).includes(0)) return no(program, Buffer.from([5, 255]));
		program.write(Buffer.from([5, 0]));
		const [, command, , kind] = await read(program, 4);
		const host = kind === 1 ? (await read(program, 4)).join(".")
			: kind === 3 ? (await read(program, (await read(program, 1))[0]!)).toString("latin1").toLowerCase().replace(/\.$/, "")
			: kind === 4 ? (await read(program, 16)).toString("hex").replace(/(.{4})(?!$)/g, "$1:") : undefined;
		if (host === undefined) return no(program, reply(8));
		const port = (await read(program, 2)).readUInt16BE();
		if (command !== 1) return no(program, reply(7));
		return await where(program, names.get(host) ?? host, port);
	} finally {
		clearTimeout(clock);
	}
}

async function where(program: Socket, host: string, port: number): Promise<Asked | undefined> {
	const refuse = (why: Why) => no(program, reply(CODES[why] ?? 1));
	const through = (address: string): Asked => ({ kind: "phone", host: address, port, accept: () => void program.write(reply(0)), refuse });
	const found = isIP(host) !== 0 ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true }).catch(() => []);
	const near = found.find(({ address }) => within(PRIVATE, address));
	if (near !== undefined) return through(near.address);
	const far = found.filter(({ address }) => !within(SERVER, address));
	if (far.length === 0) return refuse("unreachable");
	// The very addresses that were looked at: a second question could have another answer.
	const there = connect({ host, port, allowHalfOpen: true, noDelay: true, lookup: (_name, _options, done) => done(null, far) });
	const lost = new Promise<string>((done) => there.once("error", (error: NodeJS.ErrnoException) => done(error.code ?? "")));
	there.on("error", () => program.destroy());
	program.once("close", () => there.destroy());
	const failed = await Promise.race([lost, new Promise<undefined>((done) => there.once("connect", () => done(undefined)))]);
	if (failed !== undefined) return refuse(failed === "ECONNREFUSED" ? "refused" : failed === "ETIMEDOUT" ? "timeout" : "unreachable");
	return {
		kind: "direct",
		join: () => {
			program.write(reply(0));
			program.pipe(there).pipe(program);
			there.once("close", () => program.destroySoon());
		},
	};
}

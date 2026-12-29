// OpenAI's image API, as it and many others speak it: `images/generations`, and `images/edits` where pictures go along.
import type { AssistantImages, ImageApi, ImageModel as Model, ImagesContext, ImagesOptions } from "@earendil-works/pi-roam/v1/worker";

/** What one picture may weigh, in bytes. */
const MOST = 50 * 1024 * 1024;

export const generateImages = async (model: Model<ImageApi>, context: ImagesContext, options: ImagesOptions = {}): Promise<AssistantImages> => {
	const answer = { api: model.api, provider: model.provider, model: model.id, output: [], timestamp: Date.now() };
	try {
		return { ...answer, ...(await ask(model, context, options)), stopReason: "stop" };
	} catch (error) {
		const stopped = options.signal?.aborted === true;
		return { ...answer, stopReason: stopped ? "aborted" : "error", errorMessage: stopped ? "stopped" : without(reasonOf(error), options.apiKey) };
	}
};

async function ask(model: Model<ImageApi>, context: ImagesContext, options: ImagesOptions): Promise<Pick<AssistantImages, "output" | "usage">> {
	const prompt = context.input.flatMap((one) => (one.type === "text" ? [one.text] : [])).join("\n\n").trim();
	if (prompt === "") throw new Error("an image needs a prompt: a text block in `input`");
	const pictures = context.input.flatMap((one) => (one.type === "image" ? [one] : []));
	const size = sizeOf(model.id, options.size, options.aspectRatio), asked: Record<string, string> = { model: model.id, prompt, ...(size === undefined ? {} : { size }) };
	const headers = new Headers();
	for (const [name, value] of Object.entries(options.headers ?? {})) if (typeof value === "string") headers.set(name, value);
	if (options.apiKey) headers.set("authorization", `Bearer ${options.apiKey}`);
	let body: string | FormData;
	if (pictures.length === 0) {
		headers.set("content-type", "application/json");
		body = JSON.stringify(asked);
	} else {
		body = new FormData();
		for (const [name, value] of Object.entries(asked)) body.set(name, value);
		pictures.forEach((one, index) => (body as FormData).append(pictures.length === 1 ? "image" : "image[]", new Blob([Buffer.from(one.data, "base64")], { type: one.mimeType }), `${index + 1}.${one.mimeType.split("/")[1] ?? "png"}`));
	}
	// Once: every one of them is paid for.
	const response = await fetch(`${model.baseUrl.replace(/\/+$/, "")}/images/${pictures.length === 0 ? "generations" : "edits"}`, { method: "POST", headers, body, ...(options.signal === undefined ? {} : { signal: options.signal }) });
	const text = await response.text();
	let told: any;
	try {
		told = JSON.parse(text);
	} catch {}
	if (!response.ok) throw new Error(refusal(response.status, told, text, pictures.length > 0));
	const all = Array.isArray(told?.data) ? told.data : [];
	const output = await Promise.all(all.map((one: any) => pictureOf(one, options.signal)));
	if (output.length === 0) throw new Error("the server answered without an image");
	const usage = usageOf(told.usage);
	return { output, ...(usage === undefined ? {} : { usage }) };
}

/** As the server gave it, or from where it says it is: that is asked without the key, which is not for anybody else. */
async function pictureOf(one: any, signal: AbortSignal | undefined): Promise<{ type: "image"; data: string; mimeType: string }> {
	let bytes: Buffer;
	const given = typeof one?.b64_json === "string" ? one.b64_json : typeof one?.url === "string" && one.url.startsWith("data:") ? one.url : undefined;
	if (given !== undefined) bytes = Buffer.from(given.replace(/^data:[^,]*,/, ""), "base64");
	else {
		if (typeof one?.url !== "string" || !/^https?:\/\//.test(one.url)) throw new Error("the server answered without an image");
		const response = await fetch(one.url, signal === undefined ? {} : { signal });
		if (!response.ok) throw new Error(`the image could not be fetched from where the server put it (${response.status})`);
		if (Number(response.headers.get("content-length") ?? 0) > MOST) throw new Error("the image is too large");
		bytes = Buffer.from(await response.arrayBuffer());
	}
	if (bytes.length > MOST) throw new Error("the image is too large");
	const mimeType = typeOf(bytes);
	if (mimeType === undefined) throw new Error("the server answered with something that is no image");
	return { type: "image", data: bytes.toString("base64"), mimeType };
}

/** By what it begins with: servers often say nothing of it, or something wrong. */
function typeOf(bytes: Buffer): string | undefined {
	const begins = bytes.subarray(0, 12).toString("latin1");
	return begins.startsWith("\x89PNG") ? "image/png" : begins.startsWith("\xff\xd8\xff") ? "image/jpeg" : begins.startsWith("GIF8") ? "image/gif" : begins.startsWith("RIFF") && begins.endsWith("WEBP") ? "image/webp" : undefined;
}

/** Pixels, which these servers want, for a shape. Without one the server has its own. */
export function sizeOf(model: string, size: string | undefined, shape: string | undefined): string | undefined {
	if (size !== undefined && /^\d+x\d+$/.test(size)) return size;
	const [wide, high] = (shape ?? "").split(":").map(Number);
	if (!wide || !high) return undefined;
	if (wide === high) return "1024x1024";
	const long = /dall-e-3/i.test(model) ? 1792 : 1536;
	return wide > high ? `${long}x1024` : `1024x${long}`;
}

function usageOf(told: any): AssistantImages["usage"] | undefined {
	const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);
	const input = count(told?.input_tokens), output = count(told?.output_tokens);
	return input + output === 0 ? undefined : { input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
}

function refusal(status: number, told: any, text: string, edits: boolean): string {
	const said = [told?.error?.message, told?.error, told?.message].find((one) => typeof one === "string") ?? (/^\s*</.test(text) ? "" : text);
	const what = status === 404 || status === 405 ? `this server has no ${edits ? "way to change images" : "image API"} at this address, or not this model` : status === 401 || status === 403 ? "the server does not take the key" : "the server refused";
	return `${what} (${status})${said === "" ? "" : `: ${said.slice(0, 500)}`}`;
}
function reasonOf(error: unknown): string {
	if (!(error instanceof Error)) return String(error);
	const cause = error.cause instanceof Error ? error.cause.message : "";
	return error.message === "fetch failed" ? `the server cannot be reached${cause === "" ? "" : `: ${cause}`}` : error.message;
}
const without = (text: string, key: string | undefined) => (key ? text.replaceAll(key, "•••") : text);

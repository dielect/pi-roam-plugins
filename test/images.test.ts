// The image model: what goes to a server, by itself, and in a real Pi Roam, by its own image tool.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { agentTool, BACKGROUND_CONTEXT as context, ThingsList, until, uuidv7, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { ModelToolsKind } from "@earendil-works/pi-roam/v1/model-tools";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, person, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { About, Choice, ImageModel, VERSION } from "../plugins/images/contract.ts";
import { LIGHT } from "../plugins/images/lighter.ts";
import { generateImages, sizeOf } from "../plugins/images/openai.ts";
import manifest from "../plugins/images/plugin.json" with { type: "json" };

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", KEY = "sk-secret-1";
type Asked = { path: string; key: string | undefined; type: string; body: string };

/** Speaks OpenAI's image API: takes only `KEY`, and has `by-address` put its image somewhere else. */
async function painter() {
	const asked: Asked[] = [];
	const server = createServer(async (request, response) => {
		const parts: Buffer[] = [];
		for await (const part of request) parts.push(part as Buffer);
		const one = { path: request.url!, key: request.headers.authorization, type: request.headers["content-type"] ?? "", body: Buffer.concat(parts).toString("latin1") };
		asked.push(one);
		const say = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
		if (one.path === "/elsewhere.png") return response.writeHead(200, { "content-type": "application/octet-stream" }).end(Buffer.from(PNG, "base64"));
		if (!one.path.startsWith("/v1/images/")) return response.writeHead(404, { "content-type": "text/html" }).end("<h1>nothing here</h1>");
		if (one.key !== `Bearer ${KEY}`) return say(401, { error: { message: `no such key: ${one.key?.slice(7)}` } });
		if (one.body.includes("hang")) return;
		if (one.body.includes("by-address")) return say(200, { data: [{ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/elsewhere.png` }] });
		if (one.body.includes("no-image")) return say(200, { data: [{ b64_json: Buffer.from("just words").toString("base64") }] });
		say(200, { data: [{ b64_json: PNG }], usage: { input_tokens: 5, output_tokens: 7 } });
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	return { asked, address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, close: () => (server.closeAllConnections(), server.close()) };
}
const modelAt = (baseUrl: string, id = "paint-1"): any => ({ type: "image", id, name: id, api: "openai-images", provider: "p", baseUrl, input: ["text", "image"], output: ["image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
const text = (words: string) => ({ type: "text" as const, text: words });

test("what goes to the server, and what comes of it", async () => {
	const server = await painter();
	try {
		const made = await generateImages(modelAt(server.address), { input: [text("a sea")] }, { apiKey: KEY, aspectRatio: "16:9", size: "1K" });
		assert.deepEqual([made.stopReason, made.output, made.usage?.totalTokens], ["stop", [{ type: "image", data: PNG, mimeType: "image/png" }], 12]);
		assert.deepEqual([server.asked[0]!.path, JSON.parse(server.asked[0]!.body)], ["/v1/images/generations", { model: "paint-1", prompt: "a sea", size: "1536x1024" }]);
		// Pictures go along as files.
		await generateImages(modelAt(`${server.address}/`), { input: [text("at night"), { type: "image", data: PNG, mimeType: "image/png" }] }, { apiKey: KEY });
		assert.equal(server.asked[1]!.path, "/v1/images/edits");
		assert.ok(server.asked[1]!.type.startsWith("multipart/form-data") && server.asked[1]!.body.includes('name="image"; filename="1.png"'));
		// Where it lies elsewhere, the key doesn't go there.
		const far = await generateImages(modelAt(server.address, "by-address"), { input: [text("x")] }, { apiKey: KEY });
		assert.equal((far.output[0] as any).mimeType, "image/png");
		assert.equal(server.asked.find(({ path }) => path === "/elsewhere.png")!.key, undefined);
		const wrong = async (at: string, key: string, words = "x", model = "paint-1") => {
			const { stopReason, errorMessage, output } = await generateImages(modelAt(at, model), { input: [text(words)] }, { apiKey: key });
			assert.deepEqual([stopReason, output], ["error", []]);
			return errorMessage!;
		};
		const refused = await wrong(server.address, "sk-other");
		assert.match(refused, /does not take the key \(401\)/);
		assert.ok(!refused.includes("sk-other"), "a key is in no message");
		assert.match(await wrong(server.address.replace("/v1", ""), KEY), /no image API.*\(404\)$/);
		assert.match(await wrong(server.address, KEY, "x", "no-image"), /something that is no image/);
		assert.match(await wrong("http://127.0.0.1:1/v1", KEY), /cannot be reached/);
		assert.match(await wrong(server.address, KEY, " "), /needs a prompt/);
		const stop = new AbortController(), waits = generateImages(modelAt(server.address), { input: [text("hang")] }, { apiKey: KEY, signal: stop.signal });
		setTimeout(() => stop.abort(), 50);
		assert.equal((await waits).stopReason, "aborted");
	} finally {
		server.close();
	}
	assert.deepEqual([sizeOf("m", undefined, undefined), sizeOf("m", "2K", "1:1"), sizeOf("m", "512x512", "1:1"), sizeOf("dall-e-3", undefined, "9:16")], [undefined, "1024x1024", "512x512", "1024x1792"]);
});

const PLUGIN = fileURLToPath(new URL("../plugins/images/", import.meta.url));
const LIST = `tools.${agentTool(ModelToolsKind.name, "models")}`, PAINT = `tools.${agentTool(ModelToolsKind.name, "generate-images")}`;
/** As an agent would: whoever is ours of all image models there are, and one image by it. */
const paints = callAnswer("codemode", { code: `const all = await ${LIST}({ type: "image" }); const mine = all.find((one) => one.models.some(({ name }) => name === "Painter")); if (mine === undefined) return { all }; const { output, images, stopReason, errorMessage } = await ${PAINT}({ provider: mine.provider, model: mine.models[0].model, input: [{ type: "text", text: "a sea" }] }); return { found: mine.models[0].model, kinds: output.map(({ type }) => type), images, stopReason, errorMessage };` });

test("Pi Roam's own tool paints with it, once it is chosen, and no more after", { timeout: 90_000 }, async () => {
	const paper = await painter(), other = await painter();
	const server: any = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	try {
		const me = await owner(server, context), pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const provider = await testModelProvider(server, { workspace: pi, by: me, script: [paints, "one", paints, "two", paints, "three"] }, context);
		const as = async (who: any, work: (ctx: any) => Promise<any>) => (await server.client(who, context)).root(work, context);
		const make = async (ctx: any, workspace: string, kind: string, name: string, input: object) => (await (withTicks(await ctx.get(Workspace, { workspace } as never), "make" as never) as any).makeWorkspace({ kind, name, input }, ctx)).workspace;
		const session = await as(me, async (ctx) => {
			const machine = ((await until((await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" })).list, () => true, ctx)) as any).rows[0].thing;
			return make(ctx, await make(ctx, pi, Project.name, "项目", { machine, folder: process.cwd() }), SessionWorkspace.name, "会话", { model: { provider, model: ids.model("faux-1"), thinking: "off" } });
		});
		const say = (answer: string) => as(me, async (ctx) => {
			const talk: any = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN } as never), { view } = withTicks(talk, "read" as never) as any;
			await (withTicks(talk, "send" as never) as any).submit({ parts: ["go"], whenBusy: "steer", requestId: uuidv7() }, ctx);
			const now: any = await until(view, (value: any) => JSON.stringify((value?.entries ?? []).filter(({ kind }: any) => kind === "pi.assistant").at(-1) ?? "").includes(`"${answer}"`), ctx);
			return JSON.stringify(now.entries.filter(({ kind }: any) => kind === "pi.tool-result").at(-1).model[0].content);
		});
		const choice = (work: (choice: any, ctx: any) => Promise<any>, who: any = me) => as(who, async (ctx) => work(await ctx.get(Choice, {}), ctx));
		const chosen = () => choice((it, ctx) => until(it.chosen, () => true, ctx) as any);
		const code = (want: string) => (error: any) => String(error.code).endsWith(want);
		const wish = { model: "paint-1", name: "Painter", address: `${paper.address}/`, source: "p1" };

		await as(me, async (ctx) => assert.equal(await (await ctx.get(About, {})).version({}, ctx), VERSION));
		assert.equal(manifest.version, VERSION);
		assert.equal(await chosen(), null);
		await assert.rejects(choice((it, ctx) => it.choose(wish, ctx)), code("key-needed"));
		await assert.rejects(choice((it, ctx) => it.choose({ ...wish, address: "http://a:b@x.example", key: "" }, ctx)));
		await choice((it, ctx) => it.choose({ ...wish, key: KEY }, ctx));
		assert.deepEqual(await chosen(), { ...wish, address: paper.address }, "and no key in it");

		const first = await say("one");
		assert.match(first, /paint-1/);
		assert.match(first, /stop/);
		assert.match(first, /\.png/);
		assert.deepEqual([paper.asked.length, paper.asked[0]!.key], [1, `Bearer ${KEY}`]);

		// Another model there keeps the key; another address has none of it.
		await choice((it, ctx) => it.choose({ ...wish, model: "paint-2" }, ctx));
		await assert.rejects(choice((it, ctx) => it.choose({ ...wish, address: other.address }, ctx)), code("key-needed"));
		assert.match(await say("two"), /paint-2/);
		assert.deepEqual([paper.asked[1]!.key, other.asked.length], [`Bearer ${KEY}`, 0]);

		await assert.rejects(choice((it, ctx) => it.none(ctx), await person(server, { name: "guest" }, context)), "for owners alone");
		await choice((it, ctx) => it.none(ctx));
		assert.equal(await chosen(), null);
		assert.doesNotMatch(await say("three"), /paint/);
		assert.equal(paper.asked.length, 2);
		// Nor is the key anywhere in what the server wrote down.
		const files = (at: string): string[] => readdirSync(at, { withFileTypes: true }).flatMap((one) => (one.isDirectory() ? files(join(at, one.name)) : one.isFile() ? [join(at, one.name)] : []));
		if (server.dataDir) for (const file of files(server.dataDir)) assert.ok(!readFileSync(file).includes(KEY), file);
	} finally {
		await server.close(context);
		paper.close();
		other.close();
	}
});

/** Noise, which no PNG makes smaller: as heavy as a picture of its size can be. */
function noise(wide: number, high: number): Buffer {
	const part = (name: string, data: Buffer) => {
		const named = Buffer.concat([Buffer.from(name), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
		size.writeUInt32BE(data.length);
		sum.writeUInt32BE(crc32(named));
		return Buffer.concat([size, named, sum]);
	};
	const head = Buffer.alloc(13);
	head.writeUInt32BE(wide, 0);
	head.writeUInt32BE(high, 4);
	head.set([8, 2], 8);
	const rows = Buffer.concat(Array.from({ length: high }, () => Buffer.concat([Buffer.from([0]), randomBytes(wide * 3)])));
	return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), part("IHDR", head), part("IDAT", deflateSync(rows, { level: 1 })), part("IEND", Buffer.alloc(0))]);
}

test("a heavy picture that an agent looks at is light in the conversation, and whole on its disk", { timeout: 90_000 }, async () => {
	const folder = mkdtempSync(join(tmpdir(), "roam-images-")), heavy = join(folder, "heavy.png"), medium = join(folder, "medium.png"), small = join(folder, "small.png"), painted = noise(1100, 900);
	assert.ok(painted.length > 2_500_000);
	writeFileSync(heavy, painted);
	// A script of Pi Roam's can't hold much more of a picture than this.
	writeFileSync(medium, noise(700, 600));
	writeFileSync(small, noise(200, 100));
	const looks = (path: string) => callAnswer("read", { path }), shows = callAnswer("codemode", { code: `image(await tools.read({ path: ${JSON.stringify(medium)} }))` });
	const server: any = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	try {
		const me = await owner(server, context), pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const provider = await testModelProvider(server, { workspace: pi, by: me, script: [looks(heavy), "one", looks(small), "two", shows, "three"] }, context);
		await (await server.client(me, context)).root(async (ctx: any) => {
			const make = async (workspace: string, kind: string, name: string, input: object) => (await (withTicks(await ctx.get(Workspace, { workspace } as never), "make" as never) as any).makeWorkspace({ kind, name, input }, ctx)).workspace;
			const machine = ((await until((await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" })).list, () => true, ctx)) as any).rows[0].thing;
			const session = await make(await make(pi, Project.name, "项目", { machine, folder }), SessionWorkspace.name, "会话", { model: { provider, model: ids.model("faux-1"), thinking: "off" } });
			const talk: any = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN } as never), read = withTicks(talk, "read" as never) as any;
			/** The picture that the model got last, and its bytes. */
			const seen = async (answer: string) => {
				await (withTicks(talk, "send" as never) as any).submit({ parts: ["go"], whenBusy: "steer", requestId: uuidv7() }, ctx);
				const now: any = await until(read.view, (value: any) => JSON.stringify((value?.entries ?? []).filter(({ kind }: any) => kind === "pi.assistant").at(-1) ?? "").includes(`"${answer}"`), ctx);
				const result = now.entries.filter(({ kind }: any) => kind === "pi.tool-result").at(-1), picture = result.model[0].content.find(({ type }: any) => type === "image");
				assert.ok(picture, JSON.stringify(result.model[0].content));
				const bytes: Uint8Array = await read.image(picture.ref, ctx);
				return { type: picture.mimeType, size: [picture.width, picture.height], weighs: Math.ceil(bytes.length / 3) * 4 };
			};
			for (const [answer, type, size] of [["one", "image/jpeg", [1100, 900]], ["two", "image/png", [200, 100]], ["three", "image/jpeg", [700, 600]]] as const) {
				const got = await seen(answer);
				assert.deepEqual([got.type, got.size], [type, size], answer);
				assert.ok(got.weighs <= LIGHT, `${answer}: ${got.weighs}`);
			}
		}, context);
		assert.ok(readFileSync(heavy).equals(painted), "the file is left alone");
	} finally {
		await server.close(context);
		rmSync(folder, { recursive: true, force: true });
	}
});

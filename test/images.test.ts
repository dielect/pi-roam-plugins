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
import { CredentialSignIn, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { ModelToolsKind } from "@earendil-works/pi-roam/v1/model-tools";
import { CompatibleKind } from "@earendil-works/pi-roam/v1/providers";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, person, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { About, Choice, ImageModel, VERSION } from "../plugins/images/contract.ts";
import { GONE, LIGHT, leaves, TOGETHER } from "../plugins/images/lighter.ts";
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

test("which pictures stay behind", () => {
	const of = (...all: [weight: number, turn: number][]) => [...leaves(all.map(([weight, turn]) => ({ weight: weight * LIGHT, turn })))];
	assert.deepEqual(of(), []);
	assert.deepEqual(of([1, 0], [1, 0], [1, 1], [1, 2]), [], "as much as there may be");
	// The old make way, to half of it; with the next one none has to go again, so that the request begins as it did.
	assert.deepEqual(of([1, 0], [1, 1], [1, 2], [1, 3], [1, 4]), [0, 1, 2]);
	assert.deepEqual(of([1, 0], [1, 1], [1, 2], [1, 3], [1, 4], [1, 5], [1, 6]), [0, 1, 2]);
	// What came together stays together, as long as it can.
	assert.deepEqual(of([1, 0], [1, 1], [1, 2], [1, 2], [1, 2], [1, 2]), [0, 1]);
	assert.deepEqual(of([1, 0], [1, 0], [1, 0], [1, 0], [1, 0], [1, 0]), [0, 1]);
	assert.deepEqual(of([9, 0]), [], "one alone goes, whatever it weighs");
});

/** Speaks OpenAI's chat API and takes no request above `most` bytes, as many servers do. */
async function narrow(most: number) {
	const taken: any[] = [], refused: number[] = [];
	const server = createServer(async (request, response) => {
		const parts: Buffer[] = [];
		for await (const part of request) parts.push(part as Buffer);
		const body = Buffer.concat(parts);
		if (!request.url!.endsWith("/chat/completions")) return response.writeHead(200, { "content-type": "application/json" }).end('{"object":"list","data":[]}');
		if (body.length > most) {
			refused.push(body.length);
			return response.writeHead(413, { "content-type": "text/plain" }).end("Request Entity Too Large");
		}
		const asked = JSON.parse(body.toString()), last = asked.messages.at(-1), path = last.role === "user" ? JSON.stringify(last.content).match(/open (\/[^\s"]+)/)?.[1] : undefined;
		if (path === undefined) taken.push(asked);
		response.writeHead(200, { "content-type": "text/event-stream" });
		const chunk = (delta: object, finish_reason: string | null) => response.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "eyes", choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
		if (path === undefined) chunk({ role: "assistant", content: `answer ${taken.length}` }, null);
		else chunk({ role: "assistant", tool_calls: [{ index: 0, id: `call-${taken.length}`, type: "function", function: { name: "read", arguments: JSON.stringify({ path }) } }] }, null);
		chunk({}, path === undefined ? "stop" : "tool_calls");
		response.end("data: [DONE]\n\n");
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	return { taken, refused, address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, close: () => (server.closeAllConnections(), server.close()) };
}

test("many heavy pictures go through a server that takes little, and stay as they are for a person", { timeout: 90_000 }, async () => {
	const folder = mkdtempSync(join(tmpdir(), "roam-images-")), names = Array.from({ length: 7 }, (_, index) => `shot${index}.png`), eyes = await narrow(7_000_000);
	for (const name of names) writeFileSync(join(folder, name), noise(1000, 800));
	const server: any = await testServer({ plugins: [PLUGIN] }, context);
	try {
		const me = await owner(server, context), pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
		await (await server.client(me, context)).root(async (ctx: any) => {
			const making = async (workspace: string) => withTicks(await ctx.get(Workspace, { workspace } as never), "make" as never) as any;
			const make = async (workspace: string, kind: string, name: string, input: object) => (await (await making(workspace)).makeWorkspace({ kind, name, input }, ctx)).workspace;
			const flows: any = await ctx.get(CredentialSignIn, {});
			const connects = async (tries = 5): Promise<string> => {
				const attempt = await flows.start({ flow: flowOf(CompatibleKind), method: "api_key" }, ctx);
				const asks: any = await until(flows.attempt, (now: any) => now?.attempt === attempt && now.prompt != null, ctx);
				await flows.answer({ prompt: asks.prompt.prompt, value: "sk-eyes" }, ctx);
				await until(flows.attempt, (now: any) => now?.attempt === attempt && now.status === "done", ctx);
				try {
					return (await (await making(pi)).makeThing({ kind: CompatibleKind.name, name: "Eyes", input: { attempt, connection: { api: "openai-completions", baseUrl: eyes.address } } }, ctx)).thing;
				} catch (error: any) {
					// A server that has only just started may not have its vault yet; to try again is what Pi Roam says of it.
					if (tries === 1 || !String(error.code).endsWith("vault-failed")) throw error;
					await new Promise((done) => setTimeout(done, 300));
					return connects(tries - 1);
				}
			};
			const provider = await connects();
			const configure: any = withTicks(await ctx.get(CompatibleKind.contract, { workspace: pi, thing: provider } as never) as never, "configure" as never);
			const { connection, modelOverrides, revision }: any = await until(configure.config, () => true, ctx);
			await configure.replaceConfig({ revision, config: { ...connection, models: [{ id: "eyes", name: "Eyes", reasoning: false, input: ["text", "image"], contextWindow: 200_000, maxTokens: 1000 }], modelOverrides } }, ctx);
			const machine = ((await until((await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" })).list, () => true, ctx)) as any).rows[0].thing;
			const session = await make(await make(pi, Project.name, "项目", { machine, folder }), SessionWorkspace.name, "会话", { model: { provider, model: ids.model("eyes"), thinking: "off" } });
			const talk: any = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN } as never), read = withTicks(talk, "read" as never) as any;
			let asked = 0;
			/** What the model got of it, as it went over the wire. */
			const say = async (words: string, ...shown: string[]) => {
				const answer = `answer ${++asked}`;
				await (withTicks(talk, "send" as never) as any).submit({ parts: [words, ...shown.flatMap((name) => [" ", { kind: "mention", type: "pi.files.file", subject: { machine, path: join(folder, name) }, label: name }])], whenBusy: "steer", requestId: uuidv7() }, ctx);
				const now: any = await until(read.view, (value: any) => JSON.stringify((value?.entries ?? []).filter(({ kind }: any) => kind === "pi.assistant").at(-1) ?? "").match(new RegExp(`"${answer}"|"stopReason":"error"`)) !== null, ctx);
				const messages = eyes.taken.at(-1)?.messages ?? [], parts = messages.flatMap(({ content }: any) => (Array.isArray(content) ? content : []));
				return { now, messages, pictures: parts.filter(({ type }: any) => type === "image_url").map(({ image_url }: any) => image_url.url as string), gone: parts.filter(({ text }: any) => text === GONE).length };
			};
			const first = await say("look", ...names.slice(0, 4));
			assert.deepEqual([eyes.refused, first.pictures.length, first.gone], [[], 4, 0]);
			assert.ok(first.pictures.every((one: string) => one.startsWith("data:image/jpeg;base64,")));
			// In the conversation they are as they came.
			const entry = first.now.entries.find(({ kind }: any) => kind === "pi.harness.input"), part = entry.model[0].content.findIndex(({ type, emptied }: any) => type === "image" || emptied?.type === "image");
			assert.equal((await read.image({ kind: "entry", entry: entry.id, message: 0, part }, ctx))[0], 0x89);

			const second = await say("look", ...names.slice(4));
			assert.deepEqual([eyes.refused, second.pictures.length, second.gone], [[], 3, 4], "the new ones, and none of before");
			assert.ok(second.pictures.reduce((sum: number, one: string) => sum + one.length, 0) <= TOGETHER + 100);
			const third = await say("go on");
			assert.deepEqual([eyes.refused, third.pictures], [[], second.pictures]);
			assert.equal(JSON.stringify(third.messages.slice(0, second.messages.length)), JSON.stringify(second.messages), "it begins as the one before did");

			// One that the agent opens itself.
			const fourth = await say(`open ${join(folder, names[0]!)}`), result = fourth.now.entries.filter(({ kind }: any) => kind === "pi.tool-result").at(-1), content = result.model[0].content, at = content.findIndex(({ type }: any) => type === "image");
			assert.deepEqual(eyes.refused, []);
			assert.ok(fourth.pictures.at(-1)!.startsWith("data:image/jpeg;base64,") && fourth.pictures.at(-1)!.length <= LIGHT + 100);
			assert.ok(Buffer.from(await read.image(content[at].ref, ctx)).equals(readFileSync(join(folder, names[0]!))), "a person sees it whole");
		}, context);
	} finally {
		await server.close(context);
		eyes.close();
		rmSync(folder, { recursive: true, force: true });
	}
});

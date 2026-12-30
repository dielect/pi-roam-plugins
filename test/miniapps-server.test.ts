// Mini apps in a real Pi Roam: an agent makes one, a person uses it, and it outlives its session.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, uuidv7, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, person, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { MiniAppsKind } from "../plugins/miniapps/contract.ts";
import { AboutApps, LiveApp, VERSION } from "../plugins/miniapps/live.ts";
import { device, HERE } from "./device.ts";
import manifest from "../plugins/miniapps/plugin.json" with { type: "json" };

const PLUGIN = fileURLToPath(new URL("../plugins/miniapps/", import.meta.url)), TOOL = "shanhai__miniapps__miniapp__";
const runs = (code: string) => callAnswer("codemode", { code: `${code.replaceAll("app.", `tools.${TOOL}`)}` });
const TODOS = JSON.stringify(readFileSync(new URL("miniapps/todos.js", import.meta.url), "utf8"));
const words = (result: any) => JSON.stringify(result.content);

async function world(script: any[], body: (it: any) => Promise<void>, folder = process.cwd()) {
	const server: any = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	try {
		const me = await owner(server, context), pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const provider = await testModelProvider(server, { workspace: pi, by: me, script }, context);
		const as = async (who: any, work: (ctx: any) => Promise<any>) => (await server.client(who, context)).root(work, context);
		const ticks = async (ctx: any, workspace: string, name: string) => withTicks(await ctx.get(Workspace, { workspace } as never), name as never) as any;
		const make = async (ctx: any, workspace: string, kind: string, name: string, input: object) => (await (await ticks(ctx, workspace, "make")).makeWorkspace({ kind, name, input }, ctx)).workspace;
		const place = await as(me, async (ctx) => {
			const machine = ((await until((await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" })).list, () => true, ctx)) as any).rows[0].thing;
			return make(ctx, pi, Project.name, "项目", { machine, folder });
		});
		const session = await as(me, (ctx) => make(ctx, place, SessionWorkspace.name, "会话", { model: { provider, model: ids.model("faux-1"), thinking: "off" } }));
		const say = (answer: string) => as(me, async (ctx) => {
			const talk: any = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN } as never), { view } = withTicks(talk, "read" as never) as any;
			await (withTicks(talk, "send" as never) as any).submit({ parts: ["go"], whenBusy: "steer", requestId: uuidv7() }, ctx);
			const now: any = await until(view, (value: any) => JSON.stringify((value?.entries ?? []).filter(({ kind }: any) => kind === "pi.assistant").at(-1) ?? "").includes(`"${answer}"`), ctx);
			return now.entries.filter(({ kind }: any) => kind === "pi.tool-result").map((entry: any) => entry.model[0]).at(-1);
		});
		const appIn = async (ctx: any, workspace = session) => {
			const { list }: any = await ctx.get(ThingsList, { workspace, kind: LiveApp.name, from: "" } as never), thing = idOf(LiveApp, ((await until(list, (now: any) => now.rows.length > 0, ctx)) as any).rows[0])!;
			const ref: any = await ctx.get(LiveApp.contract, { workspace, thing } as never);
			await until(ref.state, (state: any) => state.kind !== "loading", ctx);
			return { ref, thing, read: withTicks(ref, "read" as never) as any, use: withTicks(ref, "use" as never) as any };
		};
		await body({ server, me, pi, as, say, appIn, session, place, ticks });
	} finally {
		await server.close(context);
	}
}

test("an agent makes a mini app, a person uses it, and both have the same data", { timeout: 25_000 }, () => world([
	runs(`const made = await app.make({ source: ${TODOS}, ops: [{ op: "add", list: "todos", id: "a", fields: { name: "甲", day: "2026-12-28", done: false } }] }); store("app", made.app); return made;`), "one",
	runs("return await app.look({ app: load('app') });"), "two",
	runs(`return await app.edit({ app: load('app'), edits: [{ old: "todo.done = !todo.done", new: "todo.dome = !todo.done" }] });`), "three",
	runs(`return await app.edit({ app: load('app'), edits: [{ old: "这周的待办", new: "全部待办" }] });`), "four",
], async (it) => {
	const made = await it.say("one");
	assert.ok(!made.isError, words(made));
	await it.as(it.me, async (ctx: any) => {
		assert.equal(await (await ctx.get(AboutApps, {})).version({}, ctx), VERSION);
		assert.equal(manifest.version, VERSION);
		const { use, read } = await it.appIn(ctx), now = await read.readAll(ctx);
		assert.deepEqual([now.about.version, now.about.title, now.rows.length], [1, "这周的待办", 1]);
		const { rev } = await use.apply({ ops: [{ op: "set", list: "todos", id: "a", fields: { done: true } }] }, ctx);
		assert.equal((await use.apply({ ops: [{ op: "set", list: "todos", id: "a", fields: { done: true } }] }, ctx)).rev, rev, "again is not twice");
		await assert.rejects(use.apply({ ops: [{ op: "add", list: "todos", id: "b", fields: {} }, { op: "set", list: "todos", id: "a", fields: { done: "yes" } }] }, ctx), /todos\.done is a bool/);
		await Promise.all([1, 2, 3, 4, 5].map((n) => use.apply({ ops: [{ op: "add", list: "todos", id: `n${n}`, fields: { name: `${n}` } }] }, ctx)));
		assert.equal((await read.readAll(ctx)).rows.length, 6, "all or none, and none of several at once is lost");
		assert.equal(await use.report({ version: 1, text: "坏了" }, ctx), true);
	});
	const looked = words(await it.say("two"));
	assert.match(looked, /done\\*": ?true/);
	assert.match(looked, /坏了/);
	assert.match(words(await it.say("three")), /todos has no field \\*"dome/, "a mistake goes back to who made it");
	const fourth = await it.say("four");
	assert.ok(!fourth.isError, words(fourth));
	await it.as(it.me, async (ctx: any) => {
		const { ref, read } = await it.appIn(ctx), now = await read.readAll(ctx);
		assert.deepEqual([now.about.version, now.about.title, now.rows.length], [2, "全部待办", 6]);
		await (withTicks(ref, "write" as never) as any).restore({ version: 1 }, ctx);
		const back = await read.readAll(ctx);
		assert.deepEqual([back.about.version, back.about.title, back.rows.length], [3, "这周的待办", 6]);
	});
}));

test("called by the model itself, so that the app sees it being written, it says which mini app it made", { timeout: 25_000 }, () => world([
	callAnswer(`${TOOL}make`, { source: JSON.parse(TODOS), ops: [{ op: "add", list: "todos", id: "a", fields: { name: "甲" } }] }), "one",
	callAnswer(`${TOOL}make`, { source: "export default { title: '坏的', view: () => App([Text({ words: '字' })]) }" }), "two",
], async (it) => {
	const made = await it.say("one");
	assert.ok(!made.isError, words(made));
	await it.as(it.me, async (ctx: any) => assert.equal(made.details.subject.app, (await it.appIn(ctx)).thing));
	const wrong = await it.say("two");
	assert.ok(wrong.isError);
	assert.match(words(wrong), /Text\/text: missing/);
}));

test("kept, it is no longer the session's, whose agent may still change it, and it outlives the session", { timeout: 25_000 }, () => world([
	runs(`const made = await app.make({ source: ${TODOS}, ops: [] }); store("app", made.app); return made;`), "one",
	runs(`return await app.change({ app: load('app'), ops: [{ op: "add", list: "todos", id: "later", fields: { name: "后来" } }] });`), "two",
	runs(`return await app.edit({ app: load('app'), edits: [{ old: "这周的待办", new: "一直留着" }] });`), "three",
], async (it) => {
	await it.say("one");
	await it.as(it.me, async (ctx: any) => {
		const { thing } = await it.appIn(ctx);
		await (await it.ticks(ctx, it.pi, "move")).moveThing({ thing, from: it.session }, ctx);
		assert.equal((await it.appIn(ctx, it.pi)).thing, thing);
	});
	for (const answer of ["two", "three"]) {
		const done = await it.say(answer);
		assert.ok(!done.isError, words(done));
	}
	await it.as(it.me, async (ctx: any) => {
		await (await it.ticks(ctx, it.place, "move")).removeWorkspace({ workspace: it.session }, ctx);
		const { read } = await it.appIn(ctx, it.pi);
		const left = await read.readAll(ctx);
		assert.deepEqual([left.about.version, left.about.title, left.rows.map(({ id }: any) => id)], [2, "一直留着", ["later"]]);
	});
	const reader = await person(it.server, { name: "访客", in: [it.pi], role: "viewer" }, context);
	await it.as(reader, async (ctx: any) => assert.equal((await it.appIn(ctx, it.pi)).use, undefined));
}));

test("a picture is the mini app's own, and goes with it", { timeout: 30_000 }, async () => {
	const folder = mkdtempSync(`${tmpdir()}/miniapps-`), png = (width: number, height: number) => {
		const head = Buffer.alloc(13), part = (name: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(name), data]), all = Buffer.alloc(8 + body.length); all.writeUInt32BE(data.length, 0); body.copy(all, 4); all.writeUInt32BE(crc32(body), 4 + body.length); return all; };
		(head.writeUInt32BE(width, 0), head.writeUInt32BE(height, 4), head.set([8, 2, 0, 0, 0], 8));
		return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), part("IHDR", head), part("IDAT", deflateSync(Buffer.alloc((width * 3 + 1) * height))), part("IEND", Buffer.alloc(0))]);
	};
	writeFileSync(`${folder}/small.png`, png(30, 20));
	writeFileSync(`${folder}/large.png`, png(4000, 3000));
	writeFileSync(`${folder}/words.png`, "no picture");
	const source = JSON.stringify("export default { title: '图', view: () => App([Image({ picture: 'a', about: '一张图' })]) }");
	try {
		await world([
			runs(`return await app.make({ source: ${source} });`), "none",
			runs(`return await app.make({ source: ${source}, pictures: { a: "words.png" } });`), "bad",
			runs(`return await app.make({ source: ${source}, pictures: { a: "gone.png" } });`), "gone",
			runs(`const made = await app.make({ source: ${source}, pictures: { a: "small.png" } }); store("app", made.app); return made;`), "one",
			runs(`return await app.change({ app: load('app'), pictures: { a: "large.png", b: "small.png" } });`), "two",
			runs("return await app.look({ app: load('app') });"), "three",
			runs(`return await app.change({ app: load('app'), pictures: { b: null } });`), "four",
		], async (it) => {
			assert.match(words(await it.say("none")), /no picture \\*"a\\*"; it has none/);
			assert.match(words(await it.say("bad")), /pictures\.a: words\.png is no picture/);
			assert.match(words(await it.say("gone")), /pictures\.a: gone\.png can't be read/);
			const made = await it.say("one");
			assert.ok(!made.isError, words(made));
			const first = await it.as(it.me, async (ctx: any) => {
				const { read } = await it.appIn(ctx), { pictures, about } = await read.readAll(ctx);
				assert.deepEqual(pictures.map(({ id, width, height }: any) => [id, width, height]), [["a", 30, 20]]);
				const { type, data } = await read.readPicture({ id: "a", stamp: pictures[0].stamp }, ctx);
				assert.equal(type, "image/png");
				assert.deepEqual(Buffer.from(data, "base64"), readFileSync(`${folder}/small.png`));
				return { stamp: pictures[0].stamp, rev: about.rev };
			});
			await it.say("two");
			await it.as(it.me, async (ctx: any) => {
				const { read, use, ref } = await it.appIn(ctx), { pictures, about } = await read.readAll(ctx), [a, b] = [...pictures].sort((x: any, y: any) => (x.id < y.id ? -1 : 1));
				assert.deepEqual([a.width, a.height, b.id], [1600, 1200, "b"]);
				assert.ok(a.stamp > first.stamp && about.rev > first.rev);
				assert.ok((await read.readPicture({ id: "a", stamp: a.stamp }, ctx)).data.length <= 400 * 1024);
				await assert.rejects(read.readPicture({ id: "a", stamp: first.stamp }, ctx), /no such picture/);
				const told: any = await until(read.pictures, (now: any) => now.rows.length === 2, ctx);
				assert.equal("data" in told.rows[0], false, "what they show is read one at a time");
				assert.equal(await use.seen({ rev: about.rev - 1, type: "image/png", data: "iVBORw0KGgo=", dark: false, part: false }, ctx), false);
				assert.equal(await use.seen({ rev: about.rev, type: "image/jpeg", data: "/9j/4AAQSkZJRg==", dark: true, part: true }, ctx), true);
				assert.equal(ref.granted.has("write"), true);
			});
			const looked = words(await it.say("three"));
			assert.match(looked, /by night; the rest of it is outside/);
			assert.match(looked, /image\/jpeg/);
			await it.say("four");
			await it.as(it.me, async (ctx: any) => {
				const { read, thing } = await it.appIn(ctx);
				assert.deepEqual((await read.readAll(ctx)).pictures.map(({ id }: any) => id), ["a"]);
				await (await it.ticks(ctx, it.session, "move")).removeThing({ thing }, ctx);
			});
		}, folder);
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
});

test("switched off, agents hear of no mini apps, and what was made stays", { timeout: 30_000 }, () => world([
	runs(`const made = await app.make({ source: ${TODOS} }); store("app", made.app); return made;`), "one",
	runs("return [Object.keys(tools).filter((name) => name.startsWith('shanhai__miniapps__miniapp')), await app.look({ app: load('app') }).then(() => 'looked', String)];"), "two",
	runs("return (await app.look({ app: load('app') })).title;"), "three",
	callAnswer(`${TOOL}make`, { source: JSON.parse(TODOS) }), "four",
], async (it) => {
	const made = await it.say("one");
	assert.ok(!made.isError, words(made));
	const flip = (on: boolean) => it.as(it.me, async (ctx: any) => {
		const { list }: any = await ctx.get(ThingsList, { workspace: it.pi, kind: MiniAppsKind.name, from: "" } as never), { rows }: any = await until(list, (now: any) => now.rows.length > 0, ctx);
		assert.equal(rows.length, 1, "one for everybody, there from the start");
		return (withTicks(await ctx.get(MiniAppsKind.contract, { workspace: it.pi, thing: rows[0].thing } as never), "edit" as never) as any).switchTool({ tool: "miniapps", on }, ctx);
	});
	assert.deepEqual(await flip(false), ["miniapps"]);
	const off = words(await it.say("two"));
	assert.doesNotMatch(off, /looked/);
	await it.as(it.me, async (ctx: any) => assert.equal((await (await it.appIn(ctx)).read.readAll(ctx)).about.title, "这周的待办"));
	assert.deepEqual(await flip(true), []);
	assert.match(words(await it.say("three")), /这周的待办/);
	await flip(false);
	assert.ok((await it.say("four")).isError);
}));

test("a mini app connects once a person allowed it", { skip: HERE === undefined && "this computer is in no network", timeout: 45_000 }, async () => {
	const seen: { method: string; key: string | undefined; body: string }[] = [];
	let on = false;
	const lamp = await device(({ method, headers }, body) => { seen.push({ method: method!, key: headers.authorization, body }); if (method === "POST") on = JSON.parse(body).on; return { text: JSON.stringify({ on }) }; });
	const origin = `http://${HERE}:${lamp.port}`, source = `export default { title: "灯", icon: "lightbulb", data: { values: { on: { type: "bool", start: false }, wished: { type: "bool", start: false } } },
		sources: { lamp: { title: "灯的状态", url: "${origin}/lamp", every: 2, secret: "令牌", example: { on: true } } },
		commands: { set: { title: "开关灯", method: "POST", url: "${origin}/lamp", params: { on: "bool" }, secret: "令牌", then: "lamp" } },
		receive: { lamp: ({ values }, answer) => { values.on = answer.on; } },
		view: ({ values }) => App([Toggle({ title: "灯", value: values.on, tap: ["turn"] })]),
		actions: { turn: ({ values }, on) => { values.wished = on; call("set", { on }); } } }`;
	try {
		await world([runs(`const made = await app.make({ source: ${JSON.stringify(source)} }); store("app", made.app); return made;`), "one", runs("return await app.look({ app: load('app') });"), "two"], async (it) => {
			const made = await it.say("one");
			assert.ok(!made.isError, words(made));
			assert.match(words(await it.say("two")), /waitsForThePerson/);
			await it.as(it.me, async (ctx: any) => {
				const { ref, read, use } = await it.appIn(ctx), write: any = withTicks(ref, "write" as never), ops = [{ op: "value", name: "wished", value: true }];
				const links = (is: (now: any) => boolean) => until(read.links, (now: any) => now !== undefined && is(now), ctx) as Promise<any>;
				const [ask] = (await links(({ asks }) => asks.length === 1)).asks;
				assert.deepEqual([ask.origin, ask.near, ask.allowed, ask.secrets], [origin, true, false, [{ name: "令牌", had: false }]]);
				await use.watch({ again: false }, ctx);
				await assert.rejects(use.send({ calls: [{ name: "set", params: { on: true } }], ops }, ctx), /还没有同意/);
				await new Promise((done) => setTimeout(done, 1600));
				assert.equal(seen.length, 0, "nothing goes out before");
				const yes = { origin, print: ask.print, near: true, secrets: { 令牌: "s3cret-key" }, careful: [] };
				await assert.rejects(write.allow({ ...yes, secrets: {} }, ctx), /还没有填/);
				await assert.rejects(write.allow({ ...yes, print: "other" }, ctx), /刚刚变了/);
				await write.allow(yes, ctx);
				await links(({ asks, reads }) => asks[0].allowed && reads[0]?.waits === 1);
				const [answer] = await read.answers({ name: "lamp" }, ctx);
				assert.deepEqual([JSON.parse(answer.text), seen[0]!.key], [{ on: false }, "Bearer s3cret-key"]);
				const took = { name: "lamp", at: answer.at, ops: [{ op: "value", name: "on", value: false }] }, { rev } = await use.took(took, ctx);
				assert.equal((await use.took({ ...took, ops: [{ op: "value", name: "on", value: true }] }, ctx)).rev, rev, "of two phones the first one counts");
				await assert.rejects(use.send({ calls: [{ name: "set", params: { on: "yes" } }], ops }, ctx));
				await use.send({ calls: [{ name: "set", params: { on: true } }], ops }, ctx);
				assert.deepEqual(seen.filter(({ method }) => method === "POST"), [{ method: "POST", key: "Bearer s3cret-key", body: '{"on":true}' }]);
				await links(({ reads }) => reads[0].waits === 1);
				assert.deepEqual(JSON.parse((await read.answers({ name: "lamp" }, ctx)).at(-1).text), { on: true }, "it is read again right after");
				const all = await read.readAll(ctx);
				assert.ok(!JSON.stringify([all, read.links.value]).includes("s3cret"), "a secret is never given back");
				assert.equal(all.values.find(({ name }: any) => name === "wished").value, true);
				await write.disallow({ origin }, ctx);
				await assert.rejects(use.send({ calls: [{ name: "set", params: { on: false } }], ops }, ctx), /还没有同意/);
			});
		});
	} finally { await lamp.close(); }
});

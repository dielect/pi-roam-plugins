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
import manifest from "../plugins/miniapps/plugin.json" with { type: "json" };

const PLUGIN = fileURLToPath(new URL("../plugins/miniapps/", import.meta.url)), TOOL = "shanhai__miniapps__miniapp__";
const runs = (code: string) => callAnswer("codemode", { code: `${code.replaceAll("app.", `tools.${TOOL}`)}` });
const TODOS = JSON.stringify(readFileSync(new URL("miniapps/todos.swift", import.meta.url), "utf8"));
const NEW = `title: "这周的待办", icon: "checklist", source: ${TODOS}`, titles = (all: any) => all.now.values.todos.map(({ title }: any) => title);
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
	runs(`const made = await app.make({ ${NEW} }); store("app", made.app); return [made, await app.change({ app: made.app, changes: [{ op: "insert", at: ["todos"], value: { title: "甲" } }] })];`), "one",
	runs("return await app.look({ app: load('app') });"), "two",
	runs(`return await app.edit({ app: load('app'), edits: [{ old: "todo.title,", new: "todo.titel," }] });`), "three",
	runs(`return await app.edit({ app: load('app'), title: "全部待办", edits: [{ old: "var done = false;", new: "var done = false; var stars = 1;" }] });`), "four",
	runs(`return await app.change({ app: load('app'), changes: [{ op: "set", at: ["todos", { id: "gone" }, "done"], value: true }] });`), "five",
], async (it) => {
	const made = await it.say("one");
	assert.ok(!made.isError, words(made));
	await it.as(it.me, async (ctx: any) => {
		assert.equal(await (await ctx.get(AboutApps, {})).version({}, ctx), VERSION);
		assert.equal(manifest.version, VERSION);
		const { use, read } = await it.appIn(ctx), all = await read.readAll(ctx), [{ id, done }] = all.now.values.todos;
		assert.deepEqual([all.now.version, all.now.title, titles(all), done], [1, "这周的待办", ["甲"], false]);
		const edits = [{ op: "set", at: ["todos", { id }, "done"], value: true }, { op: "add", at: ["goal"], value: 1 }], { rev } = await use.apply({ edits, id: "phone 1" }, ctx);
		assert.equal((await use.apply({ edits, id: "phone 1" }, ctx)).rev, rev, "sent again it is not twice");
		await assert.rejects(use.apply({ edits: [{ op: "add", at: ["goal"], value: 1 }, { op: "set", at: ["todos", { id }, "done"], value: "yes" }] }, ctx), /done is true or false/);
		await Promise.all([1, 2, 3, 4, 5].map((n) => use.apply({ edits: [{ op: "insert", at: ["todos"], value: { title: `${n}` } }, { op: "add", at: ["goal"], value: 1 }] }, ctx)));
		const now: any = await until(read.now, (now: any) => now.values.todos.length === 6, ctx);
		assert.deepEqual([now.values.goal, now.took], [11, ["phone 1"]], "all or none, and none of several at once is lost");
		assert.equal(await use.report({ version: 1, text: "坏了" }, ctx), true);
	});
	const looked = words(await it.say("two"));
	assert.match(looked, /done\\*": ?true/);
	assert.match(looked, /坏了/);
	assert.match(words(await it.say("three")), /line \d+[^]*titel/, "a mistake goes back to who made it");
	const fourth = await it.say("four");
	assert.ok(!fourth.isError, words(fourth));
	assert.match(words(await it.say("five")), /no row/, "an agent hears that a row is gone");
	await it.as(it.me, async (ctx: any) => {
		const { ref, read } = await it.appIn(ctx), all = await read.readAll(ctx);
		assert.deepEqual([all.now.version, all.now.title, all.now.values.todos.length, all.now.values.todos[0].stars], [2, "全部待办", 6, 1]);
		await (withTicks(ref, "write" as never) as any).restore({ version: 1 }, ctx);
		const back = await read.readAll(ctx);
		assert.deepEqual([back.now.version, back.now.title, titles(back).length], [3, "这周的待办", 6]);
	});
}));

test("called by the model itself, so that the app sees it being written, it says which mini app it made", { timeout: 25_000 }, () => world([
	callAnswer(`${TOOL}make`, { title: "待办", icon: "checklist", source: JSON.parse(TODOS) }), "one",
	callAnswer(`${TOOL}make`, { title: "坏的", icon: "star", source: "struct ContentView: View { var body: some View { Txt(\"字\") } }" }), "two",
], async (it) => {
	const made = await it.say("one");
	assert.ok(!made.isError, words(made));
	await it.as(it.me, async (ctx: any) => assert.equal(made.details.subject.app, (await it.appIn(ctx)).thing));
	const wrong = await it.say("two");
	assert.ok(wrong.isError);
	assert.match(words(wrong), /line 1[^]*Txt/);
}));

test("kept, it is no longer the session's, whose agent may still change it, and it outlives the session", { timeout: 25_000 }, () => world([
	runs(`const made = await app.make({ ${NEW} }); store("app", made.app); return made;`), "one",
	runs(`return await app.change({ app: load('app'), changes: [{ op: "insert", at: ["todos"], value: { title: "后来" } }] });`), "two",
	runs(`return await app.edit({ app: load('app'), title: "一直留着" });`), "three",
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
		const left = await (await it.appIn(ctx, it.pi)).read.readAll(ctx);
		assert.deepEqual([left.now.version, left.now.title, titles(left)], [2, "一直留着", ["后来"]]);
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
	const of = `title: "图", icon: "photo", source: ${JSON.stringify('struct ContentView: View { var body: some View { Image("a").resizable().scaledToFit() } }')}`;
	try {
		await world([
			runs(`return await app.make({ ${of} });`), "none",
			runs(`return await app.make({ ${of}, pictures: { a: "words.png" } });`), "bad",
			runs(`return await app.make({ ${of}, pictures: { a: "gone.png" } });`), "gone",
			runs(`const made = await app.make({ ${of}, pictures: { a: "small.png" } }); store("app", made.app); return made;`), "one",
			runs(`return await app.edit({ app: load('app'), pictures: { a: "large.png", b: "small.png" } });`), "two",
			runs("return await app.look({ app: load('app') });"), "three",
			runs(`return await app.edit({ app: load('app'), pictures: { b: null } });`), "four",
		], async (it) => {
			assert.match(words(await it.say("none")), /no picture \\*"a\\*"; it has none/);
			assert.match(words(await it.say("bad")), /pictures\.a: words\.png is no picture/);
			assert.match(words(await it.say("gone")), /pictures\.a: gone\.png can't be read/);
			const made = await it.say("one");
			assert.ok(!made.isError, words(made));
			const first = await it.as(it.me, async (ctx: any) => {
				const { read } = await it.appIn(ctx), { pictures, now } = await read.readAll(ctx);
				assert.deepEqual(pictures.map(({ id, width, height }: any) => [id, width, height]), [["a", 30, 20]]);
				const { type, data } = await read.readPicture({ id: "a", stamp: pictures[0].stamp }, ctx);
				assert.equal(type, "image/png");
				assert.deepEqual(Buffer.from(data, "base64"), readFileSync(`${folder}/small.png`));
				return { stamp: pictures[0].stamp, rev: now.rev };
			});
			await it.say("two");
			await it.as(it.me, async (ctx: any) => {
				const { read, use, ref } = await it.appIn(ctx), { pictures, now } = await read.readAll(ctx), [a, b] = [...pictures].sort((x: any, y: any) => (x.id < y.id ? -1 : 1));
				assert.deepEqual([a.width, a.height, b.id], [1600, 1200, "b"]);
				assert.ok(a.stamp > first.stamp && now.rev > first.rev);
				assert.ok((await read.readPicture({ id: "a", stamp: a.stamp }, ctx)).data.length <= 400 * 1024);
				await assert.rejects(read.readPicture({ id: "a", stamp: first.stamp }, ctx), /no such picture/);
				const told: any = await until(read.pictures, (now: any) => now.rows.length === 2, ctx);
				assert.equal("data" in told.rows[0], false, "what they show is read one at a time");
				assert.equal(await use.seen({ rev: now.rev - 1, type: "image/png", data: "iVBORw0KGgo=", dark: false, part: false }, ctx), false);
				assert.equal(await use.seen({ rev: now.rev, type: "image/jpeg", data: "/9j/4AAQSkZJRg==", dark: true, part: true }, ctx), true);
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
	runs(`const made = await app.make({ ${NEW} }); store("app", made.app); return made;`), "one",
	runs("return [Object.keys(tools).filter((name) => name.startsWith('shanhai__miniapps__miniapp')), await app.look({ app: load('app') }).then(() => 'looked', String)];"), "two",
	runs("return (await app.look({ app: load('app') })).title;"), "three",
	callAnswer(`${TOOL}make`, { title: "待办", icon: "checklist", source: JSON.parse(TODOS) }), "four",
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
	await it.as(it.me, async (ctx: any) => assert.equal((await (await it.appIn(ctx)).read.readAll(ctx)).now.title, "这周的待办"));
	assert.deepEqual(await flip(true), []);
	assert.match(words(await it.say("three")), /这周的待办/);
	await flip(false);
	assert.ok((await it.say("four")).isError);
}));

test("the phone asks the network once a person allowed it, and an agent sees what came", { timeout: 25_000 }, () => {
	const source = `struct ContentView: View {
	@Source var lamp: Lamp?
	var body: some View { Button(lamp?.on == true ? "关灯" : "开灯") { call("set", ["on": true]) } }
}
struct Lamp: Decodable { let on: Bool }`, origin = "http://192.168.1.4";
	const network = { sources: { lamp: { url: `${origin}/lamp`, every: 2, secret: "令牌" } }, commands: { set: { title: "开关灯", method: "POST", url: `${origin}/lamp`, params: { on: "bool" }, secret: "令牌" } } };
	return world([
		runs(`return await app.make({ title: "灯", icon: "lightbulb", source: ${JSON.stringify(source)} });`), "none",
		runs(`const made = await app.make({ title: "灯", icon: "lightbulb", source: ${JSON.stringify(source)}, network: ${JSON.stringify(network)} }); store("app", made.app); return made;`), "one",
		runs("return await app.look({ app: load('app') });"), "two",
		runs("return await app.look({ app: load('app') });"), "three",
	], async (it) => {
		assert.match(words(await it.say("none")), /no \\*"lamp\\*"[^]*no \\*"set/);
		const made = await it.say("one");
		assert.ok(!made.isError, words(made));
		await it.as(it.me, async (ctx: any) => {
			const { ref, read, use } = await it.appIn(ctx), write: any = withTicks(ref, "write" as never), links: any = await until(read.links, (now: any) => now?.asks.length === 1, ctx), [ask] = links.asks;
			assert.deepEqual([ask.origin, ask.near, ask.allowed, ask.secrets, links.net], [origin, true, false, ["令牌"], network]);
			await assert.rejects(write.allow({ origin, print: "other", careful: [] }, ctx), /刚刚变了/);
			await write.allow({ origin, print: ask.print, careful: [] }, ctx);
			await until(read.links, (now: any) => now.asks[0].allowed, ctx);
			assert.equal(await use.told({ name: "lamp", fault: "", value: { state: 1 } }, ctx), true);
			assert.equal(await use.told({ name: "other", fault: "", value: 1 }, ctx), false);
		});
		const looked = words(await it.say("two"));
		assert.match(looked, /state/);
		assert.match(looked, /lamp\.on is not there/, "what is read as another thing is said");
		await it.as(it.me, async (ctx: any) => {
			const { ref, read, use } = await it.appIn(ctx);
			await use.told({ name: "lamp", fault: "连不上 192.168.1.4" }, ctx);
			await (withTicks(ref, "write" as never) as any).disallow({ origin }, ctx);
			await until(read.links, (now: any) => !now.asks[0].allowed, ctx);
		});
		assert.match(words(await it.say("three")), /连不上[^]*waitsForThePerson/);
	});
});

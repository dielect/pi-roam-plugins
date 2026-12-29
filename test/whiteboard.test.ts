// Whiteboards: where things go, by themselves, and in a real Pi Roam, by an agent's tools and under its rules.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, uuidv7, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, person, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { AboutBoards, type Flow, type Item, MOST, VERSION, Whiteboard } from "../plugins/whiteboard/contract.ts";
import { type Box, change, erase, flow, heightOf, itemOf, linesOf, type Placed, put, Refusal } from "../plugins/whiteboard/layout.ts";
import { BoardsKind } from "../plugins/whiteboard/switches.ts";
import manifest from "../plugins/whiteboard/plugin.json" with { type: "json" };

const LOGIN: Flow = {
	id: "login",
	nodes: [{ id: "phone", text: "输入手机号" }, { id: "send", text: "发验证码" }, { id: "ok", text: "验证码对吗？", shape: "diamond" }, { id: "home", text: "进入首页", color: "green", fill: "tint" }],
	edges: [{ from: "phone", to: "send" }, { from: "send", to: "ok" }, { from: "ok", to: "home", text: "对" }, { from: "ok", to: "phone", text: "不对" }],
};
const SHOP: Flow = {
	id: "shop",
	nodes: ["网页", "手机", "网关", "用户", "商品", "订单", "支付", "MySQL", "订单库", "支付库", "队列", "通知"].map((text) => ({ id: text, text })),
	edges: ([["网页", "网关"], ["手机", "网关"], ["网关", "用户"], ["网关", "商品"], ["网关", "订单"], ["网关", "支付"], ["用户", "MySQL"], ["商品", "MySQL"], ["订单", "订单库"], ["支付", "支付库"], ["订单", "队列"], ["队列", "通知"]] as const).map(([from, to]) => ({ from, to })),
};
const at = (board: readonly Placed[], id: string) => board.find((one) => one.id === id)!;
const kinds = (problems: readonly { kind: string }[]) => problems.map(({ kind }) => kind);
const refused = (what: RegExp) => (error: unknown) => error instanceof Refusal && what.test(error.message);

test("a flow chart is laid out so that nothing is in the way", () => {
	for (const chart of [LOGIN, SHOP, { ...LOGIN, direction: "right" as const, nodes: LOGIN.nodes.slice(0, 3), edges: LOGIN.edges!.slice(0, 2) }]) assert.deepEqual(flow([], chart).problems, [], chart.id);
	const { elements } = flow([], LOGIN);
	assert.ok(at(elements, "phone").y < at(elements, "send").y && at(elements, "send").y < at(elements, "ok").y);
	const back = at(elements, "login:ok>phone").body as any;
	assert.equal(back.route.length, 4, "what leads back goes around the others");
	assert.ok(back.route[1][0] > Math.max(...LOGIN.nodes.map(({ id }) => at(elements, id).x + at(elements, id).w)));
	// One that passes a row goes past whatever stands there.
	const skips = flow([], { id: "s", nodes: ["a", "b", "c"].map((id) => ({ id, text: id })), edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "a", to: "c" }] });
	assert.deepEqual(skips.problems, []);
	assert.ok((at(skips.elements, "s:a>c").body as any).route.length > 2);
	assert.throws(() => flow([], { id: "x", nodes: [{ id: "a", text: "a" }], edges: [{ from: "a", to: "b" }] }), refused(/"b", which is not in nodes/));
	// Rings, itself and pairs end, too.
	const ring = flow([], { id: "r", nodes: ["a", "b"].map((id) => ({ id, text: id })), edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }, { from: "a", to: "a" }, { from: "a", to: "b" }] });
	assert.equal(ring.elements.length, 6);
});

test("a chart that comes again takes its old place, and what goes by its nodes follows", () => {
	let board = put([], [{ kind: "text", id: "title", text: "登录", x: 12, y: 12, size: 24 }]).elements;
	board = flow(board, LOGIN).elements;
	board = put(board, [{ kind: "text", id: "note", text: "60 秒一次", near: "send", side: "right" }, { kind: "shape", id: "ring", shape: "ellipse", around: ["send"], hand: true, color: "red" }, { kind: "text", id: "gone", text: "首页旁边", near: "home" }]).elements;
	const before = at(board, "send"), note = at(board, "note");
	assert.ok(note.x > before.x + before.w && Math.abs(note.y + note.h / 2 - before.y - before.h / 2) < 1);
	const again = flow(board, { ...LOGIN, nodes: [LOGIN.nodes[0]!, { id: "often", text: "太频繁？", shape: "diamond", color: "red" }, LOGIN.nodes[1]!, LOGIN.nodes[2]!], edges: [{ from: "phone", to: "often" }, { from: "often", to: "send" }, { from: "send", to: "ok" }] }).elements;
	const after = at(again, "send");
	assert.ok(after.y > before.y);
	assert.equal(Math.round(at(again, "note").y - note.y), Math.round(after.y - before.y));
	assert.ok(at(again, "ring").y < after.y && at(again, "ring").y + at(again, "ring").h > after.y + after.h);
	assert.equal(again[0]!.id, "title");
	assert.deepEqual(again.slice(-3).map(({ id }) => id), ["note", "ring", "gone"], "what was drawn on it still lies on it");
	assert.equal((at(again, "gone").body as any).near, undefined, "beside one that is gone it stays where it is");
	assert.throws(() => flow(again, { id: "other", nodes: [{ id: "send", text: "x" }] }), refused(/"send" is taken/));
});

test("a note finds a side with room, and says where it found none", () => {
	const wide: Item = { kind: "shape", id: "w", x: 12, y: 100, w: 376, h: 60 };
	const { elements, problems } = put([], [wide, { kind: "text", id: "n", text: "旁边没有地方", near: "w", side: "right" }]);
	assert.ok(at(elements, "n").y > 160 || at(elements, "n").y < 100);
	assert.deepEqual(problems, []);
	assert.throws(() => put([], [{ kind: "text", text: "x", near: "nobody" }]), refused(/"nobody" is not on the board/));
	assert.throws(() => put([], [{ kind: "text", id: "a", text: "x", near: "b" }, { kind: "text", id: "b", text: "x", near: "a" }]), refused(/goes by something/));
	assert.throws(() => put([], [{ kind: "text", id: "a", text: "x" }]), refused(/needs x and y/));
});

test("what looks wrong is said", () => {
	const box = (id: string, x: number, y: number, more: object = {}): Item => ({ kind: "shape", id, x, y, w: 100, h: 50, ...more });
	assert.deepEqual(kinds(put([], [box("a", 12, 12), box("b", 60, 30)]).problems), ["overlap"]);
	assert.deepEqual(kinds(put([], [box("a", 340, 12)]).problems), ["outside"]);
	assert.deepEqual(kinds(put([], [box("a", 12, 12, { text: "这里写了很多很多放不下的字，一直写到框子外面去了还没有写完" })]).problems), ["clipped"]);
	assert.deepEqual(kinds(put([], [{ kind: "text", text: "小", x: 12, y: 12, size: 10 }]).problems), ["small"]);
	const through = [box("a", 12, 12), box("m", 12, 100), box("c", 12, 200), { kind: "connect", id: "x", from: "a", to: "c" } as Item];
	assert.deepEqual(kinds(put([], through).problems), ["crosses"]);
	// A frame around things, and a word within one, are meant so.
	assert.deepEqual(put([], [{ kind: "shape", id: "frame", x: 12, y: 12, w: 300, h: 300 }, box("a", 40, 40), box("c", 40, 200), { kind: "connect", from: "a", to: "c" }, { kind: "text", text: "里面", x: 200, y: 50 }]).problems, []);
	// The words on an arrow count as words.
	assert.deepEqual(kinds(put([], [box("a", 12, 12), box("c", 12, 200), { kind: "connect", from: "a", to: "c", text: "请求" }, { kind: "text", id: "t", text: "压在箭头的字上", x: 12, y: 122 }]).problems), ["overlap"]);
	assert.deepEqual(kinds(put(put([], [box("a", 12, 12)]).elements, [box("a", 200, 200)]).problems), ["there"]);
});

test("a change touches only what it names", () => {
	const drawn: Item[] = [
		{ kind: "shape", id: "s", x: 12, y: 12, w: 100, h: 50, text: "盒子", color: "red" }, { kind: "shape", id: "t", x: 200, y: 200, w: 100, h: 50 }, { kind: "connect", id: "c", from: "s", to: "t", text: "去" },
		{ kind: "line", id: "l", from: [20, 300], to: [100, 300], bend: [60, 340], arrow: "end" }, { kind: "stroke", id: "k", points: [[10, 400], [50, 420], [50, 420], [90, 400]] }, { kind: "text", id: "w", text: "字", x: 12, y: 500 },
		{ kind: "link", id: "u", url: "https://example.com/a", x: 12, y: 540 }, { kind: "image", id: "i", path: "a.png", x: 12, y: 600, w: 50, h: 50 }, { kind: "loupe", id: "o", x: 100, y: 600, w: 60 },
	];
	const { elements } = put([], drawn);
	for (const one of elements) if (one.body.kind !== "connect") assert.deepEqual(at(put([], [itemOf(one)]).elements, one.id), one, `${one.body.kind} reads as it was drawn`);
	const now = change(elements, [{ id: "s", x: 60, text: "盒子二" }, { id: "k", x: 100, w: 160 }, { id: "l", color: "blue" }]).elements;
	assert.deepEqual([at(now, "s").x, at(now, "s").y, (at(now, "s").body as any).text, at(now, "s").look.color], [60, 12, "盒子二", "red"]);
	assert.deepEqual([at(now, "k").x, at(now, "k").w, at(now, "k").y], [100, 160, 400]);
	assert.deepEqual(at(now, "k").body, at(elements, "k").body, "a stroke moves and grows by its box alone");
	assert.deepEqual({ ...at(now, "l"), look: null }, { ...at(elements, "l"), look: null });
	assert.notDeepEqual((at(now, "c").body as any).route, (at(elements, "c").body as any).route, "its arrow goes along");
	assert.deepEqual(at(now, "w"), at(elements, "w"));
	assert.throws(() => change(elements, [{ id: "w", text: "先改" }, { id: "k", text: "x" }]), refused(/"k" is a stroke, which has no `text`/));
	assert.throws(() => change(elements, [{ id: "zz", x: 1 }]), refused(/"zz" is not on the board/));
	assert.deepEqual(erase(elements, ["s", "zz"]).ids, ["s"]);
	assert.ok(!erase(elements, ["s"]).elements.some(({ id }) => id === "c"), "an arrow goes with what it came from");
});

test("words are measured with some room to spare", () => {
	assert.equal(linesOf("一二三四五", 16, 90).length, 1);
	assert.equal(linesOf("一二三四五六", 16, 90).length, 2);
	assert.equal(linesOf("a short line of words", 16, 130).length, 2);
	assert.equal(linesOf("one\ntwo", 16, 300).length, 2);
	assert.ok(linesOf("averyveryverylongwordthatdoesnotfit", 16, 90).length > 2);
	assert.equal(heightOf([]), 200);
	assert.equal(heightOf([{ x: 0, y: 500, w: 1, h: 20 } as Box]), 544);
});

// MARK: In a Pi Roam

const PLUGIN = fileURLToPath(new URL("../plugins/whiteboard/", import.meta.url)), TOOL = "shanhai__whiteboard__whiteboard__";
const runs = (code: string) => callAnswer("codemode", { code: code.replaceAll("board.", `tools.${TOOL}`) });
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
async function world(script: any[], body: (it: any) => Promise<void>) {
	const server: any = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	try {
		const me = await owner(server, context), pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const provider = await testModelProvider(server, { workspace: pi, by: me, script }, context);
		const as = async (who: any, work: (ctx: any) => Promise<any>) => (await server.client(who, context)).root(work, context);
		const make = async (ctx: any, workspace: string, kind: string, name: string, input: object) => (await (withTicks(await ctx.get(Workspace, { workspace } as never), "make" as never) as any).makeWorkspace({ kind, name, input }, ctx)).workspace;
		const place = await as(me, async (ctx) => {
			const machine = ((await until((await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" })).list, () => true, ctx)) as any).rows[0].thing;
			return make(ctx, pi, Project.name, "项目", { machine, folder: process.cwd() });
		});
		const session = await as(me, (ctx) => make(ctx, place, SessionWorkspace.name, "会话", { model: { provider, model: ids.model("faux-1"), thinking: "off" } }));
		const say = (answer: string) => as(me, async (ctx) => {
			const talk: any = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN } as never), { view } = withTicks(talk, "read" as never) as any;
			await (withTicks(talk, "send" as never) as any).submit({ parts: ["go"], whenBusy: "steer", requestId: uuidv7() }, ctx);
			const now: any = await until(view, (value: any) => JSON.stringify((value?.entries ?? []).filter(({ kind }: any) => kind === "pi.assistant").at(-1) ?? "").includes(`"${answer}"`), ctx);
			return now.entries.filter(({ kind }: any) => kind === "pi.tool-result").map((entry: any) => entry.model[0]);
		});
		const boardOf = async (ctx: any, workspace = session) => {
			const { list }: any = await ctx.get(ThingsList, { workspace, kind: Whiteboard.name, from: "" } as never);
			const row = ((await until(list, (now: any) => now.rows.length > 0, ctx)) as any).rows[0];
			return ctx.get(Whiteboard.contract, { workspace, thing: idOf(Whiteboard, row)! } as never) as Promise<any>;
		};
		await body({ server, me, pi, as, say, boardOf, session, place });
	} finally {
		await server.close(context);
	}
}
const words = (result: any) => JSON.stringify(result.content);

test("an agent draws a board, and is told what it did wrong", { timeout: 60_000 }, () => world([
	runs('const { board: at } = await board.make({ name: "登录" }); const f = await board.flow({ board: at, id: "f", nodes: [{ id: "a", text: "甲" }, { id: "b", text: "乙" }], edges: [{ from: "a", to: "b" }] }); const d = await board.draw({ board: at, items: [{ kind: "text", id: "n", text: "注", near: "a" }] }); return { at, f, d };'),
	"one",
], async (it) => {
	const [first] = await it.say("one");
	assert.ok(!first.isError, words(first));
	await it.as(it.me, async (ctx: any) => {
		const about: any = await ctx.get(AboutBoards, {});
		assert.equal(await about.version({}, ctx), VERSION);
		assert.equal(manifest.version, VERSION);
		const ref = await it.boardOf(ctx), read: any = withTicks(ref, "read" as never), draw: any = withTicks(ref, "draw" as never);
		const now = await read.readItems({}, ctx);
		assert.deepEqual(now.items.map(({ id }: any) => id), ["a", "b", "f:a>b", "n"]);
		assert.equal(now.items[0].author.kind, "agent");
		assert.equal(now.rev, 2, "a call is one step");
		// Nothing of a call that has something wrong in it.
		const wrong = (error: any) => /"zz"/.test(error.message);
		await assert.rejects(draw.put({ items: [{ kind: "text", id: "new", text: "新", x: 12, y: 300 }, { kind: "connect", from: "a", to: "zz" }] }, ctx), wrong);
		assert.equal((await read.readItems({}, ctx)).rev, 2);
		// Again is not twice.
		const once = { items: [{ kind: "text", id: "new", text: "新", x: 12, y: 300 }] };
		await draw.put(once, ctx);
		const { problems } = await draw.put(once, ctx);
		assert.deepEqual(problems.map(({ kind }: any) => kind), ["there"]);
		const later = await read.readItems({}, ctx);
		assert.deepEqual([later.items.length, later.rev], [5, 3], "and what changes nothing is no step");
		// Two at once lose nothing of each other.
		await Promise.all([1, 2, 3, 4].map((n) => draw.put({ items: [{ kind: "text", id: `p${n}`, text: `${n}`, x: 12, y: 300 + n * 40 }] }, ctx)));
		const all = await read.readItems({}, ctx);
		assert.equal(all.items.length, 9);
		assert.equal(new Set(all.items.map(({ z }: any) => z)).size, 9);
		assert.equal((await read.readItems({ region: { x: 0, y: 450, w: 400, h: 100 } }, ctx)).items.length, 1);
		// What the app saw counts for as long as the board stays so.
		assert.equal(await draw.seen({ rev: all.rev - 1, png: PNG, dark: false }, ctx), false);
		assert.equal(await draw.seen({ rev: all.rev, png: "bm90IGEgcG5n", dark: false }, ctx), false);
		assert.equal(await draw.seen({ rev: all.rev, png: PNG, dark: true }, ctx), true);
		assert.equal((await read.picture(ctx)).png, PNG);
		await draw.erase({ ids: ["p1"] }, ctx);
		assert.equal(await read.picture(ctx), null);
		// Its limits.
		await assert.rejects(draw.put({ items: Array.from({ length: MOST.perCall + 1 }, () => ({ kind: "text", text: "x", x: 0, y: 0 })) }, ctx));
		await assert.rejects(draw.put({ items: [{ kind: "link", url: "http://example.com", x: 0, y: 0 }] }, ctx));
	});
}));

test("only who may write in a session draws there, and nothing is left of a board that is deleted", { timeout: 60_000 }, () => world([
	runs('const { board: at } = await board.make({ name: "甲" }); return await board.draw({ board: at, items: [{ kind: "text", text: "字", x: 12, y: 12 }] });'),
	"one",
], async (it) => {
	await it.say("one");
	const reader = await person(it.server, { name: "访客", in: [it.place], role: "viewer" }, context), writer = await person(it.server, { name: "同事", in: [it.place], role: "participant" }, context), stranger = await person(it.server, { name: "外人", in: [] }, context);
	await it.as(reader, async (ctx: any) => {
		const ref = await it.boardOf(ctx);
		await until(ref.state, (state: any) => state.kind !== "loading", ctx);
		assert.equal((await (withTicks(ref, "read" as never) as any).readItems({}, ctx)).items.length, 1);
		assert.equal(withTicks(ref, "draw" as never), undefined);
	});
	await it.as(writer, async (ctx: any) => {
		const ref = await it.boardOf(ctx);
		await until(ref.state, (state: any) => state.kind !== "loading", ctx);
		assert.equal((await (withTicks(ref, "draw" as never) as any).put({ items: [{ kind: "text", text: "x", x: 100, y: 0 }] }, ctx)).ids.length, 1);
	});
	const board = await it.as(it.me, async (ctx: any) => ((await until((await ctx.get(ThingsList, { workspace: it.session, kind: Whiteboard.name, from: "" } as never)).list, () => true, ctx)) as any).rows[0].thing);
	await assert.rejects(it.as(stranger, async (ctx: any) => {
		const ref: any = await ctx.get(Whiteboard.contract, { workspace: it.session, thing: board } as never);
		await until(ref.state, (state: any) => state.kind !== "loading", ctx);
		return (withTicks(ref, "read" as never) as any).readItems({}, ctx);
	}), { code: "forbidden" });
	/** How many rows the board has in what Pi Roam wrote down. */
	const left = () => {
		let rows = 0;
		for (const file of readdirSync(it.server.dataDir, { recursive: true }).map(String).filter((name) => /\.(db|sqlite)$/.test(name))) {
			const db = new DatabaseSync(join(it.server.dataDir, file), { readOnly: true });
			for (const { name } of db.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[])
				if (/whiteboard/.test(name)) for (const row of db.prepare(`select * from "${name}"`).all()) rows += Number(Object.values(row).includes(board));
			db.close();
		}
		return rows;
	};
	assert.equal(left(), 3, "two elements, and the board's own");
	await it.as(it.me, async (ctx: any) => (withTicks(await ctx.get(Workspace, { workspace: it.place } as never), "move" as never) as any).removeWorkspace({ workspace: it.session }, ctx));
	for (let tries = 0; tries < 50 && left() > 0; tries += 1) await new Promise((resolve) => setTimeout(resolve, 100));
	assert.equal(left(), 0);
}));

test("an agent looks at what it drew, with the app's picture where there is one", { timeout: 60_000 }, () => world([
	runs('const { board: at } = await board.make({ name: "甲" }); await board.draw({ board: at, items: [{ kind: "text", id: "t", text: "字", x: 12, y: 12 }, { kind: "stroke", id: "s", points: [[10, 50], [40, 60], [80, 50]] }] }); return await board.look({ board: at });'),
	"one",
	runs("const rows = await tools.pi__things__workspace__things({}); const mine = (Array.isArray(rows) ? rows : rows.rows).find(({ kind }) => /[._]whiteboard$/.test(kind)); return await board.look({ board: mine.thing });"),
	"two",
	runs("const rows = await tools.pi__things__workspace__things({}); const mine = (Array.isArray(rows) ? rows : rows.rows).find(({ kind }) => /[._]whiteboard$/.test(kind)); return await board.draw({ board: mine.thing, items: [{ kind: 'text', text: 'x' }] });"),
	"three",
], async (it) => {
	const [plain] = await it.say("one");
	assert.match(words(plain), /nobody looks at it/);
	assert.match(words(plain), /\\"points\\":\s*3/, "a stroke's points are counted, not listed");
	await it.as(it.me, async (ctx: any) => {
		const ref = await it.boardOf(ctx), { rev } = await (withTicks(ref, "read" as never) as any).readItems({}, ctx);
		assert.equal(await (withTicks(ref, "draw" as never) as any).seen({ rev, png: PNG, dark: false }, ctx), true);
	});
	const seen = (await it.say("two")).at(-1);
	assert.match(words(seen), /as the person's phone shows it now/);
	const bad = (await it.say("three")).at(-1);
	assert.match(words(bad), /needs x and y, or `near`/, "and learns what is wrong with a call");
}));

test("switched off, agents draw on none, may still look, and boards stay", { timeout: 60_000 }, () => world([
	runs('const { board: at } = await board.make({ name: "甲" }); await board.draw({ board: at, items: [{ kind: "text", id: "n", text: "字", x: 12, y: 12 }] }); store("at", at); return at;'), "one",
	runs(`const names = Object.keys(tools).filter((name) => name.startsWith("${TOOL}")), at = load("at"); let tried = "drew"; try { await board.draw({ board: at, items: [{ kind: "text", text: "又", x: 12, y: 60 }] }); } catch (error) { tried = String(error); } return { names, tried, items: (await board.look({ board: at })).items.length };`), "two",
	runs('return await board.erase({ board: load("at"), ids: ["n"] });'), "three",
], async (it) => {
	assert.ok(!(await it.say("one"))[0].isError);
	const flip = (on: boolean) => it.as(it.me, async (ctx: any) => {
		const { list }: any = await ctx.get(ThingsList, { workspace: it.pi, kind: BoardsKind.name, from: "" } as never), { rows }: any = await until(list, (now: any) => now.rows.length > 0, ctx);
		assert.equal(rows.length, 1, "one for everybody, there from the start");
		return (withTicks(await ctx.get(BoardsKind.contract, { workspace: it.pi, thing: rows[0].thing } as never), "edit" as never) as any).switchTool({ tool: "boards", on }, ctx);
	});
	assert.deepEqual(await flip(false), ["boards"]);
	const off = await it.say("two"), last = off.at(-1), said = words(last);
	assert.ok(!last.isError, said);
	assert.match(said, new RegExp(`names.{0,8}\\[\\\\*"${TOOL}look\\\\*"\\]`), "looking is all there is");
	assert.doesNotMatch(said, /drew/);
	assert.match(said, /items\\*": ?1/);
	await it.as(it.me, async (ctx: any) => {
		const ref = await it.boardOf(ctx);
		await until(ref.state, (state: any) => state.kind !== "loading", ctx);
		assert.equal((await (withTicks(ref, "read" as never) as any).readItems({}, ctx)).items.length, 1);
	});
	assert.deepEqual(await flip(true), []);
	const again = (await it.say("three")).at(-1);
	assert.ok(!again.isError, words(again));
}));

// A person's browser in a real Pi Roam, with a stand-in for Kernel: who gets in, who has a tab, what is asked, and what is
// left when a line breaks or a server stops.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until, uuidv7, withAbortSignal, withTicks, Workspace } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, person, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { About, Browser, Key, Tabs, VERSION } from "../plugins/browser/contract.ts";
import manifest from "../plugins/browser/plugin.json" with { type: "json" };
import { blocked, riskOf, siteOf } from "../plugins/browser/rules.ts";
import { claimed } from "../plugins/browser/keeper.ts";
import { kernelStandIn } from "./kernel.ts";

const PLUGIN = fileURLToPath(new URL("../plugins/browser/", import.meta.url)), KEY = "acc1-key", TOOL = "shanhai__browser__web__", SHOP = "https://shop.example/";
const TIME = { timeout: 40_000 };
const soon = async <T>(what: string, look: () => T | undefined | false | Promise<T | undefined | false>): Promise<T> => {
	for (let tries = 0; tries < 200; tries += 1) {
		const now = await look();
		if (now !== undefined && now !== false) return now;
		await new Promise((done) => setTimeout(done, 25));
	}
	throw assert.fail(what);
};

async function world(body: (it: any) => Promise<void>, { key = KEY, asks = "20", waits = "20", slow = 60_000, script = [] as any[] } = {}) {
	const kernel = await kernelStandIn(KEY, "acc1-other", "acc2-key"), before = { ...process.env };
	kernel.now.slow = slow;
	Object.assign(process.env, { KERNEL_API_URL: kernel.address, KERNEL_API_KEY: key, BROWSER_ASKS: asks, BROWSER_WAITS: waits });
	const server: any = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	try {
		const me = await owner(server, context), pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const provider = await testModelProvider(server, { workspace: pi, by: me, script }, context), model = { provider, model: ids.model("faux-1"), thinking: "off" };
		const as = async (who: any, work: (ctx: any) => Promise<any>) => (await server.client(who, context)).root(work, context);
		const make = (name: string, workspace = pi) => as(me, async (ctx) => (await (withTicks(await ctx.get(Workspace, { workspace } as never), "make" as never) as any).makeWorkspace({ kind: SessionWorkspace.name, name, input: { model } }, ctx)).workspace);
		const session = await make("买东西");
		/** As that session's own worker. */
		const agent = (what: string, args: object | undefined = undefined, at = session, ends?: AbortSignal): Promise<any> => as({ kind: "worker", session: at }, async (ctx) => {
			const tabs = await ctx.get(Tabs, {}), now = ends === undefined ? ctx : withAbortSignal(ends, ctx);
			return args === undefined ? tabs[what](now) : tabs[what](args, now);
		});
		const mine = (what: string, args?: object, who = me): Promise<any> => as(who, async (ctx) => {
			const all = await ctx.get(Browser, {});
			return args === undefined ? all[what](ctx) : all[what](args, ctx);
		});
		const now = (who = me): Promise<any> => as(who, async (ctx) => until((await ctx.get(Browser, {})).now, () => true, ctx));
		/** Answers the next question of that kind. */
		const says = async (said: string, kind?: string) => {
			const ask: any = await soon(`nobody asks (${kind})`, async () => (await now()).asks.find((one: any) => kind === undefined || one.kind === kind));
			await mine("answer", { ask: ask.ask, said });
			return ask;
		};
		const goes = async (url = SHOP, at = session) => {
			const [answer] = await Promise.all([agent("open", { url, why: "看看" }, at), says("once", "site").catch(() => {})]);
			return answer;
		};
		const ref = (answer: any, words: string) => Number(new RegExp(`\\[(\\d+) \\S+ ${words}[\\] ]`).exec(answer.text)![1]);
		await body({ server, kernel, me, pi, as, make, model, session, agent, mine, now, says, goes, ref });
		assert.deepEqual(server.errors, []);
	} finally {
		await server.close(context);
		kernel.close();
		for (const name of ["KERNEL_API_URL", "KERNEL_API_KEY", "BROWSER_ASKS", "BROWSER_WAITS"]) if (before[name] === undefined) delete process.env[name];
	}
}

test("where nobody goes, and what is asked", () => {
	for (const url of ["http://localhost/", "http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/", "http://192.168.1.1/", "http://169.254.169.254/", "http://[::1]/", "http://[::ffff:10.0.0.1]/", "http://[fd00::1]/", "http://nas/", "http://nas.local/", "file:///etc/passwd", "javascript:alert(1)", "https://me:pw@shop.example/", "https://roam.example.com/x", "https://ROAM.example.com:8443/", "nonsense"]) assert.equal(blocked(url, ["roam.example.com"]), true, url);
	for (const url of [SHOP, "http://1.1.1.1/", "https://[2606:4700::1111]/", "https://测试.cn/"]) assert.equal(blocked(url, ["roam.example.com"]), false, url);
	assert.equal(siteOf("https://www.shop.example/a"), "shop.example");
	const fact = (kind: string, words: string, more = {}) => ({ kind, words, near: "", sends: "", secret: false, lines: false, href: "", ...more }) as never;
	for (const [risk, one, key] of [["ask", fact("button", "查询")], ["ask", fact("button", "")], ["grave", fact("button", "提交订单")], ["grave", fact("button", "OK", { near: "删除这个文件？" })], ["none", fact("link", "评论 (23)")], ["grave", fact("link", "退出登录")], ["none", fact("field", "搜索")], ["ask", fact("field", "搜索", { sends: "搜索" }), "Enter"], ["grave", fact("field", "留言", { sends: "Send" }), "Enter"], ["none", fact("field", "留言", { lines: true }), "Enter"], ["none", fact("button", "删除"), "Tab"], ["ask", undefined, "Enter"], ["grave", fact("choice", "自动续费")], ["none", fact("choice", "只看未付")]] as const) assert.equal(riskOf(one as never, key), risk, JSON.stringify(one));
});

test("which tab is which after the browser started anew", () => {
	const place = (target: string, url: string) => ({ target, url, title: "", opener: "" }), row = (tab: number, target: string, who: "agent" | "person", session = "s") => ({ tab, target, who, session });
	const found = (rows: any[], before: any[], after: any[]) => [...claimed(rows, before, after)].map(([tab, { target }]) => [tab, target]).sort();
	const rows = [row(1, "a", "agent"), row(2, "b", "person", "")];
	assert.deepEqual(found(rows, [place("a", "A"), place("b", "B"), place("x", "about:blank")], [place("n1", "about:blank"), place("n2", "B"), place("n3", "A")]), [[1, "n3"], [2, "n2"]]);
	assert.deepEqual(found(rows, [place("a", "A"), place("b", "B")], [place("n1", "C"), place("n2", "A")]), [[1, "n2"], [2, "n1"]], "one went on");
	assert.deepEqual(found(rows, [place("a", "A"), place("b", "B")], [place("n1", "C"), place("n2", "D")]), [], "both did");
	assert.deepEqual(found(rows, [place("a", "A"), place("b", "A")], [place("n1", "A"), place("n2", "A")]), [], "an agent's and the person's at one address");
	assert.deepEqual(found(rows, [place("a", "A"), place("b", "B")], [place("a", "A"), place("b", "C")]), [[1, "a"], [2, "b"]], "nothing changed");
});

test("an agent opens a page the person allows, and works on it", TIME, () => world(async (it) => {
	assert.equal(VERSION, manifest.version);
	await it.as(it.me, async (ctx: any) => assert.equal(await (await ctx.get(About, {})).version({}, ctx), VERSION));
	const opening = it.agent("open", { url: SHOP, why: "买耳机" }), ask = await it.says("always");
	assert.deepEqual([ask.kind, ask.site, ask.why], ["site", "shop.example", "买耳机"]);
	const page = await opening;
	assert.equal(page.why, "");
	assert.match(page.text, /^# 商店/);
	assert.equal([...it.kernel.browsers.values()][0].start, "about:blank");
	// Typing asks nothing, pressing does.
	const acting = it.agent("act", { tab: page.tab, rev: page.rev, steps: [{ do: "fill", ref: it.ref(page, "搜索"), text: "耳机" }, { do: "click", ref: it.ref(page, "查询") }] });
	const press = await it.says("once", "press");
	assert.deepEqual([press.words, press.grave], [["查询"], false]);
	const found = await acting;
	assert.deepEqual([found.why, found.done, found.title], ["", 2, "找到"]);
	assert.equal((await it.agent("act", { tab: page.tab, rev: page.rev, steps: [{ do: "wait" }] })).why, "stale");
	assert.equal(Buffer.from((await it.agent("look", { tab: page.tab })).data, "base64").toString(), `picture of ${SHOP}found`);
	const long = await it.agent("open", { url: `${SHOP}help`, why: "", tab: page.tab });
	assert.deepEqual([long.part, long.parts], [1, 2]);
	assert.match((await it.agent("read", { tab: page.tab, part: 2 })).text, /^第二段/);
	const past = await it.as(it.me, async (ctx: any) => until((await ctx.get(Browser, {})).past, () => true, ctx));
	assert.deepEqual(past.map(({ what, words }: any) => [what, words]), [["open", ""], ["press", "查询"], ["open", ""]]);
	// The last tab takes the browser with it, which has nothing worth keeping.
	assert.equal((await it.agent("close", { tab: page.tab })).why, "");
	await soon("the browser stays", () => it.kernel.browsers.size === 0);
	assert.ok((await it.as(it.me, async (ctx: any) => (await ctx.get(Key, {})).spent(ctx))).dollars >= 0.0125);
	assert.ok(!JSON.stringify(await it.now()).includes("geheim"));
}));

test("the app is told each step and where it is before it is done; the agent only what changed", TIME, () => world(async (it) => {
	const page = await it.goes();
	assert.deepEqual([(await it.now()).width, (await it.now()).height], [390, 844]);
	const slow = it.agent("act", { tab: page.tab, rev: page.rev, steps: [{ do: "fill", ref: "搜索", text: "耳机" }, { do: "click", ref: "慢" }] });
	await it.says("once", "press");
	const moves = await soon("no steps are told", async () => (await it.now()).tabs[0].moves[0] && (await it.now()).tabs[0].moves);
	assert.deepEqual(moves, [
		{ do: "fill", x: 10, y: 402, width: 100, height: 40, words: "搜索", text: "耳机", view: 1 },
		{ do: "click", x: 10, y: 402, width: 100, height: 40, words: "慢", text: "", view: 1 },
	]);
	const done = await slow;
	assert.deepEqual([done.why, done.changes, done.text], ["", true, '+ [1 输入框 搜索 = "耳机"]\n- [1 输入框 搜索 = ""]']);
	assert.deepEqual((await it.now()).tabs[0].moves, []);
	assert.equal((await it.agent("read", { tab: page.tab, find: "查询" })).text.split("\n").length, 3);
	assert.equal((await it.agent("read", { tab: page.tab })).changes, false);
	assert.equal((await it.agent("act", { tab: page.tab, rev: done.rev + 2, steps: [{ do: "click", ref: "没有的" }] })).why, "gone");
}, { slow: 300 }));

test("the person's own way out to the web", TIME, () => world(async (it) => {
	const only = () => [...it.kernel.browsers.values()][0], proxy = { protocol: "http", host: "203.0.113.7", port: 8080, username: "me", password: "geheim" };
	await it.mine("proxy", proxy);
	assert.equal((await it.now()).proxy, "203.0.113.7:8080");
	await it.goes();
	const [first] = [...it.kernel.proxies.keys()];
	assert.equal(only().proxy, first, "a new browser has it");
	await it.mine("proxy", { ...proxy, port: 8081 });
	await soon("the old one stays", () => it.kernel.proxies.size === 1);
	assert.notEqual(only().proxy, first, "one that is open, too");
	await assert.rejects(it.mine("proxy", { ...proxy, host: "dead.example" }), (error: any) => error.code === "shanhai.browser.proxy-failed" && !/geheim/.test(error.message));
	await assert.rejects(it.mine("proxy", { ...proxy, host: "192.168.1.2" }), /blocked/);
	assert.equal((await it.now()).proxy, "203.0.113.7:8081", "what works stays");
	assert.ok(!JSON.stringify(await it.now()).includes("geheim"));
	it.kernel.now.poor = true;
	await assert.rejects(it.mine("proxy", proxy), (error: any) => error.code === "shanhai.browser.plan");
	await it.mine("noProxy");
	assert.deepEqual([only().proxy, (await it.now()).proxy], ["", ""]);
	await soon("it stays at Kernel", () => it.kernel.proxies.size === 0);
}));

test("no is no, silence too; a site for good; hands free, but not for what is grave", TIME, () => world(async (it) => {
	const first = it.agent("open", { url: SHOP, why: "" });
	await it.says("no");
	assert.equal((await first).why, "denied");
	assert.equal(it.kernel.browsers.size, 0, "nothing is opened for a no");
	assert.equal((await it.agent("open", { url: "http://192.168.1.1/", why: "" })).why, "blocked");
	const page = await it.goes(), press = (words: string, answer = page) => it.agent("act", { tab: answer.tab, rev: answer.rev, steps: [{ do: "click", ref: it.ref(answer, words) }] });
	const one = press("查询");
	await assert.rejects(it.says("always", "press"), /can't be answered/);
	await it.says("free", "press");
	assert.equal((await one).title, "找到");
	let again = await it.agent("open", { url: SHOP, why: "", tab: page.tab });
	assert.equal((await press("查询", again)).title, "找到", "not asked again");
	again = await it.agent("open", { url: SHOP, why: "", tab: page.tab });
	const order = press("提交订单", again), ask = await soon("nobody asks", async () => (await it.now()).asks[0]);
	assert.equal(ask.grave, true);
	await assert.rejects(it.mine("answer", { ask: ask.ask, said: "free" }), /can't be answered/);
	await it.mine("answer", { ask: ask.ask, said: "no" });
	assert.equal((await order).why, "denied");
	assert.equal([...it.kernel.browsers.values()][0].tabs.some(({ title }: any) => title === "下单了"), false);
	await it.mine("rule", { site: "shop.example", rule: "never" });
	assert.equal((await it.agent("open", { url: SHOP, why: "" })).why, "denied");
}));

test("a question nobody answers is kept, and a yes that comes late is for just that", TIME, () => world(async (it) => {
	const kept = () => soon("it isn't kept", async () => (await it.now()).asks.find((one: any) => one.kept)), only = async () => (await it.now()).asks.length;
	const open = () => it.agent("open", { url: SHOP, why: "买耳机" });
	assert.equal((await open()).why, "silent");
	assert.equal((await open()).why, "silent");
	const site = await kept();
	assert.deepEqual([await only(), site.kind, site.site, site.why, it.kernel.browsers.size], [1, "site", "shop.example", "买耳机", 0], "asked twice, there once, and no browser costs anything");
	assert.deepEqual(await it.mine("answer", { ask: site.ask, said: "once" }), { heard: false }, "the app has to say it");
	const page = await open(), press = (words: string, rev = page.rev) => it.agent("act", { tab: page.tab, rev, steps: [{ do: "click", ref: words }] });
	assert.deepEqual([page.why, await only()], ["", 0]);
	// What is grave: a yes is for these steps on this page, and once.
	assert.equal((await press("提交订单")).why, "silent");
	const order = await kept();
	assert.deepEqual([order.kind, order.grave, order.words], ["press", true, ["提交订单"]]);
	await it.mine("answer", { ask: order.ask, said: "once" });
	assert.equal((await press("查询")).why, "silent", "it is for nothing else");
	assert.deepEqual(await it.mine("answer", { ask: (await kept()).ask, said: "no" }), { heard: true }, "nothing to go on with");
	const again = await it.agent("read", { tab: page.tab });
	assert.equal((await press("提交订单", again.rev)).title, "下单了", "read again, it is the same page");
	const back = await it.agent("open", { url: SHOP, why: "", tab: page.tab });
	assert.equal((await press("提交订单", back.rev)).why, "silent", "once");
	// It goes with its tab; one of an agent that was stopped isn't kept at all.
	await it.mine("take", { tab: page.tab });
	await soon("it stays without its tab", async () => (await only()) === 0);
	const stop = new AbortController(), stopped = it.agent("open", { url: "https://other.example/", why: "" }, it.session, stop.signal).catch(() => {});
	await soon("nobody asks", async () => (await only()) === 1);
	stop.abort();
	await stopped;
	await soon("it is kept", async () => (await only()) === 0);
}, { asks: "0.4" }));

test("a sign-in waits with its question, asleep", TIME, () => world(async (it) => {
	const page = await it.goes();
	await it.mine("take", { tab: page.tab });
	await it.mine("giveBack", { tab: page.tab });
	await it.agent("close", { tab: page.tab });
	const ask = await soon("it isn't kept", async () => (await it.now()).asks.find((one: any) => one.kept));
	assert.deepEqual([ask.kind, it.kernel.browsers.size, it.kernel.profiles.size], ["logins", 1, 0]);
	await it.mine("answer", { ask: ask.ask, said: "once" });
	await soon("it stays", () => it.kernel.browsers.size === 0);
	assert.deepEqual([it.kernel.profiles.size, (await it.now()).asks], [1, []]);
}, { asks: "0.6" }));

test("a page that goes elsewhere is not told before the person allows it", TIME, () => world(async (it) => {
	for (const [url, kind] of [["https://sneaky.example/", "blocked"], ["https://jump.example/", "denied"]] as const) {
		const opening = it.agent("open", { url, why: "" });
		await it.says("once", "site");
		if (kind === "denied") await soon("no second question", async () => (await it.now()).asks.some(({ site }: any) => site === "other.example")).then(() => it.says("no"));
		const answer = await opening;
		assert.equal(answer.why, kind);
		assert.doesNotMatch(JSON.stringify(answer), /geheim/);
	}
	const page = await it.goes(), going = it.agent("act", { tab: page.tab, rev: page.rev, steps: [{ do: "click", ref: it.ref(page, "别处") }] });
	await it.says("no", "site");
	const answer = await going;
	assert.deepEqual([answer.why, /geheim/.test(JSON.stringify(answer))], ["denied", false]);
	assert.equal((await it.agent("read", { tab: page.tab })).text, "", "it doesn't stay there");
	assert.equal((await it.agent("open", { url: "https://nowhere.example/", why: "" }).then((x: any) => x, (x: any) => x) as any).why, "silent");
}, { asks: "2" }));

test("the person takes over in the middle, signs in, and gives it back", TIME, () => world(async (it) => {
	const page = await it.goes(), slow = it.agent("act", { tab: page.tab, rev: page.rev, steps: [{ do: "fill", ref: it.ref(page, "搜索"), text: "privat" }, { do: "click", ref: it.ref(page, "慢") }] });
	await it.says("once", "press");
	await soon("it doesn't work", async () => (await it.now()).tabs[0].doing === "act" && it.kernel.asked.filter((one: string) => one.endsWith("/execute")).length >= 2);
	await new Promise((done) => setTimeout(done, 150));
	// Kernel can't say that it stopped: then it is not the person's, and goes on.
	const [before] = (await it.now()).tabs;
	it.kernel.now.stuck = true;
	await assert.rejects(it.mine("take", { tab: page.tab }), /unreachable|off/);
	assert.deepEqual([(await it.now()).tabs[0].who, (await it.now()).tabs[0].turn, before.work.state], ["agent", before.turn, "running"]);
	it.kernel.now.stuck = false;
	const { turn } = await it.mine("take", { tab: page.tab });
	assert.equal((await slow).why, "taken");
	assert.deepEqual([turn, (await it.now()).tabs[0].turn, (await it.now()).tabs[0].work.state], [before.turn + 1, turn, "cancelled"]);
	assert.equal([...it.kernel.browsers.values()][0].tabs.filter(({ url }: any) => url === SHOP).length, 1, "its tab stays");
	for (const [what, args] of [["read", {}], ["look", {}], ["close", {}], ["act", { rev: page.rev, steps: [{ do: "wait" }] }], ["open", { url: SHOP, why: "" }]] as const) assert.equal((await it.agent(what, { tab: page.tab, ...args })).why, "person", what);
	assert.deepEqual((await it.agent("tabs")).tabs, [{ tab: page.tab, title: "", url: "", who: "person" }]);
	const waits = it.agent("handoff", { tab: page.tab, why: "等你", login: false });
	await new Promise((done) => setTimeout(done, 150));
	assert.equal((await it.now()).tabs[0].who, "person", "who has it keeps it");
	await it.mine("go", { tab: page.tab, url: `${SHOP}login` });
	assert.deepEqual(await it.mine("giveBack", { tab: page.tab, note: "好了", keep: true }), { heard: true });
	const back = await waits;
	assert.deepEqual([back.why, back.note, back.title], ["", "好了", "登录"]);
	assert.equal(it.kernel.profiles.size, 1);
	const after = await it.now();
	assert.deepEqual([after.kept, after.unsaved, after.phase], [true, false, "open"]);
	assert.equal((await it.agent("act", { tab: page.tab, rev: back.rev, steps: [{ do: "fill", ref: 2, text: "x" }] })).why, "secret");
	assert.deepEqual(await it.mine("giveBack", { tab: page.tab }).catch((error: any) => error.code), "shanhai.browser.not-now");
	// The next browser has them.
	await it.mine("quit", {});
	assert.equal(it.kernel.browsers.size, 0);
	await it.goes();
	assert.notEqual([...it.kernel.browsers.values()][0].profile, "");
	await it.mine("forgetLogins");
	assert.deepEqual([it.kernel.browsers.size, it.kernel.profiles.size, (await it.now()).kept], [0, 0, false]);
}));

test("the wait for a person ends: too long, stopped, or the tab is gone", TIME, () => world(async (it) => {
	const page = await it.goes();
	assert.equal((await it.agent("handoff", { tab: page.tab, why: "登录", login: true })).why, "waiting");
	const [tab] = (await it.now()).tabs;
	assert.deepEqual([tab.who, tab.why, tab.login], ["waiting", "登录", true]);
	assert.deepEqual(await it.mine("giveBack", { tab: page.tab }), { heard: false }, "the app has to say it");
	const waits = it.agent("handoff", { tab: page.tab, why: "登录", login: true });
	await soon("it isn't handed over", async () => (await it.now()).tabs[0].who === "waiting");
	await it.mine("close", { tab: page.tab });
	assert.equal((await waits).why, "gone");
}, { waits: "1" }));

test("the person's own tabs are nobody else's, until they are shared", TIME, () => world(async (it) => {
	const page = await it.goes(), { tab, net } = await it.mine("open", { url: "mail.example" });
	assert.equal(net, "");
	assert.deepEqual((await it.agent("tabs")).tabs.map((one: any) => one.tab), [page.tab]);
	assert.equal((await it.agent("read", { tab })).why, "gone");
	await assert.rejects(it.mine("open", { url: "http://localhost:3000" }), /blocked/);
	assert.equal((await it.now()).front, tab);
	// A window the agent's page opens is the agent's, and the picture stays where it was.
	const more = await it.agent("act", { tab: page.tab, rev: page.rev, steps: [{ do: "click", ref: it.ref(page, "新窗口") }] });
	assert.equal(more.why, "");
	assert.equal((await it.agent("tabs")).tabs.length, 2);
	await it.mine("share", { tab, session: it.session });
	assert.match((await it.agent("read", { tab })).text, /geheim im postfach/, "allowed with the tab");
	await it.mine("unshare", { tab });
	assert.equal((await it.agent("read", { tab })).why, "gone");
	// Keeping the sign-ins loads all anew: everybody has their own tab after that.
	const before = await it.now(), other = await it.make("另一个");
	const back = it.agent("handoff", { tab: page.tab, why: "登录", login: true });
	await soon("it isn't handed over", async () => (await it.now()).tabs.some(({ who }: any) => who === "waiting"));
	await it.mine("giveBack", { tab: page.tab, keep: true });
	assert.equal((await back).title, "商店");
	const shape = (now: any) => now.tabs.map(({ tab, session, url }: any) => [tab, session, url]);
	assert.deepEqual(shape(await it.now()), shape(before));
	assert.deepEqual((await it.agent("tabs", undefined, other)).tabs, [], "another session has none of it");
	// The picture, and what drives it: only of what the person has in front, as they know it.
	const look = await it.mine("view", { control: false });
	assert.match(look.url, /read/);
	const one = async () => (await it.now()).tabs.find((all: any) => all.tab === tab), drives = (more: object) => it.mine("view", { control: true, ...more });
	const notNow = (error: any) => error.code === "shanhai.browser.not-now";
	await assert.rejects(drives({}), /gone/);
	await assert.rejects(drives({ tab: page.tab, turn: (await it.now()).tabs.find((all: any) => all.tab === page.tab).turn }), notNow, "an agent has it");
	await it.mine("show", { tab });
	await assert.rejects(drives({ tab }), notNow);
	await assert.rejects(drives({ tab, turn: (await one()).turn - 1 }), notNow, "of an earlier time");
	const view = await drives({ tab, turn: (await one()).turn });
	assert.match(view.url, /control/);
	assert.ok(view.until > Date.now() && view.until < Date.now() + 6 * 60_000);
	await it.mine("show", { tab: page.tab });
	await assert.rejects(drives({ tab, turn: (await one()).turn }), notNow, "another is in front");
	assert.ok(!JSON.stringify(await it.now()).includes("/live/"));
	await soon("its own arrow is seen", async () => (await it.now()).bare && [...it.kernel.browsers.values()][0].bare);
}));

test("whoever else writes there, none of it", TIME, () => world(async (it) => {
	const mate = await person(it.server, { name: "同事", in: [it.session] }, context);
	assert.equal((await it.agent("open", { url: SHOP, why: "" })).why, "shared");
	const alone = await it.make("自己的");
	await it.goes(SHOP, alone);
	assert.deepEqual((await it.now(mate)).tabs, []);
	await assert.rejects(it.mine("take", { tab: 1 }, mate), /gone/);
	await assert.rejects(it.mine("view", { control: true }, mate), /gone/);
	const { tab } = await it.mine("open", { url: SHOP });
	await assert.rejects(it.mine("share", { tab, session: it.session }), (error: any) => error.code === "shanhai.browser.shared");
	await assert.rejects(Promise.race([it.as(it.me, async (ctx: any) => (await ctx.get(Tabs, {})).tabs(ctx)), new Promise((_, stop) => setTimeout(() => stop(new Error("nobody answers")), 1500))]));
}));

test("two sessions at once open one browser; five tabs are enough", TIME, () => world(async (it) => {
	await it.mine("rule", { site: "shop.example", rule: "always" });
	const other = await it.make("另一个"), open = (at: string) => it.agent("open", { url: SHOP, why: "" }, at);
	const answers = await Promise.all([open(it.session), open(other), open(it.session), open(other), open(other)]);
	assert.deepEqual(answers.map(({ why }) => why), ["", "", "", "", ""]);
	assert.equal(it.kernel.browsers.size, 1);
	assert.equal((await open(other)).why, "full");
	assert.equal((await it.now()).tabs.length, 5);
	// Handed over in one, the other goes on.
	await it.mine("take", { tab: answers[0].tab });
	assert.equal((await it.agent("read", { tab: answers[1].tab }, other)).why, "");
	await it.as(it.me, async (ctx: any) => (withTicks(await ctx.get(Workspace, { workspace: it.pi } as never), "move" as never) as any).removeWorkspace({ workspace: other }, ctx));
	await soon("its tabs stay", async () => (await it.now()).tabs.length === 2 && [...it.kernel.browsers.values()][0].tabs.filter(({ url }: any) => url === SHOP).length === 2);
}));

test("a line that breaks: nothing is done twice, and what isn't known is said", TIME, () => world(async (it) => {
	await it.mine("rule", { site: "shop.example", rule: "always" });
	it.kernel.now.cut = "POST /browsers {";
	const page = await it.agent("open", { url: SHOP, why: "" });
	assert.deepEqual([page.why, it.kernel.browsers.size], ["", 1], "the one that was made is found again");
	it.kernel.now.cut = String.raw`\"do\":\"click\"`;
	const acting = it.agent("act", { tab: page.tab, rev: page.rev, steps: [{ do: "click", ref: it.ref(page, "帮助") }, { do: "wait", seconds: 0 }] });
	assert.equal((await acting).why, "unknown");
	it.kernel.now.cut = "";
	assert.equal((await it.agent("act", { tab: page.tab, rev: page.rev, steps: [{ do: "wait" }] })).why, "stale", "it has to look first");
	// Kernel closed it, and nobody was told.
	it.kernel.browsers.clear();
	assert.equal((await it.agent("read", { tab: page.tab })).why, "gone");
	assert.equal((await it.agent("open", { url: SHOP, why: "" })).why, "");
	it.kernel.browsers.clear();
	assert.equal((await it.agent("open", { url: SHOP, why: "" })).why, "", "a new one at once");
	await it.mine("quit", {});
	it.kernel.now.full = true;
	assert.equal((await it.agent("open", { url: SHOP, why: "" })).why, "full");
}));

test("a box of the page is the person's to answer", TIME, () => world(async (it) => {
	const page = await it.goes(), acting = it.agent("act", { tab: page.tab, rev: page.rev, steps: [{ do: "click", ref: it.ref(page, "问我") }] });
	await it.says("once", "press");
	assert.deepEqual([(await acting).why, (await it.now()).tabs[0].dialog], ["dialog", "真的吗"]);
	assert.equal((await it.agent("read", { tab: page.tab })).why, "dialog");
	await it.mine("take", { tab: page.tab });
	await it.mine("giveBack", { tab: page.tab });
	assert.equal((await it.agent("read", { tab: page.tab })).why, "");
}));

test("a sign-in nobody kept is asked about before the browser goes", TIME, () => world(async (it) => {
	const page = await it.goes();
	await it.mine("take", { tab: page.tab });
	await it.mine("giveBack", { tab: page.tab });
	assert.equal((await it.agent("close", { tab: page.tab })).why, "");
	await it.says("once", "logins");
	await soon("it stays", () => it.kernel.browsers.size === 0);
	assert.equal(it.kernel.profiles.size, 1);
}));

test("the key goes in and never comes out, and what hangs on it is said", TIME, () => world(async (it) => {
	const key = (what: string, args?: object) => it.as(it.me, async (ctx: any) => { const ref = await ctx.get(Key, {}); return args === undefined ? ref[what](ctx) : ref[what](args, ctx); });
	const status = () => it.as(it.me, async (ctx: any) => until((await ctx.get(Key, {})).status, () => true, ctx));
	const keep = async (args: object) => { for (let tries = 1; ; tries += 1) try { return await key("keep", args); } catch (error: any) { if (tries === 20 || error.code !== "vault-failed") throw error; await new Promise((done) => setTimeout(done, 100)); } };
	assert.equal((await it.now()).ready, false);
	assert.equal((await it.agent("open", { url: SHOP, why: "" })).why, "off");
	assert.equal(await key("check"), "none");
	await assert.rejects(keep({ key: "wrong" }), (error: any) => error.code === "shanhai.browser.key-refused" && !error.message.includes("wrong"));
	await keep({ key: ` ${KEY}\n` });
	assert.deepEqual([await key("check"), (await it.now()).ready, await status()], ["works", true, { from: "person", logins: 0 }]);
	const page = await it.goes();
	await it.mine("take", { tab: page.tab });
	await it.mine("giveBack", { tab: page.tab, keep: true });
	await keep({ key: "acc1-other" });
	assert.equal(it.kernel.browsers.size, 1, "another key of the same account: it goes on");
	await assert.rejects(keep({ key: "acc2-key" }), (error: any) => error.code === "shanhai.browser.other-account");
	await assert.rejects(key("remove", {}), (error: any) => error.code === "shanhai.browser.logins-left");
	await key("remove", { anyway: true });
	assert.deepEqual([it.kernel.browsers.size, it.kernel.profiles.size, await status()], [0, 0, { from: "none", logins: 0 }]);
	const mate = await person(it.server, { name: "同事", in: [it.pi] }, context);
	await assert.rejects(Promise.race([it.as(mate, async (ctx: any) => (await ctx.get(Key, {})).check(ctx)), new Promise((_, stop) => setTimeout(() => stop(new Error("nobody answers")), 1500))]));
}, { key: "" }));

test("a real session's agent gets the page as text, and what to do when it can't", TIME, () => world(async (it) => {
	await it.mine("rule", { site: "shop.example", rule: "always" });
	const say = (answer: string) => it.as(it.me, async (ctx: any) => {
		const talk: any = await ctx.get(AgentConversation, { session: it.session, conversation: ROOT_MAIN } as never), { view } = withTicks(talk, "read" as never) as any;
		await (withTicks(talk, "send" as never) as any).submit({ parts: ["go"], whenBusy: "steer", requestId: uuidv7() }, ctx);
		const now: any = await until(view, (value: any) => JSON.stringify((value?.entries ?? []).filter(({ kind }: any) => kind === "pi.assistant").at(-1) ?? "").includes(`"${answer}"`), ctx);
		return now.entries.filter(({ kind }: any) => kind === "pi.tool-result").map((entry: any) => JSON.stringify(entry.model[0].content)).at(-1);
	});
	const opened = await say("one");
	assert.match(opened, /tab 1 · rev 1 · https:\/\/shop\.example\/ · 商店/);
	assert.match(opened, /按钮/);
	assert.match(await say("two"), /secret|denied|stale: The page isn't/);
}, { script: [
	callAnswer("codemode", { code: `return (await tools.${TOOL}open({ url: "${SHOP}", why: "看看" })).page;` }), "one",
	callAnswer("codemode", { code: `return await tools.${TOOL}act({ tab: 1, rev: 99, steps: [{ do: "click", ref: 1 }] });` }), "two",
] }));

test("a browser that is open gets another size, and not under an agent's hands", TIME, () => world(async (it) => {
	const { tab } = await it.mine("open", { url: "https://shop.example/" });
	await it.mine("resize", { width: 1280, height: 2284 });
	const now = await it.now();
	assert.deepEqual([now.width, now.height, now.tabs[0].tab, [...it.kernel.browsers.values()][0].size], [1280, 2284, tab, "1280x2284"]);
	await it.mine("rule", { site: "rail.example", rule: "always" });
	it.kernel.now.pace = 300;
	const page = await it.agent("open", { url: "https://rail.example/", why: "" }), done = it.agent("act", { tab: page.tab, rev: page.rev, steps: [{ do: "fill", ref: "出发地", text: "南湾" }] });
	while (!(await it.now()).tabs.some(({ doing }: any) => doing === "act")) await new Promise((next) => setTimeout(next, 10));
	await assert.rejects(it.mine("resize", { width: 390, height: 700 }), { code: "shanhai.browser.not-now" });
	assert.equal((await done).why, "");
	await it.mine("quit", { keep: false });
	await assert.rejects(it.mine("resize", { width: 390, height: 700 }), { code: "shanhai.browser.gone" });
}));

test("whoever looks on hears how far the steps are", TIME, () => world(async (it) => {
	await it.mine("rule", { site: "rail.example", rule: "always" });
	it.kernel.now.pace = 200;
	const page = await it.agent("open", { url: "https://rail.example/", why: "" }), one = async () => (await it.now()).tabs[0];
	const steps = [{ do: "fill", ref: "出发地", text: "南湾" }, { do: "check", ref: "只看直达" }, { do: "fill", ref: "目的地", text: "白鹭" }];
	const act = async (rev: number) => {
		const heard: any[] = [];
		let going = true;
		const done = it.agent("act", { tab: page.tab, rev, steps }).finally(() => (going = false));
		for (; going; await new Promise((next) => setTimeout(next, 15))) {
			const now = await one();
			if (now.work !== undefined && JSON.stringify(heard.at(-1)?.work) !== JSON.stringify(now.work)) heard.push(now);
		}
		return { answer: await done, heard };
	};
	const { answer, heard } = await act(page.rev), first = (await one()).work;
	assert.deepEqual([answer.why, first.state, first.done, new Set(heard.filter(({ work }) => work.state === "running").map(({ work }) => work.done)).size], ["", "done", 3, 1], "nobody looks: only how it ended");
	assert.ok(!it.kernel.asked.some((one: string) => one.includes("process")), "and nothing is asked for it");
	await it.mine("view", { control: false, tab: page.tab });
	const again = await act(answer.rev), running = again.heard.filter(({ work }) => work.id > first.id && work.state === "running");
	assert.deepEqual([...new Set(running.map(({ work }) => work.step))], [0, 1, 2]);
	assert.deepEqual(running.map(({ work }) => work.done), running.map(({ work }) => work.done).toSorted((a, b) => a - b));
	assert.deepEqual(running.find(({ work }) => work.step === 1 && work.box !== undefined).work.box, { x: 24, y: 376, width: 150, height: 40 });
	assert.doesNotMatch(JSON.stringify(running.map(({ work }) => work)), /南湾|rail/, "how far, and nothing of what");
	assert.equal(new Set(running[0].moves.map(({ view }: any) => view)).size, 1, "nothing scrolls");
}));

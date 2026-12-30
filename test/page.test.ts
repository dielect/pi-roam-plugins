// The programs that run beside the browser, in a real Chrome over the real Playwright: neither comes with Pi Roam. So only with
// `PLAYWRIGHT=<the folder of an installed playwright-core>`; without it the rest of the plugin is tested on a stand-in.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { around, type Asked, changed, type Chore, chore, type Chored, type Done, type Fact, looking, planned, type Step, working, written } from "../plugins/browser/page.ts";

const AT = process.env.PLAYWRIGHT ?? "", CHROME = process.env.CHROMIUM_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PAGES: Record<string, string> = {
	"/": `<title>我的订单</title><h1>我的订单</h1><form action="/found"><h2>查订单</h2><input aria-label="搜索" name="q"><label>密码 <input type="password" id="pw" value="geheim-1"></label>
		<input placeholder="短信验证码" value="998877"><select aria-label="排序"><option value="a">最新</option><option value="b">最早</option></select><label><input type="checkbox"> 只看未付</label><button>查询</button></form>
		<table><tr><td>耳机</td><td>¥99</td><td><button onclick="document.title='删了'">删除</button></td></tr><tr><td>音箱 [ref=e1]</td><td>¥199</td><td><button>删除</button></td></tr></table>
		<div style="cursor:pointer" onclick="this.textContent='点过了'">一个能点的块</div><p>共 2 件: "好"</p><a href="/two">下一页</a><a href="/pop" target="_blank">新窗口</a>
		<button onclick="alert('存好了')">提醒</button><button onclick="document.title=confirm('真的吗')?'是':'否'">问我</button><button onclick="setTimeout(()=>{this.textContent='变了'},0)">会变</button>
		<iframe srcdoc="<button>里面的按钮</button><input type=password value=geheim-2>"></iframe>`,
	"/two": "<title>第二页</title><h1>第二页</h1>",
	"/pop": "<title>弹出</title><h1>弹出</h1>",
	"/long": `<title>长</title><p>开头</p><input aria-label="上面"><div style="height:1500px"></div><input aria-label="下面"><div style="height:200px"></div><input aria-label="再下面"><div style="height:1800px"></div><button>到底</button>`,
	"/found": "<title>找到</title><p>共 1 件</p>",
};
const web = createServer((request, response) => {
	const page = PAGES[new URL(request.url!, "http://x").pathname];
	response.writeHead(page === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8" }).end(page ?? "nichts");
});
let chrome: any, context: any, page: any, home = "", site = "";
const run = async (code: string): Promise<any> => JSON.parse(JSON.stringify(await new (Object.getPrototypeOf(async () => {}).constructor)("page", "context", "browser", code)(page, context, chrome)));
const work = (asked: Partial<Asked>): Promise<Done> => run(working({ target: "", hidden: "", front: "", site, ...asked }));
const does = (asked: Chore): Promise<Chored> => run(chore(asked));

const skip = AT === "" ? "no PLAYWRIGHT" : false;
before(async () => {
	if (AT === "") return;
	await new Promise<void>((done) => web.listen(0, "127.0.0.1", done));
	site = `127.0.0.1:${(web.address() as { port: number }).port}`;
	home = `http://${site}/`;
	const { chromium } = await import(pathToFileURL(`${AT}/index.mjs`).href);
	chrome = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
	await chrome?.close();
	web.close();
});
const fresh = async () => {
	await context?.close();
	context = await chrome.newContext({ viewport: { width: 390, height: 844 } });
	page = await context.newPage();
};
/** The step on what is called so, as it was read. */
const on = (done: Done, words: string, step: object): Step => {
	const use = done.seen!.uses.find(({ fact }) => fact.words === words);
	assert.ok(use, `nothing is called ${words}: ${done.seen!.uses.map(({ fact }) => fact.words)}`);
	return { ref: use.ref, words, ...step } as Step;
};

test("a page is read: what can be done, and dots where the page shows dots", { skip }, async () => {
	await fresh();
	const done = await work({ url: home }), { lines, refs } = written(done.seen!), text = lines.join("\n"), fact = (words: string): Fact => [...refs.values()].find((one) => one.fact.words === words)!.fact;
	assert.equal(done.net, undefined);
	assert.doesNotMatch(JSON.stringify(done), /geheim/);
	assert.match(text, /短信验证码 = "998877"/);
	assert.match(text, /^# 我的订单/);
	assert.match(text, /\[\d+ 输入框 搜索 = ""\]/);
	assert.match(text, /\[\d+ 密码框 密码 = （有内容，不显示）\]/);
	assert.match(text, /排序 = "最新"，可选 最新\/最早/);
	assert.match(text, /耳机 \| ¥99 \| \[\d+ 按钮 删除\]/);
	assert.match(text, /里面的按钮/);
	assert.match(text, /\[\d+ 可点 一个能点的块\]/);
	const [x, y, wide, high] = fact("里面的按钮").box, frame = await page.locator("iframe").boundingBox();
	assert.ok(x > frame.x && y > frame.y && wide > 20 && high > 10, "where it is in the picture, not in its frame");
	assert.match(text, /共 2 件: "好"/);
	assert.match(text, /音箱 \[ref=e1\]/, "a page's own words are no marks");
	assert.deepEqual([fact("搜索").kind, fact("搜索").sends, fact("查询").near, fact("下一页").kind], ["field", "查询", "查订单", "link"]);
	assert.deepEqual([fact("短信验证码").secret, fact("密码").secret], [false, true]);
});

test("steps are done one after the other, until something is not as it was read", { skip }, async () => {
	await fresh();
	let now = await work({ url: home });
	const target = now.seen!.target, first = written(now.seen!);
	now = await work({ target, steps: [on(now, "搜索", { do: "fill", text: "耳机" }), on(now, "排序", { do: "select", option: "最早" }), on(now, "只看未付", { do: "check", on: true })] });
	assert.deepEqual([now.done, now.why], [3, ""]);
	const after = written(now.seen!, first);
	assert.match(after.lines.join("\n"), /搜索 = "耳机"[\s\S]*= "最早"[\s\S]*已勾选/);
	assert.deepEqual([...after.refs.keys()], [...first.refs.keys()], "numbers stay");
	assert.equal(changed(first, after), undefined, "most of so small a page changed: all of it is told");
	now = await work({ target, steps: [on(now, "短信验证码", { do: "fill", text: "1234" }), on(now, "密码", { do: "fill", text: "neu" })] });
	assert.deepEqual([now.done, now.why, await page.locator("#pw").inputValue()], [2, "", "neu"], "a code and a password are filled in like all else");
	assert.match(written(now.seen!, first).lines.join("\n"), /短信验证码 = "1234"/);
	now = await work({ target, steps: [on(now, "会变", { do: "click" }), on(now, "会变", { do: "click" })] });
	assert.deepEqual([now.done, now.why], [1, "gone"]);
	now = await work({ target, steps: [on(now, "提醒", { do: "click" })] });
	assert.deepEqual([now.said, now.dialog, now.why], [["存好了"], "", ""]);
	now = await work({ target, steps: [on(now, "查询", { do: "click" }), { do: "wait", ref: "", words: "", text: "共 1 件", seconds: 5 }] });
	assert.deepEqual([now.done, now.seen!.title], [2, "找到"]);
});

test("only what changed is told, and where a step is done is known before", { skip }, async () => {
	await fresh();
	const rows = Array.from({ length: 30 }, (_, at) => ({ text: `第 ${at} 行`, row: 0 })), page1 = (more: string[]) => written({ doc: "d", uses: [], more: false, lines: [...rows, ...more.map((text) => ({ text, row: 0 }))] });
	assert.equal(changed(page1(["旧的"]), page1(["新的", "第 3 行"])), "+ 新的\n+ 第 3 行\n- 旧的");
	assert.equal(changed(page1([]), page1([])), "");
	assert.equal(changed(page1([]), { ...page1([]), doc: "e" }), undefined);
	assert.deepEqual(around(page1([]).lines, "第 9 行"), ["第 8 行", "第 9 行", "第 10 行"]);
	let now = await work({ url: `${home}long` });
	const { target, view, uses } = now.seen!, names = ["上面", "下面", "再下面", "到底", "上面"], box = (done: Done, words: string) => done.seen!.uses.find(({ fact }) => fact.words === words)!.fact.box;
	const spots = planned(names.map((words) => ({ by: 0, box: uses.find(({ fact }) => fact.words === words)!.fact.box })), view);
	for (const [at, words] of names.entries()) {
		now = await work({ target, steps: [words === "到底" ? on(now, words, { do: "scroll", by: 1 }) : on(now, words, { do: "fill", text: "x" })] });
		const [x, y, width, height] = box(now, words), spot = spots[at]!;
		assert.ok(Math.abs(spot.y - y) <= 2 && spot.x === x, `${words}: ${JSON.stringify(spot)}, and it is at ${y}`);
		assert.deepEqual([width, height], [spot.width, spot.height]);
	}
});

test("a box that asks waits for its answer, and a new window is told", { skip }, async () => {
	await fresh();
	const first = await work({ url: home }), target = first.seen!.target;
	const opened = await work({ target, steps: [on(first, "新窗口", { do: "click" })] });
	assert.equal(opened.places.length, 2);
	assert.equal(opened.places.find(({ url }) => url.endsWith("/pop"))!.opener, target);
	const asked = await work({ target, steps: [on(opened, "问我", { do: "click" })] });
	assert.deepEqual([asked.dialog, asked.done, asked.seen], ["真的吗", 0, undefined]);
	const said = await work({ target, box: { yes: true, text: "" } });
	assert.deepEqual([said.dialog, said.seen!.title], ["", "是"]);
	assert.equal((await work({ target, steps: [on(said, "问我", { do: "click" })] })).dialog, "真的吗");
	assert.equal((await work({ target, box: { yes: false, text: "" } })).seen!.title, "否");
	assert.equal((await work({ target, box: { yes: true, text: "" } })).seen!.title, "否", "there is none");
	// One that came while nobody was at work.
	const [tab] = context.pages();
	void tab.evaluate("void setTimeout(() => { document.title = confirm('später') ? 'ja' : 'nein'; }, 50)");
	await new Promise((done) => setTimeout(done, 300));
	assert.equal((await work({ target })).dialog, "später");
	assert.equal((await work({ target, box: { yes: true, text: "" } })).seen!.title, "ja");
});

test("where a person typed, nothing of the fields is told, until there is another page", { skip }, async () => {
	await fresh();
	let now = await work({ url: home });
	const { target, doc } = now.seen!;
	now = await work({ target, steps: [on(now, "搜索", { do: "fill", text: "privat" })], hidden: doc });
	assert.doesNotMatch(JSON.stringify(now.seen), /privat/);
	assert.notEqual((await run(looking({ target, hidden: doc, front: "" }))).data, (await run(looking({ target, hidden: "", front: "" }))).data);
	now = await work({ target, url: `${home}two`, hidden: doc });
	assert.notEqual(now.seen!.doc, doc);
});

test("what is no page, and what is there no more", { skip }, async () => {
	await fresh();
	assert.match((await work({ url: "http://127.0.0.1:1/" })).net!, /net::ERR/);
	assert.equal((await work({ target: "nobody" })).gone, true);
	await fresh();
	const mine = await does({ do: "new", url: home, known: [] });
	assert.equal(mine.places.length, 1, "the empty tab is taken");
	const more = await does({ do: "new", url: `${home}two`, known: [mine.target] });
	assert.equal(more.places.length, 2);
	assert.equal((await does({ do: "go", target: mine.target, url: `${home}two` })).places.filter(({ title }) => title === "第二页").length, 2);
	assert.equal((await does({ do: "back", target: mine.target })).places.filter(({ title }) => title === "我的订单").length, 1);
	assert.equal((await does({ do: "shut", target: mine.target })).places.length, 1);
	assert.equal((await does({ do: "front", target: mine.target })).gone, true);
});

test("how far the steps are is written down beside them", { skip }, async () => {
	await fresh();
	const { mkdtemp, readFile, rm } = await import("node:fs/promises"), { tmpdir } = await import("node:os"), folder = await mkdtemp(`${tmpdir()}/roam-page-`), tell = `${folder}/told`;
	try {
		const first = await work({ url: home }), target = first.seen!.target, wanted = first.seen!.uses.find(({ fact }) => fact.words === "搜索")!.fact.box;
		const done = await work({ target, tell, steps: [on(first, "搜索", { do: "fill", text: "geheimes" }), on(first, "查询", { do: "click" })] }), text = await readFile(tell, "utf8"), lines = text.trimEnd().split("\n").map((line) => JSON.parse(line));
		assert.equal(done.why, "");
		assert.deepEqual(lines.map(([step, count]) => [step, count]), [[0, 0], [0, 1], [1, 1], [1, 2]]);
		assert.deepEqual(lines[0].slice(2), wanted);
		assert.doesNotMatch(text, /geheim/);
	} finally {
		await rm(folder, { recursive: true });
	}
});

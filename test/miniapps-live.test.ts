import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CodemodeSandbox } from "@earendil-works/pi-roam/v1/worker";
import { checked, type Run } from "../plugins/miniapps/check.ts";
import { applied, joined, Refusal } from "../plugins/miniapps/data.ts";
import { flaws, wide } from "../plugins/miniapps/design.ts";
import { FRAGMENTS, GUIDES, guide, LAYOUTS } from "../plugins/miniapps/guides.ts";
import { DESCRIPTION, INSTRUCTIONS, MAKING, NAMED } from "../plugins/miniapps/instructions.ts";

const sample = (name: string) => readFileSync(new URL(`miniapps/${name}.js`, import.meta.url), "utf8"), NONE = { rows: [], values: [] }, at = "2026-12-28T09:00:00+08:00";
const refused = (what: RegExp) => (error: unknown) => error instanceof Refusal && (what.test(error.message) || (console.error(error.message), false));
const box = new CodemodeSandbox({ timeoutMs: 1000, tools: [] }), run: Run = (code) => box.execute(code) as never;
test.after(() => box.close());

test("what is right passes, tapped everywhere", async () => {
	assert.equal((await checked(sample("calculator"), {}, NONE, run, at)).definition.title, "计算器");
	assert.deepEqual((await checked(sample("todos"), {}, NONE, run, at)).data.lists, { todos: { name: "text", day: "date", done: "bool" } });
});

test("what agents are shown as good passes", async () => {
	for (const { examples, text } of Object.values(GUIDES)) for (const { source, pictures } of examples) {
		assert.ok(text.includes(source));
		assert.ok((await checked(source, {}, NONE, run, at, { pictures: new Set(pictures) })).definition.title);
	}
	for (const name of Object.keys(LAYOUTS)) assert.ok(GUIDES[name] !== undefined && GUIDES.components!.text.includes(`- ${name}: `), name);
	// Named at all times they would be what everything is made into.
	for (const name of Object.keys(LAYOUTS)) assert.ok(!MAKING.includes(name), name);
	for (const [says, fragment] of FRAGMENTS) await checked(`export default { title: "一", data: { values: { ratio: { type: "number", start: 15 } } }, view: () => App([${fragment}]), actions: { sets: ({ values }, to) => { values.ratio = to; } } }`, {}, NONE, run, at, { pictures: new Set(["a", "b"]) }).catch((error) => assert.fail(`${says}: ${error.message}`));
	// It goes with every request, whether a mini app is made or not: what it takes to write one is read when it is.
	const always = [DESCRIPTION, MAKING, NAMED, INSTRUCTIONS].join("").length;
	assert.ok(always < 2400, `${always} letters`);
});

test("several guides at once say what goes for all of them once", () => {
	const both = guide(["Console", "network"]), once = (words: string) => both.split(words).length - 1;
	assert.equal(once("A mini app is a script,"), 1);
	assert.ok(both.includes(GUIDES.Console!.text) && both.includes(GUIDES.network!.text));
});

test("the first data a guide shows goes with its example", async () => {
	const { text, examples } = GUIDES.Checklist!, ops = [...text.matchAll(/\{ op: "add".*?\} \}|\{ op: "add".*?fields: \{\} \}/g)].map(([one]) => new Function(`return ${one}`)());
	assert.equal(ops.length, 4);
	await checked(examples[0]!.source, {}, NONE, run, at, { ops });
});

test("the first data is tried with the mini app", async () => {
	const source = "export default { title: 't', data: { lists: { a: { n: 'number' } } }, view: ({ lists }) => App(lists.a.length < 3 ? [] : [Text({ text: lists.a[0].n.toFixed(1) })]) }";
	const ops = [1, null, 3].map((n, id) => ({ op: "add" as const, list: "a", id: `${id}`, fields: { n } }));
	await checked(source, {}, NONE, run, at, { ops });
	await assert.rejects(checked(source, {}, NONE, run, at, { ops: [...ops].reverse().map((op, id) => ({ ...op, id: `${id}`, fields: { n: id === 0 ? null : 1 } })) }), refused(/with its data now/));
	await assert.rejects(checked(source, {}, NONE, run, at, { ops: [{ op: "add", list: "b", id: "x", fields: {} }] }), refused(/no list "b"/));
});

test("a picture there is none of is said", async () => {
	const source = "export default { title: 't', view: () => App([Image({ picture: 'lake' }), List({ children: [Row({ key: 1, title: 'a', picture: null })] })]) }";
	await assert.rejects(checked(source, {}, NONE, run, at, { pictures: new Set(["hill"]) }), refused(/no picture "lake"; it has hill/));
	await checked(source, {}, NONE, run, at, { pictures: new Set(["lake"]) });
});

test("parts of a page stand together as its author likes, where a phone has room for that", async () => {
	const app = (view: string) => `export default { title: "一", data: { values: { on: { type: "bool", start: false } } }, view: () => ${view}, actions: { ticks: ({ values }) => { values.on = !values.on; } } }`;
	const right = (view: string) => checked(app(view), {}, NONE, run, at, { pictures: new Set(["a"]) }), wrong = (view: string, what: RegExp) => assert.rejects(right(view), refused(what));
	await right(`App({ look: { ground: "night", letters: "serif", accent: "gold" }, children: [Cover({ picture: "a", title: "零点", children: [Countdown({ to: "2027-01-01T00:00+08:00" })] }), Timeline({ children: [Moment({ key: 1, time: "18:30", title: "出发", at: "2026-12-31T18:30+08:00", done: false, tap: ["ticks"] })] }), Photos({ children: [Photo({ key: 1, picture: "a", title: "江边" })] })] })`);
	await right(`App([Track({ name: "一", from: { code: "HND" }, to: { code: "CTS" }, done: 0.5 }), Text({ text: "带伞" })])`);
	await right(`App([Pages({ children: [Cover({ picture: "a", title: "一" }), Cover({ title: "二" })] })])`);
	await wrong(`App([Text({ text: "一段" }), Cover({ title: "二" })])`, /stands first in the App/);
	await wrong(`App([Journal({ name: "A", title: "b", children: [Chapter({ key: 1, title: "一", text: "二" })] }), Text({ text: "三" })])`, /whole page: it stands alone/);
	await wrong(`App([Photo({ key: 1, picture: "a" })])`, /a Photos has Photos/);
	await wrong(`App([Countdown({ to: "2027-01-01T00:00" })])`, /a time with where it is from/);
	await wrong(`App([Timeline({ children: [Moment({ key: 1, time: "一", title: "二", tap: ["none"] })] })])`, /no action "none"/);
	await wrong(`App({ look: { ground: "#123456" }, children: [] })`, /look/);
	await wrong(`App([Panel({ children: [Panel({ children: [Text({ text: "一" })] })] })])`, /Panel within a Panel/);
});

test("what won't fit a phone, or shouts, is said", () => {
	const part = (component: string, fields: object = {}, ...children: any[]) => ({ component, ...fields, ...(children.length === 0 ? {} : { children }) }) as any;
	const says = (what: RegExp | undefined, ...children: any[]) => {
		const found = flaws(part("App", {}, ...children), "本周开销", true);
		if (what === undefined) assert.deepEqual(found, []); else assert.match(found.join("\n"), what);
	};
	const button = (title: string, more: object = {}) => part("Button", { title, tap: ["a"], ...more });
	says(/button "一个很长的按钮".*fewer columns/, part("Grid", { columns: 4 }, button("一个很长的按钮")));
	says(undefined, part("Grid", { columns: 4 }, ...["7", "8", "9", "÷"].map((key) => button(key, { style: "glass" }))));
	says(/more than one prominent/, button("存", { style: "prominent" }), button("发", { style: "prominent" }));
	says(/says the title again/, part("Text", { text: "本周开销", style: "title" }));
	says(/table of 5 columns/, part("Table", { columns: ["a", "b", "c", "d", "e"], rows: [] }));
	says(/segment "正在进行中的事情"/, part("Segments", { value: "a", options: ["正在进行中的事情", "b", "c", "d", "e"], set: "x" }));
	says(/Section within a Section/, part("Section", {}, part("Section")));
	says(/700 letters/, part("Text", { text: "字".repeat(700) }));
	says(/no emoji/, part("Text", { text: "🎉 做完了" }));
	says(/13 things directly/, ...Array.from({ length: 13 }, () => part("Divider")));
	says(/side by side/, part("Stack", { across: true }, ...["第一个按钮", "第二个按钮", "第三个按钮"].map((title) => button(title, { style: "glass", icon: "star" }))));
	says(undefined, part("Stack", { across: true }, part("Text", { text: "很长的一行字会自己换行所以没有关系" }), part("Badge", { text: "推荐" })));
	// What people wrote is theirs, however long.
	assert.deepEqual(flaws(part("App", {}, part("Text", { text: "字".repeat(900) })), "t", false), []);
	assert.equal(wide("ab中", 10), 21);
});

test("what is wrong is said where it is", async () => {
	const wrong = (body: string, what: RegExp) => assert.rejects(checked(`export default { title: "t", ${body} }`, {}, NONE, run, at), refused(what));
	await Promise.all([
		wrong("view: () => App([Button({ title: 'x', colour: 'red', tap: ['a'] })]), actions: { a: () => {} }", /App\/0\/Button\/colour: unknown field/),
		wrong("view: () => App([Button({ title: 'x', tap: ['b'] })]), actions: { a: () => {} }", /no action "b"; there are a/),
		wrong("view: () => App(['words'])", /for words use Text/),
		wrong("view: () => App([Slider({ value: 1, min: 0, max: 2 })])", /either `tap` or `set`/),
		wrong("view: () => App([Slider({ value: 1, min: 0, max: 2, set: 'n' })])", /"n" is not in `local`/),
		wrong("view: ({ lists }) => App([Text({ text: lists.a[0].n })]), data: { lists: { a: { n: 'text' } } }", /view, with its data now: .*undefined/),
		wrong("view: () => App([Button({ title: 'x', tap: ['a'] })]), data: { lists: { l: { n: 'number' } } }, actions: { a: ({ lists }) => lists.l.add({ n: 'one' }) }", /action a: l\.n is a number, and "one" is none/),
		wrong("view: () => App([Button({ title: 'x', tap: ['a'] })]), actions: { a: () => fetch('https://example.com') }", /fetch/),
		wrong("view: () => { for (;;) {} }", /time/i),
		wrong("view: () => Text({ text: 'x' })", /one App/),
		wrong("data: { lists: { l: { n: 'colour' } } }, view: () => App([])", /data\/lists/),
	]);
	await assert.rejects(checked("export default { title: 't', view: () => App([) }", {}, NONE, run, at), refused(/./));
});

test("changes of several at once lose nothing, and twice is once", () => {
	const data = joined({}, { lists: { a: { n: "number", t: "text" } }, values: { goal: { type: "number", start: 5 } } });
	let now = applied(data, NONE, ["x", "y", "z"].map((id, n) => ({ op: "add", list: "a", id, fields: { n } }) as const));
	const order = () => [...now.rows].sort((a, b) => a.at - b.at).map(({ id }) => id).join("");
	now = applied(data, now, [{ op: "add", list: "a", id: "x", fields: { n: 0 } }]);
	assert.equal(order(), "xyz");
	assert.throws(() => applied(data, now, [{ op: "add", list: "a", id: "x", fields: { n: 9 } }]), refused(/already/));
	now = applied(data, applied(data, now, [{ op: "set", list: "a", id: "x", fields: { t: "甲" } }]), [{ op: "set", list: "a", id: "x", fields: { n: 7 } }]);
	assert.deepEqual(now.rows.find(({ id }) => id === "x")!.fields, { n: 7, t: "甲" });
	for (let turn = 0; turn < 200; turn += 1) now = applied(data, now, [{ op: "move", list: "a", id: turn % 2 ? "x" : "z", before: "y" }]);
	assert.equal(order(), "zxy");
	now = applied(data, now, [{ op: "move", list: "a", id: "z", before: null }, { op: "delete", list: "a", id: "x" }, { op: "delete", list: "a", id: "x" }, { op: "set", list: "a", id: "x", fields: { n: 1 } }]);
	assert.equal(order(), "yz");
	assert.throws(() => applied(data, now, [{ op: "value", name: "goal", value: "six" }]), refused(/goal is a number/));
	assert.throws(() => applied(data, now, [{ op: "add", list: "__proto__", id: "q", fields: {} }]), refused(/no list/));
	assert.throws(() => joined(data, { lists: { a: { n: "text" } } }), refused(/another name/));
	assert.deepEqual(joined(data, { lists: { a: { more: "bool" } } }).lists!.a, { n: "number", t: "text", more: "bool" });
});

test("notes are held to what they are for", async () => {
	const notes = (fields: string, ...children: string[]) => `export default { title: "t", data: { lists: { liked: {} } }, view: ({ lists }) => App([Notes({ ${fields} children: [${children.join(", ")}] })]), actions: { like: ({ lists }, key) => { if (lists.liked.get(key)) lists.liked.delete(key); else lists.liked.add({ id: key }); } } }`;
	const note = (key: string, more = 'pictures: ["lake"]') => `Note({ key: "${key}", title: "湖", ${more} })`, has = { pictures: new Set(["lake"]) }, wrong = (source: string, what: RegExp) => assert.rejects(checked(source, {}, NONE, run, at, has), refused(what));
	await checked(notes('like: "like", liked: lists.liked.map((one) => one.id),', note("a"), note("b"), note("c", "")), {}, NONE, run, at, has);
	await checked(notes(""), {}, NONE, run, at, has);
	await checked(notes("", note("a", "")), {}, NONE, run, at, has);
	await wrong(notes("", note("a"), note("a")), /two of them have the key "a"/);
	await wrong(notes("", note("a", 'pictures: ["lake", "hill"]')), /pictures\/1: the mini app has no picture "hill"/);
	await wrong(notes('like: "love",', note("a")), /no action "love"/);
	await wrong(notes("").replace("App([", "App([Divider(), "), /stands alone/);
	await wrong("export default { title: 't', view: () => App([Note({ key: 1, title: 'a' })]) }", /a Notes has Notes/);
	await wrong(notes("", note("a").replace("湖", "湖".repeat(30))), /too long for a note/);
});

test("a checklist and a slip are held to what they are for", async () => {
	const wrong = (source: string, what: RegExp) => assert.rejects(checked(source, {}, NONE, run, at), refused(what));
	const list = (fields: string, items = 'Item({ key: "a", title: "灯" })', actions = "check: ({ lists }, keys, done) => { for (const key of keys) if (done) lists.done.add({ id: key }); else lists.done.delete(key); }") => `export default { title: "t", data: { lists: { done: {} } }, view: ({ lists }) => App([Checklist({ ${fields} done: lists.done.map((one) => one.id), children: [${items}] })]), actions: { ${actions} } }`;
	await checked(list('check: "check",'), {}, NONE, run, at);
	await checked(list('check: "check",', ""), {}, NONE, run, at);
	await wrong(list(""), /check/);
	await wrong(list('check: "check", add: "more",'), /no action "more"/);
	await wrong(list('check: "check",', undefined, "check: (state, keys) => keys.none.x"), /action check/);
	await wrong(list('check: "check",', 'Item({ key: "a", title: "灯" }), Item({ key: "a", title: "灯" })'), /have the key "a"/);
	const slip = (inside: string, more = "") => `export default { title: "t", data: { values: { n: { type: "number", start: 1 } } }, view: ({ values }) => App([Slip({ label: "共", value: "1", children: [${inside}] })${more}]), actions: { set: ({ values }, n) => { values.n = n; } } }`, amount = 'Amount({ title: "金额", value: values.n, tap: ["set"] })';
	await checked(slip(amount), {}, NONE, run, at);
	await wrong(slip(amount, ", Divider()"), /stands alone/);
	await wrong(slip(""), /one to five/);
	await wrong(slip('Text({ text: "a" })'), /a Slip has/);
	await wrong(slip('Amount({ title: "金额", value: 1 })'), /either `tap` or `set`/);
});

test("the other layouts are held to what they are for", async () => {
	const has = { pictures: new Set(["a"]) }, wrong = (view: string, what: RegExp) => assert.rejects(checked(`export default { title: "t", view: () => App([${view}]), actions: { go: () => {} } }`, {}, NONE, run, at, has), refused(what)), right = (view: string) => checked(`export default { title: "t", view: () => App([${view}]), actions: { go: () => {} } }`, {}, NONE, run, at, has);
	const poster = 'Poster({ key: 1, title: "燃沙", picture: "a" })';
	await right(`Posters({ wish: "go", children: [Shelf({ title: "一", children: [${poster}] }), Shelf({ title: "二", children: [${poster}] })] })`);
	await wrong(`Posters([${poster}])`, /a Shelf has Posters/);
	await wrong(`Posters({ wish: "no", children: [Shelf({ title: "一", children: [${poster}] })] })`, /no action "no"/);
	await wrong('Journal({ name: "A", title: "b", cover: "b", children: [] })', /cover: the mini app has no picture "b"/);
	await wrong('Story([Scene({ key: 1, title: "风", picture: "b" })])', /no picture "b"/);
	await wrong(`Story([Scene({ key: 1, title: "${"风".repeat(40)}" })])`, /too long for a picture/);
	await wrong('Album({ collect: "no", children: [Specimen({ key: 1, title: "花" })] })', /no action "no"/);
	await right('Breath({ minutes: [25], rhythms: [{ title: "专注", phases: [{ word: "专注", seconds: 1500, to: "still" }] }], done: "go" })');
	await wrong('Breath({ minutes: [], rhythms: [] })', /minutes/);
});

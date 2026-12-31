// Code is checked before it is kept, and data is held to what the code says of it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checker, WASM } from "../plugins/miniapps/check.ts";
import { applied, begins, misfits, Refusal } from "../plugins/miniapps/data.ts";
import { DESCRIPTION, DESIGN, GUIDE, INSTRUCTIONS, MAKING, NAMED } from "../plugins/miniapps/instructions.ts";
import type { Edit, Survey } from "../plugins/miniapps/live.ts";

const TODOS = readFileSync(new URL("miniapps/todos.swift", import.meta.url), "utf8");
const checks = checker(() => readFile(new URL(`../plugins/miniapps/${WASM}`, import.meta.url)));
const check = (source: string, net: object = {}, pictures: string[] = []): Promise<Survey> => checks(source, { net, pictures: new Set(pictures) });
const view = (body: string, more = "") => `struct ContentView: View {\n${more}\nvar body: some View { ${body} }\n}`;
const refused = (what: RegExp) => (error: unknown) => error instanceof Refusal && (what.test(error.message) || (console.error(error.message), false));

test("what is wrong with the code is said, all of it, with its line", async () => {
	const { shared } = await check(TODOS);
	assert.deepEqual(shared.map(({ name, start }) => [name, start]), [["todos", []], ["goal", 5]]);
	await assert.rejects(check(view('VStack { Txt("a")\nText("b").foo() }')), refused(/line 3[^]*Txt[^]*line 4[^]*foo/));
	await assert.rejects(check(view('Text("a"')), refused(/line/));
	await assert.rejects(check(view('Text("a")', "@Shared var a: [Color] = []")), refused(/Color can't be kept/));
	await assert.rejects(check(view('Image("cat")')), refused(/no picture "cat"/));
	await assert.rejects(check(view('Image("cat")'), {}, ["dog"]), refused(/it has dog/));
	await check(view('Image("cat")'), {}, ["cat"]);
	// Neither takes the server with it.
	await assert.rejects(check(view(Array(3000).fill("1").join(" + ").replace(/^/, "Text(\"\\(") + ")\")")), refused(/nested too deeply/));
	await assert.rejects(check(view('Text("a")', "@Shared var a = forever()") + "\nfunc forever() -> Int { var n = 0; while true { n += 1 }; return n }"), Refusal);
	await check(TODOS);
});

test("the code and what it asks of the network have the same names", async () => {
	const code = view('Button("开") { call("lamp", ["on": true]) }', "@Source var now: Now?") + "\nstruct Now: Decodable { let temp: Double; enum CodingKeys: String, CodingKey { case temp = \"temperature_2m\" } }";
	const now = { url: "https://api.example/now" }, lamp = { url: "http://192.168.1.4/lamp", title: "灯", method: "POST", params: { on: "bool" } };
	await assert.rejects(check(code), refused(/no "now"[^]*no "lamp"/));
	await assert.rejects(check(code, { sources: { now, then: now }, commands: { lamp } }), refused(/sources\/then: nothing reads it/));
	const survey = await check(code, { sources: { now }, commands: { lamp } });
	assert.deepEqual(misfits({ temperature_2m: "21.5" }, survey, "now"), []);
	assert.match(misfits({ temperature: 21.5 }, survey, "now").join(), /now\.temperature_2m is not there/);
	assert.match(misfits([1], survey, "now").join(), /read as Now/);
	// What it answers is waited for.
	const find = view('Button("找") { Task { found = (try? await call("find", ["q": "a"], as: [Song].self)) ?? [] } }', "@State private var found: [Song] = []") + "\nstruct Song: Decodable { let id: Int }";
	await assert.rejects(check(find), refused(/no "find"/));
	await check(find, { commands: { find: { url: "http://nas.local/songs", title: "找歌", method: "GET", params: { q: "text" } } } });
});

/** The interpreter does the same (`StoreTests.swift`): what a phone shows and what is kept here can't be two things. */
test("a change does what it says, in full, and what is wrong is refused", async () => {
	const survey = await check(TODOS), take = (values: any, ...edits: Edit[]) => applied(survey, values, edits, true);
	const start = begins(survey, {}), one = take(start, { op: "insert", at: ["todos"], value: { title: "甲" } }), id = one.ids[0] as string;
	assert.match(id, /^[0-9A-F-]{36}$/);
	assert.deepEqual(one.values.todos, [{ id, title: "甲", done: false, kind: "home", due: null }]);
	const row = { id: id.toLowerCase() };
	const all = take(one.values, { op: "set", at: ["todos", row, "done"], value: true }, { op: "add", at: ["goal"], value: 2 }, { op: "set", at: ["todos", row, "kind"], value: "w" }, { op: "insert", at: ["todos"], value: { title: "乙" }, after: null }, { op: "insert", at: ["todos"], value: { title: "丙" }, after: id });
	const titles = (values: any) => values.todos.map(({ title }: any) => title).join("");
	assert.deepEqual([titles(all.values), (all.values.todos as any)[1].kind, all.values.goal], ["乙甲丙", "work", 7]);
	assert.equal(titles(take(all.values, { op: "move", at: ["todos"], id, after: null }).values), "甲乙丙");
	assert.equal(titles(take(all.values, { op: "move", at: ["todos"], id }).values), "乙丙甲");
	assert.equal(titles(take(all.values, { op: "remove", at: ["todos"], id }).values), "乙丙");
	assert.equal(take(all.values, { op: "set", at: ["goal"], value: 7 }).values, all.values, "nothing changed is the very same");
	for (const [edit, what] of [
		[{ op: "set", at: ["todo"], value: 1 }, /no @Shared var "todo"; there is todos, goal/],
		[{ op: "set", at: ["goal"], value: "six" }, /goal is a whole number, and "six"/],
		[{ op: "add", at: ["goal"], value: 0.5 }, /whole number/],
		[{ op: "insert", at: ["todos"], value: { name: "甲" } }, /Todo has no name; there is [a-z, ]*id, kind, title/],
		[{ op: "insert", at: ["todos"], value: {} }, /needs title/],
		[{ op: "insert", at: ["todos"], value: { title: "甲", id } }, /already/],
		[{ op: "set", at: ["todos", 0 as never, "done"], value: true }, /./],
		[{ op: "set", at: ["todos", row, "kind"], value: "shop" }, /one of "home", "work"/],
		[{ op: "set", at: ["todos", row, "due"], value: "tomorrow" }, /a date/],
		[{ op: "set", at: ["todos", row, "constructor"], value: 1 }, /no constructor/],
		[{ op: "remove", at: ["todos"], id: "x" }, /no row "x"/],
		[{ op: "drop", at: ["goal"] }, /no entry/],
	] as [Edit, RegExp][]) assert.throws(() => take(one.values, edit), refused(what), JSON.stringify(edit));
	// For a person somebody else was just quicker, and nothing is wrong.
	assert.equal(applied(survey, one.values, [{ op: "set", at: ["todos", { id: "x" }, "done"], value: true }, { op: "remove", at: ["todos"], id: "x" }, { op: "insert", at: ["todos"], value: { title: "甲", id } }]).values, one.values);
});

test("dictionaries, sets and choices with something in them are kept, too", async () => {
	const survey = await check(view('Text("a")', "@Shared var by: [String: [Int]] = [:]\n@Shared var tags: Set<String> = []\n@Shared var last = State.none\n@Shared var maybe: Todo?") + "\nenum State { case none; case at(Int, String) }\nstruct Todo { var title: String }");
	const take = (values: any, ...edits: Edit[]) => applied(survey, values, edits, true).values, start = begins(survey, {});
	assert.deepEqual(start, { by: {}, tags: [], last: "none", maybe: null });
	const next = take(start, { op: "set", at: ["by", "周一"], value: [1, 2] }, { op: "set", at: ["tags"], value: ["a", "b", "a"] }, { op: "set", at: ["last"], value: { at: [3, "x"] } }, { op: "set", at: ["maybe"], value: { title: "甲" } });
	assert.deepEqual(next, { by: { 周一: [1, 2] }, tags: ["a", "b"], last: { at: [3, "x"] }, maybe: { title: "甲" } });
	assert.deepEqual(take(next, { op: "drop", at: ["by", "周一"] }, { op: "set", at: ["maybe", "title"], value: "乙" }).maybe, { title: "乙" });
	assert.throws(() => take(start, { op: "set", at: ["last"], value: { at: ["3", "x"] } }), refused(/whole number/));
	assert.throws(() => take(start, { op: "set", at: ["maybe", "title"], value: "乙" }), refused(/nothing yet/));
});

test("another version keeps what fits it, and what is new begins", async () => {
	const first = await check(TODOS), old = applied(first, begins(first, {}), [{ op: "insert", at: ["todos"], value: { title: "甲", done: true } }]).values;
	const second = await check(TODOS.replace("var done = false;", "var done = false; var stars = 1; var owner: String;").replace("goal = 5", 'goal = "五"'));
	const next = begins(second, old) as any;
	assert.deepEqual([next.todos[0].title, next.todos[0].done, next.todos[0].stars, next.todos[0].owner, next.goal], ["甲", true, 1, "", "五"]);
	// Back again: what was there is there.
	assert.deepEqual((begins(first, next) as any).todos[0].stars, 1);
	const third = await check(TODOS.replace("@Shared var goal = 5\n", ""));
	assert.equal((begins(third, old) as any).goal, 5, "what the code doesn't have any more isn't thrown away");
});

test("too much is refused", async () => {
	const survey = await check(view('Text("a")', "@Shared var text = \"\"\n@Shared var all: [String] = []")), set = (name: string, value: unknown) => applied(survey, begins(survey, {}), [{ op: "set", at: [name], value }]);
	assert.throws(() => set("text", "字".repeat(20_001)), refused(/20000 at most/));
	assert.throws(() => set("all", Array(5001).fill("a")), refused(/5000 at most/));
	assert.throws(() => set("all", Array(4000).fill("a".repeat(300))), refused(/1 MB/));
});

// The first goes with every request, whether a mini app is made or not; the second only to an agent that makes one.
test("agents are told little, and the rest when they ask", () => {
	const always = [DESCRIPTION, GUIDE, NAMED, INSTRUCTIONS].join("").length, asked = [MAKING, DESIGN].join("").length;
	assert.ok(always < 1300, `${always} letters`);
	assert.ok(asked < 8000, `${asked} letters`);
	assert.ok(!MAKING.includes("var body"));
});

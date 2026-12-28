import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CodemodeSandbox } from "@earendil-works/pi-roam/v1/worker";
import { checked, type Run } from "../plugins/cards/check.ts";
import { applied, joined, Refusal } from "../plugins/cards/data.ts";

const sample = (name: string) => readFileSync(new URL(`cards/${name}.js`, import.meta.url), "utf8"), NONE = { rows: [], values: [] }, at = "2026-12-28T09:00:00+08:00";
const refused = (what: RegExp) => (error: unknown) => error instanceof Refusal && (what.test(error.message) || (console.error(error.message), false));
const box = new CodemodeSandbox({ timeoutMs: 1000, tools: [] }), run: Run = (code) => box.execute(code) as never;
test.after(() => box.close());

test("what is right passes, tapped everywhere", async () => {
	assert.equal((await checked(sample("calculator"), {}, NONE, run, at)).definition.title, "计算器");
	assert.deepEqual((await checked(sample("todos"), {}, NONE, run, at)).data.lists, { todos: { name: "text", day: "date", done: "bool" } });
});

test("what is wrong is said where it is", async () => {
	const wrong = (body: string, what: RegExp) => assert.rejects(checked(`export default { title: "t", ${body} }`, {}, NONE, run, at), refused(what));
	await Promise.all([
		wrong("view: () => Card([Button({ title: 'x', colour: 'red', tap: ['a'] })]), actions: { a: () => {} }", /Card\/0\/Button\/colour: unknown field/),
		wrong("view: () => Card([Button({ title: 'x', tap: ['b'] })]), actions: { a: () => {} }", /no action "b"; there are a/),
		wrong("view: () => Card(['words'])", /for words use Text/),
		wrong("view: () => Card([Slider({ value: 1, min: 0, max: 2 })])", /either `tap` or `set`/),
		wrong("view: () => Card([Slider({ value: 1, min: 0, max: 2, set: 'n' })])", /"n" is not in `local`/),
		wrong("view: ({ lists }) => Card([Text({ text: lists.a[0].n })]), data: { lists: { a: { n: 'text' } } }", /view, with its data now: .*undefined/),
		wrong("view: () => Card([Button({ title: 'x', tap: ['a'] })]), data: { lists: { l: { n: 'number' } } }, actions: { a: ({ lists }) => lists.l.add({ n: 'one' }) }", /action a: l\.n is a number, and "one" is none/),
		wrong("view: () => Card([Button({ title: 'x', tap: ['a'] })]), actions: { a: () => fetch('https://example.com') }", /fetch/),
		wrong("view: () => { for (;;) {} }", /time/i),
		wrong("view: () => Text({ text: 'x' })", /one Card/),
		wrong("data: { lists: { l: { n: 'colour' } } }, view: () => Card([])", /data\/lists/),
	]);
	await assert.rejects(checked("export default { title: 't', view: () => Card([) }", {}, NONE, run, at), refused(/./));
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

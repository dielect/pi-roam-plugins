import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { loadText, runtimeText } from "../plugins/miniapps/runtime.ts";

const NAMES = ["App", "Text", "Grid", "Button", "Segments", "List", "Row", "Field"];
/** A mini app as its sandbox has it, spoken to in JSON alone, as from outside. */
function open(source: string) {
	const context = createContext({});
	runInContext(runtimeText(NAMES), context);
	const told = runInContext(loadText(source), context);
	const call = (name: string, ...args: unknown[]) => JSON.parse(runInContext(`JSON.stringify(__app.${name}(...${JSON.stringify(args)})) ?? "null"`, context));
	return { told, call };
}
const sample = (name: string) => open(readFileSync(new URL(`miniapps/${name}.js`, import.meta.url), "utf8"));
const now = "2026-12-28T09:00:00+08:00";

test("a calculator counts on the phone alone", () => {
	const { call } = sample("calculator");
	const typed = (keys: string) => {
		let local: any = {};
		for (const key of keys) {
			const done = call("act", "press", [key], { lists: {}, values: {}, local, now }, "x");
			assert.deepEqual(done.ops, []);
			local = done.local;
		}
		return call("view", { lists: {}, values: {}, local, now }).children[0].text;
	};
	assert.equal(typed("12+3="), "15");
	assert.equal(typed("2+3×4="), "20"); // As a pocket calculator, from left to right.
	assert.equal(typed("0.1+0.2="), "0.3");
	assert.equal(typed("5÷0="), "错误");
	assert.equal(typed("5÷0=7"), "7");
	assert.equal(typed("50%"), "0.5");
	assert.equal(typed("1.5.2"), "1.52");
	assert.equal(typed("9×=C4"), "4");
	assert.equal(typed("7+=" ), "7");
});

test("a list tells what changed, row by row", () => {
	const { call, told } = sample("todos");
	assert.equal(told.tile, true);
	const given = { lists: { todos: [{ id: "a", name: "甲", day: "2026-12-28", done: false }, { id: "b", name: "乙", day: "2026-12-29", done: false }] }, values: {}, local: { name: " 丙 " }, now };
	assert.deepEqual(call("act", "toggle", ["a"], given, "s").ops, [{ op: "set", list: "todos", id: "a", fields: { done: true } }]);
	const added = call("act", "add", [], given, "s");
	assert.deepEqual(added.ops, [{ op: "add", list: "todos", id: "rs0", fields: { name: "丙", day: "2026-12-28", done: false } }]);
	assert.equal(added.local.name, "");
	assert.deepEqual(call("act", "remove", ["b"], given, "s").ops, [{ op: "delete", list: "todos", id: "b" }]);
	assert.deepEqual(call("act", "move", ["b", "a"], given, "s").ops, [{ op: "move", list: "todos", id: "b", before: "a" }]);
	const { ops, asks } = call("act", "sort", [], given, "s");
	assert.deepEqual([ops, asks[0].data.length], [[], 2]);
	assert.deepEqual(call("tile", given), { value: "还剩 2 项" });
	assert.equal(call("view", { ...given, lists: { todos: [] } }).children.length, 4);
});

test("showing changes nothing and asks nobody", () => {
	const given = { lists: { a: [{ id: "1", n: 1 }] }, values: {}, local: {}, now };
	const asking = open("export default { title: 't', view: () => { ask('x'); return App([]); } }");
	assert.throws(() => asking.call("view", given), /only in an action/);
	const changing = open("'use strict'; export default { title: 't', data: { lists: { a: { n: 'number' } } }, view: ({ lists }) => { lists.a[0].n = 2; return App([]); } }");
	assert.throws(() => changing.call("view", given), /read only|read-only/);
	assert.throws(() => open("const a = 1;"), /export default/);
	assert.throws(() => sample("todos").call("act", "constructor", [], given, "s"), /no action/);
});

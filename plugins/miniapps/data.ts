// A mini app's data: what a change makes of it, and what is refused. Pure. What the changes mean is the interpreter's
// (`Json.take` in `Json.swift`), and both are held to the same cases.
import { randomUUID } from "node:crypto";
import { type Edit, MOST, type Step, type Survey } from "./live.ts";

/** In words its author can act on. */
export class Refusal extends Error {}
const no = (text: string): never => { throw new Refusal(text); };

export type Shape = "text" | "whole" | "number" | "truth" | "date" | "unique" | "link" | { list: Shape } | { group: Shape } | { map: Shape } | { maybe: Shape } | { record: string } | { choice: string };
/** `each`: another one for each row, a new id or the time. `later`: it begins with something only a phone can tell. */
type Field = { is: Shape; start?: unknown; key?: string; each?: "new" | "now"; later?: true };
type Case = { raw?: unknown; values: Shape[] };
type Types = Readonly<Record<string, { fields?: Record<string, Field>; cases?: Record<string, Case> }>>;
export type Values = Readonly<Record<string, unknown>>;
type Fields = Readonly<Record<string, unknown>>;

const typesOf = (survey: Survey) => survey.types as Types;
const own = <T>(of: Readonly<Record<string, T>> | undefined, name: string): T | undefined => (of !== undefined && Object.hasOwn(of, name) ? of[name] : undefined);
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const said = (value: unknown) => { const text = JSON.stringify(value) ?? "nothing"; return text.length > 60 ? `${text.slice(0, 60)}…` : text; };
const within = <K extends string>(shape: Shape, kind: K): any => (typeof shape === "object" && kind in shape ? (shape as any)[kind] : undefined);
const bare = (shape: Shape): Shape => within(shape, "maybe") ?? shape;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, DATE = /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/;
const KINDS = { text: "text", whole: "a whole number", number: "a number", truth: "true or false", date: 'a date ("2026-01-31T09:00:00+08:00")', unique: "a UUID", link: "an address" };

/** The same as it is kept, or undefined: it is none of that kind. */
function plain(value: unknown, kind: string): unknown {
	switch (kind) {
		case "text": return typeof value === "string" ? value : undefined;
		case "whole": return Number.isSafeInteger(value) ? value : undefined;
		case "number": return typeof value === "number" && Number.isFinite(value) ? value : undefined;
		case "truth": return typeof value === "boolean" ? value : undefined;
		case "date": return typeof value === "string" && DATE.test(value) && !Number.isNaN(Date.parse(value)) ? value : undefined;
		// As Swift writes them, so that one is found again.
		case "unique": return typeof value === "string" && UUID.test(value) ? value.toUpperCase() : undefined;
		case "link": return typeof value === "string" && value !== "" ? value : undefined;
	}
	return undefined;
}
const begun = (field: Field): unknown => (field.each === "new" ? randomUUID().toUpperCase() : field.each === "now" ? new Date().toISOString() : field.start);

/** The value with all that may be left out of it, or a refusal. */
export function fits(value: unknown, shape: Shape, types: Types, where: string): unknown {
	if (typeof shape === "string") {
		const kept = plain(value, shape) ?? no(`${where} is ${KINDS[shape]}, and ${said(value)} is none`);
		return typeof kept === "string" && kept.length > MOST.text ? no(`${where} has ${kept.length} letters, and ${MOST.text} at most fit`) : kept;
	}
	if ("maybe" in shape) return value === null || value === undefined ? null : fits(value, shape.maybe, types, where);
	if ("list" in shape || "group" in shape) {
		if (!Array.isArray(value)) return no(`${where} is a list, and ${said(value)} is none`);
		if (value.length > MOST.rows) no(`${where} has ${value.length} rows, and ${MOST.rows} at most fit`);
		const inner = "list" in shape ? shape.list : shape.group, all = value.map((one, at) => fits(one, inner, types, `${where}[${at}]`));
		if ("group" in shape) return [...new Map(all.map((one) => [JSON.stringify(one), one])).values()];
		if (hasIds(inner, types)) { const ids = new Set(all.map((row) => (row as Fields).id)); if (ids.size < all.length) no(`${where} has two rows of one id`); }
		return all;
	}
	if ("map" in shape) return isFields(value) ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key === "__proto__" ? no(`${where} can't have that key`) : key, fits(one, shape.map, types, `${where}.${key}`)])) : no(`${where} is a dictionary, and ${said(value)} is none`);
	if ("record" in shape) {
		const fields = types[shape.record]?.fields ?? {};
		if (!isFields(value)) return no(`${where} is a ${shape.record}, { ${Object.keys(fields).join(", ")} }, and ${said(value)} is none`);
		for (const key of Object.keys(value)) if (own(fields, key) === undefined) no(`${where}: ${shape.record} has no ${key}; there is ${Object.keys(fields).join(", ")}`);
		const made: Record<string, unknown> = {};
		for (const [name, field] of Object.entries(fields)) {
			const given = own(value, name) ?? begun(field);
			if (given !== undefined) made[name] = fits(given, field.is, types, `${where}.${name}`);
			else if (field.later !== true) no(`${where} needs ${name}`);
		}
		return made;
	}
	return chosen(value, shape.choice, types, (one, inner) => fits(one, inner, types, `${where}.${shape.choice}`)) ?? no(`${where} is one of ${Object.keys(types[shape.choice]?.cases ?? {}).map((name) => `"${name}"`).join(", ")}, and ${said(value)} is none`);
}
function chosen(value: unknown, name: string, types: Types, inside: (value: unknown, shape: Shape) => unknown): unknown {
	const cases = types[name]?.cases ?? {};
	if (isFields(value)) {
		const [[key, all] = ["", undefined], ...others] = Object.entries(value), one = own(cases, key);
		return others.length === 0 && one !== undefined && one.values.length > 0 && Array.isArray(all) && all.length === one.values.length ? { [key]: all.map((value, at) => inside(value, one.values[at]!)) } : undefined;
	}
	if (typeof value === "string" && own(cases, value)?.values.length === 0) return value;
	return Object.entries(cases).find(([, one]) => one.values.length === 0 && one.raw !== undefined && one.raw === value)?.[0];
}
const hasIds = (shape: Shape, types: Types) => within(shape, "record") !== undefined && own(types[within(shape, "record")]?.fields, "id") !== undefined;

/** What another version left, as this one has it: what fits stays, and so does what this one doesn't know. */
function carried(value: unknown, shape: Shape, types: Types): unknown {
	if (typeof shape === "string") return plain(value, shape);
	if ("maybe" in shape) return value === null ? null : carried(value, shape.maybe, types) ?? null;
	if ("list" in shape || "group" in shape) return Array.isArray(value) ? value.map((one) => carried(one, "list" in shape ? shape.list : shape.group, types)).filter((one) => one !== undefined) : undefined;
	if ("map" in shape) return isFields(value) ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, carried(one, shape.map, types)]).filter(([, one]) => one !== undefined)) : undefined;
	if ("record" in shape) {
		if (!isFields(value)) return undefined;
		const made: Record<string, unknown> = { ...value };
		for (const [name, field] of Object.entries(types[shape.record]?.fields ?? {})) {
			const old = own(value, name), kept = (old === undefined ? undefined : carried(old, field.is, types)) ?? begun(field) ?? (field.later === true ? undefined : empty(field.is, types));
			if (kept === undefined) delete made[name]; else made[name] = kept;
		}
		return made;
	}
	return chosen(value, shape.choice, types, (one, inner) => carried(one, inner, types) ?? empty(inner, types));
}
function empty(shape: Shape, types: Types): unknown {
	if (typeof shape === "string") return { text: "", whole: 0, number: 0, truth: false, date: new Date(0).toISOString(), unique: randomUUID().toUpperCase(), link: "about:blank" }[shape];
	if ("maybe" in shape) return null;
	if ("map" in shape) return {};
	if ("record" in shape) return carried({}, shape, types);
	if ("choice" in shape) { const [name, one] = Object.entries(types[shape.choice]?.cases ?? {})[0] ?? ["", { values: [] }]; return one.values.length === 0 ? name : { [name]: one.values.map((inner) => empty(inner, types)) }; }
	return [];
}

/** What there is once the code is another one: what was there, and what the code begins with where there is nothing. */
export function begins(survey: Survey, values: Values): Values {
	const types = typesOf(survey), next: Record<string, unknown> = { ...values };
	for (const { name, shape, start } of survey.shared) {
		const kept = own(values, name) === undefined ? undefined : carried(values[name], shape as Shape, types);
		if (kept !== undefined) next[name] = kept; else if (start !== undefined) next[name] = start; else delete next[name];
	}
	return held(next);
}
function held(values: Values): Values {
	if (Buffer.byteLength(JSON.stringify(values)) > MOST.bytes) no(`a mini app holds ${MOST.bytes / 1024 / 1024} MB of data at most`);
	return values;
}

/** All of `edits`, one after another. What nothing changed is the very same. `sure`: see `LiveApp.apply`. */
export function applied(survey: Survey, values: Values, edits: readonly Edit[], sure = false): { values: Values; ids: unknown[] } {
	const types = typesOf(survey), ids: unknown[] = [];
	let now = values;
	for (const edit of edits) {
		const [name, ...path] = edit.at, one = typeof name === "string" ? survey.shared.find((held) => held.name === name) : undefined;
		if (typeof name !== "string" || one === undefined) return no(`there is no @Shared var ${said(name)}${survey.shared.length === 0 ? "" : `; there is ${survey.shared.map((held) => held.name).join(", ")}`}`);
		const before = own(now, name), after = take(before, one.shape as Shape, path, edit, name);
		if (after !== before) now = { ...now, [name]: after };
	}
	return { values: now === values ? values : held(now), ids };

	function gone<T>(text: string, value: T): T { return sure ? no(text) : value; }
	function rowsOf(shape: Shape, where: string): { record: string } {
		const inner = within(bare(shape), "list") as Shape | undefined;
		return inner !== undefined && hasIds(inner, types) ? inner as { record: string } : no(`${where} is no list of rows with an id: set all of it`);
	}
	/** As it is kept: a UUID in capitals. */
	function known(id: unknown, { record }: { record: string }): unknown { return plain(id, types[record]!.fields!.id!.is as string) ?? id; }
	function behind(rows: unknown[], after: unknown, row: { record: string }, where: string): number {
		if (after === null) return 0;
		if (after === undefined) return rows.length;
		const at = rows.findIndex((one) => (one as Fields).id === known(after, row));
		return at < 0 ? gone(`${where} has no row ${said(after)}`, rows.length) : at + 1;
	}
	function take(value: unknown, shape: Shape, path: readonly Step[], edit: Edit, where: string): unknown {
		const [step, ...rest] = path;
		if (step !== undefined) return inside(value, bare(shape), step, rest, edit, where);
		switch (edit.op) {
			case "set": return fits(edit.value, shape, types, where);
			case "begin": return value === undefined ? fits(edit.value, shape, types, where) : value;
			case "add": {
				if (bare(shape) !== "whole" && bare(shape) !== "number") no(`${where} is no number`);
				return typeof value === "number" ? fits(value + edit.value, shape, types, where) : gone(`${where} is nothing yet: set it`, value);
			}
			case "drop": return no(`${where} is no entry of a dictionary: set it`);
			case "insert": {
				const row = rowsOf(shape, where), rows = Array.isArray(value) ? value : [], made = fits(edit.value, row, types, `${where}[${rows.length}]`) as Fields;
				ids.push(made.id);
				// Sent again, as the answer didn't arrive.
				if (rows.some((one) => (one as Fields).id === made.id)) return gone(`${where} has a row ${said(made.id)} already`, value);
				if (rows.length >= MOST.rows) no(`${where} holds ${MOST.rows} rows at most`);
				return rows.toSpliced(behind(rows, edit.after, row, where), 0, made);
			}
			case "remove": {
				const row = rowsOf(shape, where), rows = Array.isArray(value) ? value : [], id = known(edit.id, row);
				return rows.some((one) => (one as Fields).id === id) ? rows.filter((one) => (one as Fields).id !== id) : gone(`${where} has no row ${said(edit.id)}`, value);
			}
			case "move": {
				const row = rowsOf(shape, where), rows = Array.isArray(value) ? value : [], at = rows.findIndex((one) => (one as Fields).id === known(edit.id, row));
				if (at < 0) return gone(`${where} has no row ${said(edit.id)}`, value);
				const others = rows.toSpliced(at, 1);
				return others.toSpliced(behind(others, edit.after, row, where), 0, rows[at]);
			}
		}
	}
	function inside(value: unknown, shape: Shape, step: Step, rest: readonly Step[], edit: Edit, where: string): unknown {
		if (typeof step === "string") {
			const record = within(shape, "record") as string | undefined, map = within(shape, "map") as Shape | undefined, next = `${where}.${step}`;
			const inner = record !== undefined ? own(types[record]?.fields, step)?.is ?? no(`${where}: ${record} has no ${step}; there is ${Object.keys(types[record]?.fields ?? {}).join(", ")}`) : map !== undefined && step !== "__proto__" ? map : no(`${where} has nothing named ${said(step)}${within(shape, "list") === undefined ? "" : ': name a row by its id, {"id": …}'}`);
			if (!isFields(value)) return gone(`${where} is nothing yet: set all of it`, value);
			if (edit.op === "drop" && rest.length === 0) {
				if (map === undefined) no(`${next} is no entry of a dictionary: set it`);
				return own(value, step) === undefined ? value : Object.fromEntries(Object.entries(value).filter(([key]) => key !== step));
			}
			const before = own(value, step);
			if (rest.length > 0 && before === undefined) return gone(`${next} is nothing yet: set all of it`, value);
			const after = take(before, inner, rest, edit, next);
			return after === before ? value : { ...value, [step]: after };
		}
		const row = rowsOf(shape, where), rows = Array.isArray(value) ? value : [], id = known(step.id, row), at = rows.findIndex((one) => (one as Fields).id === id);
		if (at < 0) return gone(`${where} has no row ${said(step.id)}`, value);
		const after = take(rows[at], row, rest, edit, `${where}[${said(step.id)}]`);
		if (after === rows[at]) return value;
		if (rows.some((one, index) => index !== at && (one as Fields).id === (after as Fields).id)) no(`${where} has a row ${said((after as Fields).id)} already`);
		return rows.with(at, after);
	}
}

/** Where what was read is not what the code reads it as: that would show as nothing, or as 0. */
export function misfits(value: unknown, survey: Survey, name: string): string[] {
	const found: string[] = [], types = typesOf(survey), one = survey.sources.find((held) => held.name === name);
	const is = (value: unknown, shape: Shape, where: string): void => {
		if (found.length >= 5) return;
		const bad = (is: string) => void found.push(`${where} is ${value === undefined ? "not there" : said(value)}, and read as ${is}`);
		if (typeof shape === "string") {
			// As leniently as the phone reads it.
			const fine = plain(value, shape) !== undefined || (shape === "text" && typeof value === "number") || ((shape === "number" || shape === "whole") && (typeof value === "number" || (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))))) || (shape === "truth" && (value === 0 || value === 1)) || (shape === "date" && (typeof value === "number" || (typeof value === "string" && !Number.isNaN(Date.parse(value)))));
			return fine ? undefined : bad(KINDS[shape]);
		}
		if ("maybe" in shape) return value === null || value === undefined ? undefined : is(value, shape.maybe, where);
		if ("list" in shape || "group" in shape) return Array.isArray(value) ? value.forEach((one, at) => is(one, "list" in shape ? shape.list : shape.group, `${where}[${at}]`)) : bad("a list");
		if ("map" in shape) return isFields(value) ? Object.entries(value).forEach(([key, one]) => is(one, shape.map, `${where}.${key}`)) : bad("a dictionary");
		if ("choice" in shape) return chosen(value, shape.choice, types, (one) => one) === undefined ? bad(shape.choice) : undefined;
		if (!isFields(value)) return bad(shape.record);
		for (const [field, { is: inner, start, key, later }] of Object.entries(types[shape.record]?.fields ?? {})) {
			const there = own(value, field) ?? (key === undefined ? undefined : own(value, key));
			if (there === undefined && (start !== undefined || later === true)) continue;
			is(there, inner, `${where}.${key ?? field}`);
		}
	};
	if (one !== undefined) is(value, one.shape as Shape, name);
	return found;
}

// What a change makes of a mini app's data, and what is refused. Pure.
import { type Data, MOST, type Op, type Row, type Type, type Value } from "./live.ts";

/** In words its author can act on. */
export class Refusal extends Error {}
const no = (text: string): never => { throw new Refusal(text); };

/** The value as it is kept, or a refusal. Nothing is always allowed. */
export function fits(value: unknown, type: Type, where: string): string | number | boolean | null {
	if (value === null || value === undefined) return null;
	if (type === "number" && typeof value === "number" && Number.isFinite(value)) return value;
	if (type === "bool" && typeof value === "boolean") return value;
	if (type === "text" && typeof value === "string") return value.length <= MOST.text ? value : no(`${where} has ${value.length} letters, and ${MOST.text} at most fit`);
	if (type === "date" && typeof value === "string" && /^\d{4}-\d\d-\d\d(T\d\d:\d\d.*)?$/.test(value) && !Number.isNaN(Date.parse(value))) return value;
	return no(`${where} is a ${type}${type === "date" ? ' ("2026-01-31", or with "T09:00")' : ""}, and ${JSON.stringify(value)?.slice(0, 60)} is none`);
}
/** A new version may add to what is kept, and leaves all that is there: the new shape. */
export function joined(before: Data, next: Data): Data {
	const lists: Record<string, Record<string, Type>> = structuredClone(before.lists ?? {}), values = structuredClone(before.values ?? {}) as Record<string, { type: Type; start: unknown }>;
	const same = (where: string, was: Type | undefined, now: Type) => (was === undefined || was === now ? now : no(`${where} was a ${was} and can't become a ${now}: give the new one another name`));
	for (const [list, fields] of Object.entries(next.lists ?? {})) {
		const own = (lists[list] ??= {});
		for (const [field, type] of Object.entries(fields)) own[field] = field === "id" ? no(`${list}: every row has its "id" already`) : same(`${list}.${field}`, own[field], type);
	}
	for (const [name, { type, start }] of Object.entries(next.values ?? {})) values[name] = { type: same(name, values[name]?.type, type), start: fits(start, type, `the start of ${name}`) };
	return { lists, values };
}

/** Between two rows, for others to come there without moving these. */
const GAP = 65536;
export type Now = { rows: Row[]; values: Value[] };
/** All of `ops`, one after another, on a copy. */
export function applied(data: Data, now: Now, ops: readonly Op[]): Now {
	const lists = new Map<string, Row[]>(), values = new Map(now.values.map((one) => [one.name, one.value]));
	for (const row of now.rows) lists.set(row.list, [...(lists.get(row.list) ?? []), row]);
	for (const all of lists.values()) all.sort((a, b) => a.at - b.at);
	const checked = (list: string, given: Readonly<Record<string, unknown>>) => {
		const types = Object.hasOwn(data.lists ?? {}, list) ? data.lists![list]! : no(`there is no list "${list}"`);
		return Object.fromEntries(Object.entries(given).map(([field, value]) => [field, fits(value, Object.hasOwn(types, field) ? types[field]! : no(`${list} has no field "${field}"`), `${list}.${field}`)]));
	};
	for (const op of ops) {
		if (op.op === "value") {
			const own = Object.hasOwn(data.values ?? {}, op.name) ? data.values![op.name]! : no(`there is no value "${op.name}"`);
			values.set(op.name, fits(op.value, own.type, op.name));
			continue;
		}
		const all = lists.get(op.list) ?? [], place = all.findIndex(({ id }) => id === op.id), row = all[place];
		lists.set(op.list, all);
		switch (op.op) {
			case "add": {
				const fields = checked(op.list, op.fields);
				// Sent again, as the answer didn't arrive.
				if (row === undefined) all.push({ list: op.list, id: op.id, at: (all.at(-1)?.at ?? 0) + GAP, fields });
				else if (JSON.stringify(row.fields) !== JSON.stringify(fields)) no(`${op.list} has a row "${op.id}" already`);
				break;
			}
			case "set": {
				const fields = checked(op.list, op.fields);
				// Somebody else deleted it meanwhile, which stands.
				if (row !== undefined && Object.entries(fields).some(([field, value]) => (row.fields[field] ?? null) !== value)) all[place] = { ...row, fields: { ...row.fields, ...fields } };
				break;
			}
			case "delete": {
				checked(op.list, {});
				if (row !== undefined) all.splice(place, 1);
				break;
			}
			case "move": {
				checked(op.list, {});
				if (row === undefined || op.before === op.id) break;
				all.splice(place, 1);
				const before = op.before === null ? -1 : all.findIndex(({ id }) => id === op.before), to = before < 0 ? all.length : before;
				const above = all[to - 1]?.at ?? (all[to]?.at ?? 0) - 2 * GAP, below = all[to]?.at ?? above + 2 * GAP, at = Math.floor((above + below) / 2);
				all.splice(to, 0, { ...row, at });
				// No room left between two of them.
				if (!(at > above && at < below)) all.forEach((one, index) => { all[index] = { ...one, at: (index + 1) * GAP }; });
				break;
			}
		}
	}
	const rows = [...lists.values()].flat();
	if (rows.length > MOST.rows) no(`a mini app holds ${MOST.rows} rows at most, and this would make ${rows.length}`);
	if (Buffer.byteLength(JSON.stringify(rows)) > MOST.bytes) no(`a mini app holds ${MOST.bytes / 1024 / 1024} MB of data at most`);
	return { rows, values: [...values].map(([name, value]) => ({ name, value })) };
}
/** What each value is that nobody set yet. */
export const started = (data: Data, values: readonly Value[]): Record<string, unknown> => ({ ...Object.fromEntries(Object.entries(data.values ?? {}).map(([name, { start }]) => [name, start ?? null])), ...Object.fromEntries(values.map(({ name, value }) => [name, value])) });
/** As a mini app's own code gets it. */
export const given = (data: Data, { rows, values }: Now): { lists: Record<string, object[]>; values: Record<string, unknown> } => ({
	lists: Object.fromEntries(Object.keys(data.lists ?? {}).map((list) => [list, rows.filter((row) => row.list === list).sort((a, b) => a.at - b.at).map(({ id, fields }) => ({ ...fields, id }))])),
	values: started(data, values),
});
/** With how what it reads came in. */
export const reading = (reads: readonly { readonly name: string; readonly at: number; readonly fault: string }[]) => Object.fromEntries(reads.map(({ name, at, fault }) => [name, { at: at === 0 ? null : new Date(at).toISOString(), fault: fault === "" ? null : fault }]));

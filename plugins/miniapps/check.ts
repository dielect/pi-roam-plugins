// Tries a definition before anybody sees it: what it shows is held against the components there are, and everything that can
// be tapped is tapped once.
import { checkValue } from "@earendil-works/pi-roam/v1";
import { applied, given, joined, type Now, Refusal } from "./data.ts";
import { flaws } from "./design.ts";
import { COMPONENTS, Data, type Definition, MOST, Net, type Op } from "./live.ts";
import { filled, wrongs } from "./net.ts";
import { loadText, runtimeText } from "./runtime.ts";

/** Runs a script that knows nothing but itself, as `CodemodeSandbox` does. */
export type Run = (code: string) => Promise<{ readonly ok: true; readonly value?: unknown } | { readonly ok: false; readonly error: { readonly message: string } }>;
type Told = { title?: unknown; icon?: unknown; data: unknown; local: Record<string, unknown>; actions: string[]; sources?: Record<string, any>; commands?: unknown; receives: string[] };
type Tapped = { readonly name: string; readonly args: readonly unknown[]; readonly where: string };

export const RUNTIME = runtimeText(Object.keys(COMPONENTS));
/** What a control hands on, by its kind: one of what it may be. */
const chosen = (part: any): unknown[] => (part.component === "Toggle" ? [!part.value] : ["Slider", "Stepper", "Amount"].includes(part.component) ? [part.max ?? part.value] : ["Segments", "Menu"].includes(part.component) ? [part.options[0]] : part.component === "DatePicker" ? [part.value] : []);

/** What stands in them has a key each. */
const KEYED = new Set(["List", "Notes", "Checklist", "Shelf", "Journal", "Story", "Album", "Console", "Photos", "Timeline"]);

/** What is wrong with what a mini app shows, and all there is to tap. `pictures`: those it has, where that is to be held against it. */
export function seen(root: any, told: Pick<Told, "local" | "actions">, pictures?: ReadonlySet<string>): { problems: string[]; taps: Tapped[] } {
	const problems: string[] = [], taps: Tapped[] = [];
	let count = 0;
	const names = (action: unknown, where: string, args: readonly unknown[]) => {
		if (typeof action !== "string" || !told.actions.includes(action)) problems.push(`${where}: there is no action ${JSON.stringify(action)}; there are ${told.actions.join(", ") || "none"}`);
		else taps.push({ name: action, args, where });
	};
	const walk = (part: any, path: string, parent: string) => {
		if (++count > MOST.components || problems.length >= 8) return;
		const name = part?.component, where = `${path}${typeof name === "string" ? name : "?"}`;
		if (typeof name !== "string" || !Object.hasOwn(COMPONENTS, name)) return void problems.push(`${path}: ${JSON.stringify(part)?.slice(0, 80)} is no component; for words use Text`);
		const wrong = checkValue(COMPONENTS[name], part);
		if (wrong !== undefined) return void problems.push(`${where}${wrong}`);
		for (const [field, one] of [["picture", part.picture], ["cover", part.cover], ...(part.pictures ?? []).map((one: string, at: number) => [`pictures/${at}`, one])]) if (typeof one === "string" && pictures?.has(one) === false) problems.push(`${where}/${field}: the mini app has no picture "${one}"; it has ${[...pictures].join(", ") || "none"}: give it in \`pictures\``);
		for (const [one, holds] of [["Row", "List"], ["Note", "Notes"], ["Item", "Checklist"], ["Shelf", "Posters"], ["Poster", "Shelf"], ["Chapter", "Journal"], ["Scene", "Story"], ["Specimen", "Album"], ["Channel", "Console"], ["Photo", "Photos"], ["Moment", "Timeline"]] as const) if ((name === one) !== (parent === holds)) problems.push(`${where}: a ${holds} has ${one}s, and nothing else has them`);
		if ((parent === "Slip" && !["Amount", "Stepper", "Segments", "Menu", "Toggle"].includes(name)) || (name === "Amount" && parent !== "Slip")) problems.push(`${where}: a Slip has one to five of Amount, Stepper, Segments, Menu and Toggle, and nothing else has an Amount`);
		if (part.set !== undefined && !Object.hasOwn(told.local, part.set)) problems.push(`${where}/set: "${part.set}" is not in \`local\``);
		if (["Toggle", "Slider", "Stepper", "Segments", "Menu", "DatePicker", "Amount"].includes(name) && (part.tap === undefined) === (part.set === undefined)) problems.push(`${where}: give either \`tap\` or \`set\``);
		for (const field of ["tap", "remove", "submit", "reset"] as const) if (Array.isArray(part[field])) names(part[field][0], `${where}/${field}`, [...part[field].slice(1), ...(field === "tap" ? chosen(part) : [])]);
		const children: any[] = part.children ?? [];
		if (KEYED.has(name)) {
			const keys = children.map((row) => String(row?.key)), twice = keys.find((key, at) => keys.indexOf(key) !== at);
			if (twice !== undefined) problems.push(`${where}: two of them have the key "${twice}"`);
			if (part.move !== undefined && keys.length > 1) names(part.move, `${where}/move`, [children[1].key, children[0].key]);
			else if (part.move !== undefined && !told.actions.includes(part.move)) names(part.move, `${where}/move`, []);
			// Those that are given a key are tried where there is one.
			const first = children[0]?.key, tried: [string, unknown[] | undefined][] = [["like", [first]], ...(name === "Checklist" ? [["check", [[first], !(part.done ?? []).includes(first)]], ["remove", [first]]] as [string, unknown[]][] : [])];
			for (const [field, args] of tried) if (part[field] !== undefined && (keys.length > 0 || !told.actions.includes(part[field]))) names(part[field], `${where}/${field}`, args!);
			if (name === "Checklist" && part.add !== undefined) names(part.add, `${where}/add`, ["例"]);
		}
		// Whose actions take the key of one of theirs.
		const one = name === "Posters" ? children.flatMap((shelf) => shelf?.children ?? [])[0]?.key : children[0]?.key;
		for (const field of ["wish", "collect"] as const) if (part[field] !== undefined && (one !== undefined || !told.actions.includes(part[field]))) names(part[field], `${where}/${field}`, [one]);
		if (name === "Console") {
			names(part.turn, `${where}/turn`, [part.value]);
			if (part.power !== undefined) names(part.power, `${where}/power`, [part.on !== true]);
			if (part.choose !== undefined && (part.presets ?? []).length > 0) names(part.choose, `${where}/choose`, [part.presets[0]]);
			for (const [field, given] of [["level", 50], ["mute", false]] as const) if (part[field] !== undefined && (one !== undefined || !told.actions.includes(part[field]))) names(part[field], `${where}/${field}`, [one, given]);
			const sounds = children.filter((child) => child?.sound !== undefined).length;
			if (sounds > 0 && part.power !== undefined) problems.push(`${where}/power: with \`sound\` its switch is the phone's own; leave \`power\` and \`on\` out`);
			if (sounds > 0 && sounds < children.length) problems.push(`${where}: either every Channel has a \`sound\` or none`);
		}
		for (const [of, field] of [["Countdown", "to"], ["Moment", "at"]] as const) if (name === of && typeof part[field] === "string" && (Number.isNaN(Date.parse(part[field])) || !/(Z|[+-]\d\d:\d\d)$/.test(part[field]))) problems.push(`${where}/${field}: a time with where it is from, "2026-01-31T08:45+09:00"`);
		if (name === "Track") {
			const [starts, ends] = [part.starts, part.ends].map((one) => (typeof one === "string" ? Date.parse(one) : NaN)) as [number, number];
			for (const field of ["starts", "ends", "seen"]) if (typeof part[field] === "string" && (Number.isNaN(Date.parse(part[field])) || !/(Z|[+-]\d\d:\d\d)$/.test(part[field]))) problems.push(`${where}/${field}: a time with where it is from, "2026-01-31T08:45+09:00"`);
			if (ends <= starts) problems.push(`${where}/ends: it is not after \`starts\``);
			if (part.done == null && (Number.isNaN(starts) || Number.isNaN(ends))) problems.push(`${where}: give \`starts\` and \`ends\`, or how far it is as \`done\``);
			if (part.replay === true && (Number.isNaN(starts) || Number.isNaN(ends))) problems.push(`${where}/replay: it takes \`starts\` and \`ends\``);
		}
		if (part.done !== undefined && name === "Breath") names(part.done, `${where}/done`, [part.minutes[0]]);
		children.forEach((child, at) => walk(child, `${where}/${at}/`, name));
	};
	if (root?.component !== "App") problems.push("view gives one App, with everything else in it");
	else walk(root, "", "");
	if (count > MOST.components) problems.push(`the mini app shows more than ${MOST.components} components: show less at once`);
	return { problems, taps };
}

/** A row that could be there, for a mini app that begins empty. */
const likely = { text: "例", number: 1, bool: false, date: "2026-01-31" } as const;

/** What a mini app already has, or is given with its first version. */
export type Beside = { readonly pictures?: ReadonlySet<string>; readonly ops?: readonly Op[] };
/**
 * The definition as it is kept, or a refusal that says what to do better. `before`: what the mini app kept so far; `now`: its
 * data. It is shown as it would be now, empty, and with a row in every list, and each different thing in it is tapped.
 */
export async function checked(source: string, before: Data, was: Now, run: Run, at: string, { pictures = new Set(), ops = [] }: Beside = {}): Promise<{ definition: Definition; data: Data }> {
	const load = (() => { try { return loadText(source); } catch (error) { throw new Refusal((error as Error).message); } })();
	const ask = async (what: string) => {
		const answer = await run(`${RUNTIME}\nconst __told = ${load};\nreturn JSON.stringify(${what}) ?? "null"`);
		if (!answer.ok) throw new Refusal(answer.error.message);
		return JSON.parse(String(answer.value));
	};
	const told: Told = await ask("{ ...__told, title: __told.title, view: typeof __app.view }");
	if (typeof told.title !== "string" || told.title.length < 1 || told.title.length > 60) throw new Refusal("title: a name of 1 to 60 letters");
	const wrong = checkValue(Data, told.data);
	if (wrong !== undefined) throw new Refusal(`data${wrong}: lists: { name: { field: "text" | "number" | "bool" | "date" } }, values: { name: { type, start } }`);
	const { sources = {}, commands } = told, bare = Object.fromEntries(Object.entries(sources).map(([name, source]) => { const { example: _, ...rest } = source ?? {}; return [name, rest]; })), net = told.sources === undefined && commands === undefined ? undefined : ({ ...(told.sources === undefined ? {} : { sources: bare }), ...(commands === undefined ? {} : { commands }) } as Net);
	const amiss = net === undefined ? undefined : checkValue(Net, net);
	if (amiss !== undefined) throw new Refusal(`network${amiss}: read tools.shanhai__miniapps__miniapp__guide({ about: "network" })`);
	const wrongly = wrongs(net ?? {}, told.receives);
	if (wrongly.length > 0) throw new Refusal(wrongly.join("; "));
	for (const [name, source] of Object.entries(sources)) if (source.example === undefined) throw new Refusal(`sources/${name}/example: a short answer as it really comes, with every field \`receive\` looks at; what it makes of that is tried`);
	const data = joined(before, told.data as Data), now = ops.length === 0 ? was : applied(data, was, ops), rows = Object.entries(data.lists ?? {}).map(([list, fields]) => ({ list, id: "example", at: 1, fields: Object.fromEntries(Object.entries(fields).map(([field, type]) => [field, likely[type]])) }));
	const states = [given(data, now), given(data, { rows: [], values: [] }), given(data, { rows: [...rows, ...rows.map((row) => ({ ...row, id: "another", at: 2 }))], values: [] })].map((one) => ({ ...one, local: {}, now: at, sources: Object.fromEntries(Object.keys(sources).map((name) => [name, { at: null, fault: null }])) }));
	const nows = [now, { rows: [], values: [] }, { rows: [...rows, ...rows.map((row) => ({ ...row, id: "another", at: 2 }))], values: [] }];
	const views = await ask(`${JSON.stringify(states)}.map((state) => { try { return { view: __app.view(state), tile: __app.tile(state) }; } catch (error) { return { error: String(error?.message ?? error) }; } })`);
	const all: { tapped: Tapped; state: number }[] = [];
	const when = ["with its data now", "with no data", "with two rows in every list"];
	for (const [state, { view, tile, error }] of views.entries()) {
		if (error !== undefined) throw new Refusal(`view, ${when[state]}: ${error}`);
		const { problems, taps } = seen(view, told, state === 0 ? pictures : undefined);
		if (problems.length > 0) throw new Refusal(`view, ${when[state]}: ${problems.join("; ")}`);
		const looks = flaws(view, told.title, state === 1);
		if (looks.length > 0) throw new Refusal(`how it looks, ${when[state]}: ${looks.join("; ")}`);
		if (tile !== null && (typeof tile?.value !== "string" || (tile.note !== undefined && typeof tile.note !== "string"))) throw new Refusal('tile gives { value: "words", note?: "words" }');
		// The hundredth row does what the first does.
		for (const tapped of taps) if (!all.some((one) => one.state === state && one.tapped.where.replace(/\/\d+\//g, "/") === tapped.where.replace(/\/\d+\//g, "/") && one.tapped.name === tapped.name)) all.push({ tapped, state });
	}
	const done = await ask(`${JSON.stringify(all.map(({ tapped, state }) => [state, tapped.name, tapped.args]))}.map(([state, name, args]) => { try { return __app.act(name, args, ${JSON.stringify(states)}[state], "try"); } catch (error) { return { error: String(error?.message ?? error) }; } })`);
	for (const [index, { ops, error, calls = [] }] of done.entries()) {
		const { tapped, state } = all[index]!, where = `${tapped.where}, ${when[state]}, action ${tapped.name}`;
		if (error !== undefined) throw new Refusal(`${where}: ${error}`);
		try {
			applied(data, nows[state]!, ops);
			for (const { name, params } of calls) {
				if (!Object.hasOwn(net?.commands ?? {}, name)) throw new Refusal(`there is no command "${name}"; there are ${Object.keys(net?.commands ?? {}).join(", ") || "none"}`);
				// With rows made up here a param may well be nothing a real one is.
				if (state === 0) filled(name, net!.commands![name]!, params);
			}
		} catch (error) {
			throw new Refusal(`${where}: ${(error as Error).message}`);
		}
	}
	const read = await ask(`${JSON.stringify(Object.entries(sources).flatMap(([name, { example }]) => [0, 1].map((state) => [state, name, example])))}.map(([state, name, example]) => { try { const once = __app.receive(name, [example, "${at}"], ${JSON.stringify(states)}[state], "try"), next = { ...${JSON.stringify(states)}[state], lists: once.lists, values: once.values, sources: { [name]: { at: "${at}", fault: null } } }; return { state, name, ops: once.ops, view: __app.view(next) }; } catch (error) { return { state, name, error: String(error?.message ?? error) }; } })`);
	for (const { state, name, ops, view, error } of read) {
		const where = `receive ${name}, with its example, ${when[state]}`;
		if (error !== undefined) throw new Refusal(`${where}: ${error}`);
		try { applied(data, nows[state]!, ops); } catch (error) { throw new Refusal(`${where}: ${(error as Error).message}`); }
		if (state === 1 && ops.length === 0) throw new Refusal(`${where}: nothing of it is kept. Is \`example\` what really comes, and is it read the right way?`);
		const { problems } = seen(view, told);
		if (problems.length > 0) throw new Refusal(`view, after ${where}: ${problems.join("; ")}`);
		const looks = flaws(view, told.title as string, false);
		if (looks.length > 0) throw new Refusal(`how it looks, after ${where}: ${looks.join("; ")}`);
	}
	return { definition: { source, title: told.title, icon: typeof told.icon === "string" ? told.icon : "", data: told.data as Data, ...(net === undefined ? {} : { net }) }, data };
}

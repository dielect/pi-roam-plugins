// What runs a mini app's definition: the same text in the server's sandbox, which checks it, and in the app, which shows it. It
// is given data and gives back what to show and what to change, and there is nothing else it could reach.

/** Kept free of everything outside itself: it goes to its sandboxes as text. */
function runtime(names: readonly string[]) {
	const scope = globalThis as any;
	const copy = (value: any) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
	const freeze = (value: any): any => {
		if (typeof value === "object" && value !== null && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(freeze); }
		return value;
	};
	/** Every component is a function of its fields; a list alone is its `children`. What is false or nothing is left out. */
	for (const name of names) {
		scope[name] = (fields: any = {}) => {
			const { children, ...rest } = Array.isArray(fields) ? { children: fields } : fields;
			return { component: name, ...rest, ...(children === undefined ? {} : { children: [children].flat(Infinity).filter((one: any) => one !== null && one !== undefined && one !== false && one !== "") }) };
		};
	}
	let made: any, doing: any;
	const only = (what: string) => { if (doing === undefined) throw new Error(`${what} works only in an action, which a person's tap starts`); return doing; };
	scope.ask = (text: string, data: any = null) => void only("ask").asks.push({ text: String(text), data: copy(data) });

	/** A list to change: rows by id, and what was done to them noted. */
	const rowsOf = (name: string, rows: any[], ops: any[]) => {
		const all = rows.map((row) => ({ ...row })), at = (id: any) => all.findIndex((row) => row.id === id);
		return {
			get: (id: any) => {
				const row = all[at(id)];
				if (row === undefined) return undefined;
				return new Proxy(row, { set: (to, key, value) => {
					if (key === "id") throw new Error("a row keeps its id");
					to[key] = value;
					ops.push({ op: "set", list: name, id, fields: { [key]: copy(value) } });
					return true;
				} });
			},
			add: (fields: any) => {
				// Told apart also from what is added elsewhere in the same moment.
				const id = fields.id ?? `r${doing.seed}${ops.length.toString(36)}`, row = { ...copy(fields), id };
				if (at(id) >= 0) throw new Error(`${name} has a row "${id}" already`);
				all.push(row);
				const { id: _, ...rest } = row;
				ops.push({ op: "add", list: name, id, fields: rest });
				return id;
			},
			delete: (id: any) => {
				const place = at(id);
				if (place >= 0) { all.splice(place, 1); ops.push({ op: "delete", list: name, id }); }
			},
			/** `before`: the id it comes to stand above; none: the end. */
			move: (id: any, before?: any) => {
				const place = at(id);
				if (place < 0) return;
				const [row] = all.splice(place, 1), to = before === undefined ? -1 : at(before);
				all.splice(to < 0 ? all.length : to, 0, row);
				ops.push({ op: "move", list: name, id, before: to < 0 ? null : before });
			},
			all: () => freeze(copy(all)),
			now: all,
		};
	};
	const state = (given: any) => ({ lists: { ...given.lists }, values: { ...given.values }, local: { ...copy(made.local ?? {}), ...given.local }, now: given.now });

	scope.__app = {
		load: (definition: any) => { made = definition; return { title: made.title, icon: made.icon ?? null, data: made.data ?? {}, local: made.local ?? {}, actions: Object.keys(made.actions ?? {}), tile: typeof made.tile === "function" }; },
		view: (given: any) => made.view(freeze(copy(state(given)))),
		tile: (given: any) => (made.tile === undefined ? null : made.tile(freeze(copy(state(given))))),
		/** `seed`: another each time. Gives what changes in the data, what is only this phone's, and what an agent is asked. */
		act: (name: string, args: any[], given: any, seed: string) => {
			const action = Object.hasOwn(made.actions ?? {}, name) ? made.actions[name] : undefined;
			if (action === undefined) throw new Error(`there is no action "${name}"`);
			const now = state(given), ops: any[] = [];
			doing = { asks: [], seed };
			try {
				const lists = Object.fromEntries(Object.keys(made.data?.lists ?? {}).map((list) => [list, rowsOf(list, now.lists[list] ?? [], ops)])), values = copy(now.values);
				action({
					lists: Object.fromEntries(Object.entries(lists).map(([list, { now: _, ...hands }]) => [list, hands])),
					values: new Proxy(values, { set: (to, key, value) => { to[key] = value; ops.push({ op: "value", name: key, value: copy(value) }); return true; } }),
					local: now.local,
					now: now.now,
				}, ...args);
				// How all of it is then, to show at once.
				return copy({ ops, local: now.local, asks: doing.asks, lists: Object.fromEntries(Object.entries(lists).map(([list, { now }]) => [list, now])), values });
			} finally {
				doing = undefined;
			}
		},
	};
}

/** The runtime as text, for a sandbox to run once before anything of a mini app. */
export const runtimeText = (names: readonly string[]) => `(${runtime.toString()})(${JSON.stringify(names)});`;
/** A definition as text that hands itself to the runtime. */
export const loadText = (source: string) => {
	const from = source.search(/\bexport\s+default\b/);
	if (from < 0) throw new Error("a mini app's source is `export default { … }`");
	return `(() => { ${source.slice(0, from)}\nreturn __app.load(${source.slice(from).replace(/^export\s+default\s*/, "").replace(/;\s*$/, "")}\n); })()`;
};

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
	const only = (what: string) => { if (doing?.asks === undefined) throw new Error(`${what} works only in an action, which a person's tap starts`); return doing; };
	scope.ask = (text: string, data: any = null) => void only("ask").asks.push({ text: String(text), data: copy(data) });
	/** Sends one of its `commands`, as its person's tap. It goes once the action is over, before what the action changes counts. */
	scope.call = (name: string, params: any = {}) => void only("call").calls.push({ name: String(name), params: copy(params) });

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
			/** As what was just read has it: by id, those that are in both keep whatever isn't said here. */
			replace: (rows: any[]) => {
				const next = rows.map((row) => ({ ...copy(row), id: String(row.id) })), ids = new Set(next.map(({ id }) => id));
				for (const { id } of [...all]) if (!ids.has(id)) { all.splice(at(id), 1); ops.push({ op: "delete", list: name, id }); }
				for (const { id, ...fields } of next) {
					const row = all[at(id)];
					if (row === undefined) { all.push({ ...fields, id }); ops.push({ op: "add", list: name, id, fields }); continue; }
					const other = Object.fromEntries(Object.entries(fields).filter(([key, value]) => (row[key] ?? null) !== (value ?? null)));
					if (Object.keys(other).length > 0) { Object.assign(row, other); ops.push({ op: "set", list: name, id, fields: other }); }
				}
			},
			all: () => freeze(copy(all)),
			now: all,
		};
	};
	const state = (given: any) => ({ lists: { ...given.lists }, values: { ...given.values }, local: { ...copy(made.local ?? {}), ...given.local }, now: given.now, sources: { ...given.sources } });
	/** Its data to change, for `work`, and all that came of it. */
	const changing = (given: any, work: (hands: any) => void) => {
		const now = state(given), ops: any[] = [], lists = Object.fromEntries(Object.keys(made.data?.lists ?? {}).map((list) => [list, rowsOf(list, now.lists[list] ?? [], ops)])), values = copy(now.values);
		work({
			lists: Object.fromEntries(Object.entries(lists).map(([list, { now: _, ...hands }]) => [list, hands])),
			values: new Proxy(values, { set: (to, key, value) => { if ((to[key] ?? null) !== (value ?? null)) ops.push({ op: "value", name: key, value: copy(value ?? null) }); to[key] = value; return true; } }),
			local: now.local, now: now.now, sources: now.sources,
		});
		return { ops, local: now.local, lists: Object.fromEntries(Object.entries(lists).map(([list, { now }]) => [list, now])), values, sources: now.sources };
	};

	scope.__app = {
		load: (definition: any) => { made = definition; return { title: made.title, icon: made.icon ?? null, data: made.data ?? {}, local: made.local ?? {}, actions: Object.keys(made.actions ?? {}), tile: typeof made.tile === "function", sources: made.sources, commands: made.commands, receives: Object.keys(made.receive ?? {}) }; },
		view: (given: any) => made.view(freeze(copy(state(given)))),
		tile: (given: any) => (made.tile === undefined ? null : made.tile(freeze(copy(state(given))))),
		/** `seed`: another each time. Gives what changes in the data, what is only this phone's, and what an agent is asked. */
		act: (name: string, args: any[], given: any, seed: string) => {
			const action = Object.hasOwn(made.actions ?? {}, name) ? made.actions[name] : undefined;
			if (action === undefined) throw new Error(`there is no action "${name}"`);
			doing = { asks: [], calls: [], seed };
			try {
				const done = changing(given, (hands) => void action(hands, ...args));
				// How all of it is then, to show at once.
				return copy({ ...done, asks: doing.asks, calls: doing.calls });
			} finally {
				doing = undefined;
			}
		},
		/** What an answer of one of its `sources` means for the data. `at`: when it came. */
		receive: (name: string, args: any[], given: any, seed: string) => {
			const receive = Object.hasOwn(made.receive ?? {}, name) ? made.receive[name] : undefined;
			if (receive === undefined) throw new Error(`there is no receive for "${name}"`);
			doing = { seed };
			try { return copy(changing(given, (hands) => void receive(hands, ...args))); } finally { doing = undefined; }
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

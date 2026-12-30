// Every mini app's versions, data and pictures, a row each. A call is one transaction: all of it, or nothing.
import { and, arr, bool, type Caller, Caller as CallerOf, EpochMs, epochNow, eq, evolveTable, type FacetHost, int, invalid, json, map, method, obj, type PiRoamPrincipal, queries, query, str, type Tx, unknown } from "@earendil-works/pi-roam/v1";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { applied, joined, type Now, Refusal } from "./data.ts";
import { About, AppId, Asked, Call, type Command, Data, Definition, MOST, Net, Op, Picture, PictureAbout, Row, type Source, Value } from "./live.ts";
import { type Allowed, asked, filled, Lost, near, originOf, send, slot } from "./net.ts";
import { miniapps } from "./plugin.ts";

const Of = obj({ app: AppId }), By = { app: AppId, author: CallerOf };
const Version = obj({ version: int(), title: str(), at: EpochMs });
export const LiveApps = miniapps.local("live", {
	version: 2,
	params: {},
	members: {
		about: queries(About, { of: Of }),
		rows: queries(Row, { of: Of }),
		values: queries(Value, { of: Of }),
		pictures: queries(PictureAbout, { of: Of }),
		writeVersion: method(obj({ ...By, definition: Definition }), obj({ version: int() })),
		restore: method(obj({ ...By, version: int() }), obj({ version: int() })),
		apply: method(obj({ app: AppId, ops: arr(Op) }), obj({ rev: int() })),
		versions: method(Of, arr(Version)),
		putPicture: method(obj({ app: AppId, picture: Picture })),
		removePicture: method(obj({ app: AppId, id: str() })),
		readPicture: method(obj({ app: AppId, id: str(), stamp: int() }), obj({ type: str(), data: str() })),
		links: queries(obj({ asks: arr(Asked) }), { of: Of }),
		reads: queries(obj({ name: str(), at: int(), fault: str(), waits: int() }), { of: Of }),
		/** All that read something, for whoever knows when it is time. */
		plans: method(undefined, arr(obj({ app: AppId, sources: unknown() }))),
		/** Reads one source now, if a person allowed it, and keeps what came. */
		read: method(obj({ app: AppId, name: str(), every: bool() })),
		send: method(obj({ app: AppId, calls: arr(Call), ops: arr(Op) }), obj({ rev: int(), then: arr(str()) })),
		answers: method(obj({ app: AppId, name: str() }), arr(obj({ at: int(), text: str() }))),
		took: method(obj({ app: AppId, name: str(), at: int(), ops: arr(Op) }), obj({ rev: int() })),
		allow: method(obj({ app: AppId, origin: str(), print: str(), near: bool(), secrets: map(str()), careful: arr(str()) })),
		disallow: method(obj({ app: AppId, origin: str() })),
		/** Safe to do again. */
		drop: method(Of),
	},
});

/** `data`: the shape of all versions together, as nothing that was kept is thrown away. */
const Apps = miniapps.table("apps", {
	version: 1,
	columns: { app: AppId, version: int(), rev: int(), title: str(), icon: str(), source: str(), data: json(Data, { version: 1 }) },
	key: ["app"],
});
// A table that was published is never changed where it stands: the server refuses to start on what it kept with the old one. What a
// column holds is part of that, so a schema that grows gets another version here. The tests open what 0.6.0 kept.
const VersionsV1 = miniapps.table("versions", {
	version: 1,
	columns: { app: AppId, version: int(), at: EpochMs, author: json(CallerOf, { version: 1 }), definition: json(obj({ source: str({ min: 1, max: 256 * 1024 }), title: str({ min: 1, max: 60 }), icon: str({ max: 60 }), data: Data }), { version: 1 }) },
	key: ["app", "version"],
});
/** The second one came with the network, which none had before. */
const Versions = evolveTable(VersionsV1, (t) => t.json("definition", json(Definition, { version: 2, migrate: (old) => old as Definition })));
const Rows = miniapps.table("rows", { version: 1, columns: { app: AppId, list: str(), id: str(), at: int(), fields: json(unknown(), { version: 1 }) }, key: ["app", "list", "id"] });
const Values = miniapps.table("values", { version: 1, columns: { app: AppId, name: str(), value: json(unknown(), { version: 1 }) }, key: ["app", "name"] });
const Pictures = miniapps.table("pictures", { version: 1, columns: { app: AppId, id: str(), stamp: int(), type: str(), width: int(), height: int(), data: str() }, key: ["app", "id"] });

/** What each asks of the network, and what of it a person allowed, by address. `tokens`: where the vault has each secret. */
const Nets = miniapps.table("nets", { version: 1, columns: { app: AppId, net: json(Net, { version: 1 }), nears: json(map(bool()), { version: 1 }), allowed: json(map(obj({ print: str(), near: bool(), careful: arr(str()) })), { version: 1 }), tokens: json(map(str()), { version: 1 }) }, key: ["app"] });
const Reads = miniapps.table("reads", { version: 1, columns: { app: AppId, name: str(), at: int(), fault: str(), waits: int() }, key: ["app", "name"] });
/** What came in until a phone made something of it. */
const Answers = miniapps.table("answers", { version: 1, columns: { app: AppId, name: str(), at: int(), text: str() }, key: ["app", "name", "at"] });
/** Larger ones are only kept while somebody looks, the last one alone. */
const HISTORY = 64 * 1024;

export function serveLiveApps(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(LiveApps, (_params, self) => {
		const all = self.table(Apps), versions = self.table(Versions), rows = self.table(Rows), values = self.table(Values), pictures = self.table(Pictures), nets = self.table(Nets), reads = self.table(Reads), answers = self.table(Answers), secrets = self.get(Secrets, {});
		const rowsOf = (app: AppId) => query(Rows).where((row) => eq(row.app, app)).orderBy((row) => row.at, "asc"), valuesOf = (app: AppId) => query(Values).where((row) => eq(row.app, app)), picturesOf = (app: AppId) => query(Pictures).where((row) => eq(row.app, app)), versionsOf = (app: AppId) => query(Versions).where((row) => eq(row.app, app)).orderBy((row) => row.version, "desc"), netOf = (app: AppId) => query(Nets).where((row) => eq(row.app, app)), readsOf = (app: AppId) => query(Reads).where((row) => eq(row.app, app)), answersOf = (app: AppId) => query(Answers).where((row) => eq(row.app, app)).orderBy((row) => row.at, "asc");
		const said = <T>(work: () => T): T => { try { return work(); } catch (error) { throw error instanceof Refusal ? invalid("args", error.message) : error; } };
		/** What came last of each, so that the same again is nothing new. In memory: after a start it is taken once more. */
		const lasts = new Map<string, string>();
		const writes = async (app: AppId, author: Caller, of: (tx: Tx) => Promise<Definition>, ctx: any) => {
			// Asked before, as nothing else waits in a transaction.
			const next = await self.tx(of, ctx) as Definition, { sources = {}, commands = {} } = next.net ?? {}, nears: Record<string, boolean> = {};
			for (const origin of new Set([...Object.values(sources), ...Object.values(commands)].map(({ url }) => originOf(url)))) nears[origin] = await near(origin);
			const done = await self.tx(async (tx: Tx) => { const written = await version(tx, app, author, next); await joins(tx, app, next.net, nears); return written; }, ctx);
			// What it makes of an answer may be another thing now.
			for (const name of Object.keys(sources)) lasts.delete(`${app} ${name}`);
			return done;
		};
		const joins = async (tx: Tx, app: AppId, net: Net | undefined, nears: Record<string, boolean>) => {
			const before = await tx.get(nets, { app }), sources = net?.sources ?? {};
			if (net === undefined && before === undefined) return;
			tx.put(nets, { app, net: net ?? {}, nears, allowed: before?.allowed ?? {}, tokens: before?.tokens ?? {} });
			for await (const { name } of tx.rows(reads, readsOf(app))) if (!Object.hasOwn(sources, name)) { tx.delete(reads, { app, name }); tx.deleteWhere(answers, (row) => and(eq(row.app, app), eq(row.name, name))); }
			for (const name of Object.keys(sources)) if ((await tx.get(reads, { app, name })) === undefined) tx.put(reads, { app, name, at: 0, fault: "", waits: 0 });
		};
		const version = async (tx: Tx, app: AppId, author: Caller, definition: Definition) => {
			const before = await tx.get(all, { app }), { source, title, icon } = definition, version = (before?.version ?? 0) + 1;
			const data = said(() => joined((before?.data ?? {}) as Data, definition.data));
			tx.put(all, { app, version, rev: (before?.rev ?? 0) + 1, title, icon, source, data });
			tx.put(versions, { app, version, at: epochNow(), author, definition });
			if (version > MOST.versions) tx.delete(versions, { app, version: version - MOST.versions });
			return { version };
		};
		/** Whoever looked at the mini app has not seen it with this picture. */
		const moved = async (tx: Tx, app: AppId) => { const about = await tx.get(all, { app }); if (about !== undefined) tx.update(all, { app }, { rev: about.rev + 1 }); };
		const applies = async (tx: Tx, app: AppId, ops: readonly Op[]) => {
			const about = await tx.get(all, { app });
			if (about === undefined) throw invalid("args", "the mini app is not written yet");
			const now: Now = { rows: [], values: [] };
			for await (const { list, id, at, fields } of tx.rows(rows, rowsOf(app))) now.rows.push({ list, id, at, fields } as Row);
			for await (const { name, value } of tx.rows(values, valuesOf(app))) now.values.push({ name, value });
			const next = said(() => applied(about.data as Data, now, ops));
			const key = ({ list, id }: Row) => `${list}\n${id}`, was = new Map(now.rows.map((row) => [key(row), row])), had = new Map(now.values.map((one) => [one.name, one.value]));
			let changed = 0;
			for (const row of next.rows) {
		const old = was.get(key(row));
		was.delete(key(row));
		// What was not touched is the very same.
		if (old === row) continue;
		changed += 1;
		tx.put(rows, { app, ...row });
			}
			for (const { list, id } of was.values()) { changed += 1; tx.delete(rows, { app, list, id }); }
			for (const { name, value } of next.values) if (!had.has(name) || had.get(name) !== value) { changed += 1; tx.put(values, { app, name, value }); }
			if (changed > 0) tx.update(all, { app }, { rev: about.rev + 1 });
			return { rev: about.rev + (changed > 0 ? 1 : 0) };
		};
		const plan = (app: AppId, ctx: any) => self.tx((tx: Tx) => tx.get(nets, { app }), ctx) as Promise<{ net: Net; nears: Record<string, boolean>; allowed: Record<string, Allowed>; tokens: Record<string, string> } | undefined>;
		/** With its secret, where a person allowed just this. */
		const goes = async (app: AppId, one: Source | Command, of: { method: string; url: string; body?: string; type?: string }, ctx: any): Promise<string> => {
			const now = await plan(app, ctx), origin = originOf(one.url);
			if (now === undefined || asked(now.net, now.nears, now.allowed, now.tokens).find((one) => one.origin === origin)?.allowed !== true) throw new Refusal(`还没有同意连接 ${new URL(origin).host}`);
			const secret = one.secret, name = typeof secret === "string" ? secret : secret?.name, all = { ...of, near: now.nears[origin] ?? false, headers: one.headers ?? {} };
			if (name === undefined) return send(all);
			return withSecret(secrets, { thing: app as never, token: now.tokens[slot(origin, name)]! }, (value) => send({ ...all, secret, value: Buffer.from(value).toString() }), ctx);
		};
		return {
			about: self.queries(all, { map: ({ version, rev, title, icon, source, data }) => ({ version, rev, title, icon, source, data }) as About, reads: ["version", "rev", "title", "icon", "source", "data"] }, { of: ({ app }: { app: AppId }) => query(Apps).where((row) => eq(row.app, app)) }),
			rows: self.queries(rows, { map: ({ list, id, at, fields }) => ({ list, id, at, fields }) as Row, reads: ["list", "id", "at", "fields"] }, { of: ({ app }: { app: AppId }) => rowsOf(app) }),
			values: self.queries(values, { map: ({ name, value }) => ({ name, value }), reads: ["name", "value"] }, { of: ({ app }: { app: AppId }) => valuesOf(app) }),
			pictures: self.queries(pictures, { map: ({ id, stamp, width, height }) => ({ id, stamp, width, height }), reads: ["id", "stamp", "width", "height"] }, { of: ({ app }: { app: AppId }) => picturesOf(app) }),
			links: self.queries(nets, { map: ({ net, nears, allowed, tokens }) => ({ asks: asked(net as Net, nears as never, allowed as never, tokens as never) }) as never, reads: ["net", "nears", "allowed", "tokens"] }, { of: ({ app }: { app: AppId }) => netOf(app) }),
			reads: self.queries(reads, { map: ({ name, at, fault, waits }) => ({ name, at, fault, waits }), reads: ["name", "at", "fault", "waits"] }, { of: ({ app }: { app: AppId }) => readsOf(app) }),
			plans: (ctx) => self.tx(async (tx: Tx) => {
				const found: { app: AppId; sources: unknown }[] = [];
				for await (const { app, net } of tx.rows(nets, query(Nets))) if (Object.keys((net as Net).sources ?? {}).length > 0) found.push({ app, sources: (net as Net).sources });
				return found;
			}, ctx),
			read: async ({ app, name, every }, ctx) => {
				const source = (await plan(app, ctx))?.net.sources?.[name];
				if (source === undefined) return null;
				let text = "", fault = "";
				try { text = await goes(app, source, { method: "GET", url: source.url }, ctx); } catch (error) { fault = error instanceof Refusal || error instanceof Lost ? error.message : "没有读到"; }
				const key = `${app} ${name}`, same = lasts.get(key) === text, at = epochNow();
				await self.tx(async (tx: Tx) => {
					const row = await tx.get(reads, { app, name });
					// Another version doesn't read it any more.
					if (row === undefined) return;
					if (fault !== "") return void tx.update(reads, { app, name }, { fault });
					const adds = every ? text.length <= HISTORY : !same;
					let waits = row.waits;
					if (adds) {
						const old: number[] = [];
						for await (const one of tx.rows(answers, answersOf(app))) if (one.name === name) old.push(one.at);
						const keeps = every ? MOST.answers - 1 : 0;
						for (const at of old.slice(0, Math.max(0, old.length - keeps))) tx.delete(answers, { app, name, at });
						waits = Math.min(old.length, keeps) + 1;
						tx.put(answers, { app, name, at: Math.max(at, (old.at(-1) ?? 0) + 1), text });
					}
					tx.update(reads, { app, name }, { at, fault: "", waits });
				}, ctx);
				if (fault === "") lasts.set(key, text);
				return null;
			},
			send: async ({ app, calls, ops }, ctx) => {
				const commands = (await plan(app, ctx))?.net.commands ?? {}, then = new Set<string>();
				try {
					for (const { name, params } of calls) {
						const command = Object.hasOwn(commands, name) ? commands[name]! : (() => { throw new Refusal(`there is no command "${name}"`); })(), { url, body, type } = filled(name, command, params);
						if (command.then !== undefined) then.add(command.then);
						await goes(app, command, { method: command.method, url, ...(body === undefined ? {} : { body, type: type! }) }, ctx);
					}
				} catch (error) {
					throw error instanceof Refusal || error instanceof Lost ? invalid("args", error.message) : error;
				}
				return { ...(await self.tx((tx: Tx) => applies(tx, app, ops), ctx) as { rev: number }), then: [...then] };
			},
			answers: ({ app, name }, ctx) => self.tx(async (tx: Tx) => {
				const found: { at: number; text: string }[] = [];
				let size = 0;
				for await (const one of tx.rows(answers, answersOf(app))) if (one.name === name && (size += one.text.length) <= 2 * 1024 * 1024) found.push({ at: one.at, text: one.text });
				return found;
			}, ctx),
			took: ({ app, name, at, ops }, ctx) => self.tx(async (tx: Tx) => {
				// Another phone was first.
				if ((await tx.get(answers, { app, name, at })) === undefined) return { rev: (await tx.get(all, { app }))?.rev ?? 0 };
				tx.delete(answers, { app, name, at });
				const row = await tx.get(reads, { app, name });
				if (row !== undefined) tx.update(reads, { app, name }, { waits: Math.max(0, row.waits - 1) });
				return applies(tx, app, ops);
			}, ctx),
			allow: async ({ app, origin, print, near: isNear, secrets: typed, careful }, ctx) => {
				const now = await plan(app, ctx), one = now === undefined ? undefined : asked(now.net, now.nears, now.allowed, now.tokens).find((one) => one.origin === origin);
				if (now === undefined || one === undefined || one.print !== print || one.near !== isNear) throw invalid("args", "它要连接的内容刚刚变了，请再看一遍");
				const put: Record<string, string> = {}, gone: string[] = [];
				for (const { name, had } of one.secrets) {
					const text = typed[name]?.trim() ?? "";
					if (text === "" && !had) throw invalid("args", `还没有填 ${name}`);
					if (text === "") continue;
					const value = new TextEncoder().encode(text), key = slot(origin, name);
					try { put[key] = await secrets.put({ thing: app as never, value }, ctx); } finally { value.fill(0); }
					if (now.tokens[key] !== undefined) gone.push(now.tokens[key]);
				}
				await self.tx(async (tx: Tx) => {
					const row = await tx.get(nets, { app });
					if (row !== undefined) tx.update(nets, { app }, { allowed: { ...(row.allowed as object), [origin]: { print, near: isNear, careful: [...careful] } } as never, tokens: { ...(row.tokens as object), ...put } as never });
				}, ctx);
				for (const token of gone) await secrets.remove({ thing: app as never, token: token as never }, ctx);
				return null;
			},
			disallow: async ({ app, origin }, ctx) => {
				const now = await plan(app, ctx);
				if (now === undefined) return null;
				const kept = (of: Record<string, unknown>, drops: (key: string) => boolean) => Object.fromEntries(Object.entries(of).filter(([key]) => !drops(key))) as never, mine = (key: string) => key.startsWith(`${origin} `);
				await self.tx((tx: Tx) => { tx.update(nets, { app }, { allowed: kept(now.allowed, (key) => key === origin), tokens: kept(now.tokens, mine) }); return Promise.resolve(); }, ctx);
				for (const [key, token] of Object.entries(now.tokens)) if (mine(key)) await secrets.remove({ thing: app as never, token: token as never }, ctx);
				return null;
			},
			putPicture: ({ app, picture }, ctx) => self.tx(async (tx: Tx) => {
				let others = 0, stamp = 0;
				for await (const { id, stamp: was } of tx.rows(pictures, picturesOf(app))) if (id === picture.id) stamp = was; else others += 1;
				if (others >= MOST.pictures) throw invalid("args", `a mini app has ${MOST.pictures} pictures at most: remove one first`);
				tx.put(pictures, { app, ...picture, stamp: Math.max(stamp + 1, epochNow()) });
				await moved(tx, app);
				return null;
			}, ctx),
			removePicture: ({ app, id }, ctx) => self.tx(async (tx: Tx) => {
				if ((await tx.get(pictures, { app, id })) === undefined) return null;
				tx.delete(pictures, { app, id });
				await moved(tx, app);
				return null;
			}, ctx),
			readPicture: ({ app, id, stamp }, ctx) => self.tx(async (tx: Tx) => {
				const found = await tx.get(pictures, { app, id });
				if (found === undefined || found.stamp !== stamp) throw invalid("args", `there is no such picture "${id}" any more`);
				return { type: found.type, data: found.data };
			}, ctx),
			writeVersion: ({ app, author, definition }, ctx) => writes(app, author, async () => definition, ctx),
			restore: ({ app, author, version }, ctx) => writes(app, author, async (tx) => ((await tx.get(versions, { app, version }))?.definition as Definition | undefined) ?? (() => { throw invalid("args", `there is no version ${version}`); })(), ctx),
			apply: ({ app, ops }, ctx) => self.tx((tx: Tx) => applies(tx, app, ops), ctx),
			versions: ({ app }, ctx) => self.tx(async (tx: Tx) => {
				const found: { version: number; title: string; at: EpochMs }[] = [];
				for await (const { version, at, definition } of tx.rows(versions, versionsOf(app))) found.push({ version, title: (definition as Definition).title, at });
				return found;
			}, ctx),
			drop: async ({ app }, ctx) => {
				await self.tx(async (tx: Tx) => {
					tx.deleteWhere(versions, (row) => eq(row.app, app));
					tx.deleteWhere(rows, (row) => eq(row.app, app));
					tx.deleteWhere(values, (row) => eq(row.app, app));
					tx.deleteWhere(pictures, (row) => eq(row.app, app));
					tx.deleteWhere(reads, (row) => eq(row.app, app));
					tx.deleteWhere(answers, (row) => eq(row.app, app));
					tx.delete(nets, { app });
					tx.delete(all, { app });
				}, ctx);
				await secrets.keepOnly({ thing: app as never }, ctx);
				return null;
			},
		};
	});
}

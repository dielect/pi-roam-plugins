// Every mini app's versions, data and pictures, a row each. A call is one transaction: all of it, or nothing.
import { arr, type Caller, Caller as CallerOf, EpochMs, epochNow, eq, type FacetHost, int, invalid, json, method, obj, type PiRoamPrincipal, queries, query, str, type Tx, unknown } from "@earendil-works/pi-roam/v1";
import { applied, joined, type Now, Refusal } from "./data.ts";
import { About, AppId, Data, Definition, MOST, Op, Picture, PictureAbout, Row, Value } from "./live.ts";
import { miniapps } from "./plugin.ts";

const Of = obj({ app: AppId }), By = { app: AppId, author: CallerOf };
const Version = obj({ version: int(), title: str(), at: EpochMs });
export const LiveApps = miniapps.local("live", {
	version: 1,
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
const Versions = miniapps.table("versions", {
	version: 1,
	columns: { app: AppId, version: int(), at: EpochMs, author: json(CallerOf, { version: 1 }), definition: json(Definition, { version: 1 }) },
	key: ["app", "version"],
});
const Rows = miniapps.table("rows", { version: 1, columns: { app: AppId, list: str(), id: str(), at: int(), fields: json(unknown(), { version: 1 }) }, key: ["app", "list", "id"] });
const Values = miniapps.table("values", { version: 1, columns: { app: AppId, name: str(), value: json(unknown(), { version: 1 }) }, key: ["app", "name"] });
const Pictures = miniapps.table("pictures", { version: 1, columns: { app: AppId, id: str(), stamp: int(), type: str(), width: int(), height: int(), data: str() }, key: ["app", "id"] });

export function serveLiveApps(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(LiveApps, (_params, self) => {
		const all = self.table(Apps), versions = self.table(Versions), rows = self.table(Rows), values = self.table(Values), pictures = self.table(Pictures);
		const rowsOf = (app: AppId) => query(Rows).where((row) => eq(row.app, app)).orderBy((row) => row.at, "asc"), valuesOf = (app: AppId) => query(Values).where((row) => eq(row.app, app)), picturesOf = (app: AppId) => query(Pictures).where((row) => eq(row.app, app)), versionsOf = (app: AppId) => query(Versions).where((row) => eq(row.app, app)).orderBy((row) => row.version, "desc");
		const said = <T>(work: () => T): T => { try { return work(); } catch (error) { throw error instanceof Refusal ? invalid("args", error.message) : error; } };
		const writes = (app: AppId, author: Caller, of: (tx: Tx) => Promise<Definition>, ctx: any) => self.tx(async (tx: Tx) => {
			const definition = await of(tx), before = await tx.get(all, { app }), { source, title, icon } = definition, version = (before?.version ?? 0) + 1;
			const data = said(() => joined((before?.data ?? {}) as Data, definition.data));
			tx.put(all, { app, version, rev: (before?.rev ?? 0) + 1, title, icon, source, data });
			tx.put(versions, { app, version, at: epochNow(), author, definition });
			if (version > MOST.versions) tx.delete(versions, { app, version: version - MOST.versions });
			return { version };
		}, ctx);
		/** Whoever looked at the mini app has not seen it with this picture. */
		const moved = async (tx: Tx, app: AppId) => { const about = await tx.get(all, { app }); if (about !== undefined) tx.update(all, { app }, { rev: about.rev + 1 }); };
		return {
			about: self.queries(all, { map: ({ version, rev, title, icon, source, data }) => ({ version, rev, title, icon, source, data }) as About, reads: ["version", "rev", "title", "icon", "source", "data"] }, { of: ({ app }: { app: AppId }) => query(Apps).where((row) => eq(row.app, app)) }),
			rows: self.queries(rows, { map: ({ list, id, at, fields }) => ({ list, id, at, fields }) as Row, reads: ["list", "id", "at", "fields"] }, { of: ({ app }: { app: AppId }) => rowsOf(app) }),
			values: self.queries(values, { map: ({ name, value }) => ({ name, value }), reads: ["name", "value"] }, { of: ({ app }: { app: AppId }) => valuesOf(app) }),
			pictures: self.queries(pictures, { map: ({ id, stamp, width, height }) => ({ id, stamp, width, height }), reads: ["id", "stamp", "width", "height"] }, { of: ({ app }: { app: AppId }) => picturesOf(app) }),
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
			apply: ({ app, ops }, ctx) => self.tx(async (tx: Tx) => {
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
			}, ctx),
			versions: ({ app }, ctx) => self.tx(async (tx: Tx) => {
				const found: { version: number; title: string; at: EpochMs }[] = [];
				for await (const { version, at, definition } of tx.rows(versions, versionsOf(app))) found.push({ version, title: (definition as Definition).title, at });
				return found;
			}, ctx),
			drop: ({ app }, ctx) => self.tx(async (tx: Tx) => {
				tx.deleteWhere(versions, (row) => eq(row.app, app));
				tx.deleteWhere(rows, (row) => eq(row.app, app));
				tx.deleteWhere(values, (row) => eq(row.app, app));
				tx.deleteWhere(pictures, (row) => eq(row.app, app));
				tx.delete(all, { app });
				return null;
			}, ctx),
		};
	});
}

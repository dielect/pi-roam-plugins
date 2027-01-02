// Every mini app's versions, data and pictures. A call is one transaction: all of it, or nothing.
import { arr, bool, type Caller, Caller as CallerOf, EpochMs, epochNow, eq, type FacetHost, int, invalid, json, map, method, obj, opt, type PiRoamPrincipal, queries, query, str, type Tx, unknown } from "@earendil-works/pi-roam/v1";
import { applied, begins, Refusal, type Values } from "./data.ts";
import { AppId, Definition, Edit, Links, MOST, Net, Now, Picture, PictureAbout, Reading, Survey } from "./live.ts";
import { type Allowed, asked } from "./net.ts";
import { miniapps } from "./plugin.ts";

const Of = obj({ app: AppId }), By = { app: AppId, author: CallerOf };
export const LiveApps = miniapps.local("live", {
	version: 4,
	params: {},
	members: {
		now: queries(Now, { of: Of }),
		pictures: queries(PictureAbout, { of: Of }),
		survey: method(Of, obj({ survey: Survey, net: Net, reads: arr(Reading) })),
		writeVersion: method(obj({ ...By, definition: Definition }), obj({ version: int() })),
		restore: method(obj({ ...By, version: int() }), obj({ version: int() })),
		apply: method(obj({ app: AppId, edits: arr(Edit), id: opt(str()), sure: opt(bool()) }), obj({ rev: int(), ids: arr(unknown()) })),
		versions: method(Of, arr(obj({ version: int(), title: str(), at: EpochMs }))),
		putPicture: method(obj({ app: AppId, picture: Picture })),
		removePicture: method(obj({ app: AppId, id: str() })),
		readPicture: method(obj({ app: AppId, id: str(), stamp: int() }), obj({ type: str(), data: str() })),
		links: queries(Links, { of: Of }),
		told: method(obj({ app: AppId, name: str(), fault: str(), value: opt(unknown()) }), bool()),
		allow: method(obj({ app: AppId, origin: str(), print: str(), careful: arr(str()) })),
		disallow: method(obj({ app: AppId, origin: str() })),
		/** Safe to do again. */
		drop: method(Of),
	},
});

// A table that was published is never changed where it stands: the server refuses to start on what it kept with the old one.
// `apps`, `versions`, `rows`, `values`, `pictures`, `nets`, `reads` and `answers` were those of the JavaScript ones, up to 0.8.0.
const Apps = miniapps.table("minis", {
	version: 1,
	columns: { app: AppId, version: int(), rev: int(), title: str(), icon: str(), source: str(), survey: json(unknown(), { version: 1 }), values: json(unknown(), { version: 1 }), took: json(unknown(), { version: 1 }) },
	key: ["app"],
});
const Versions = miniapps.table("mini-versions", { version: 1, columns: { app: AppId, version: int(), at: EpochMs, title: str(), author: json(CallerOf, { version: 1 }), definition: json(unknown(), { version: 1 }) }, key: ["app", "version"] });
const Pictures = miniapps.table("mini-pictures", { version: 1, columns: { app: AppId, id: str(), stamp: int(), type: str(), width: int(), height: int(), data: str() }, key: ["app", "id"] });
/** What each asks of the network, and what of it a person allowed, by address. */
const Nets = miniapps.table("mini-nets", { version: 1, columns: { app: AppId, net: json(unknown(), { version: 1 }), allowed: json(map(obj({ print: str(), careful: arr(str()) })), { version: 1 }) }, key: ["app"] });
/** `value`: what was read last, in a list; none yet: []. */
const Reads = miniapps.table("mini-reads", { version: 1, columns: { app: AppId, name: str(), at: int(), fault: str(), value: json(unknown(), { version: 1 }) }, key: ["app", "name"] });
/** How many changes are known by their id, for who sends one again. */
const TOOK = 100;

export function serveLiveApps(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(LiveApps, (_params, self) => {
		const all = self.table(Apps), versions = self.table(Versions), pictures = self.table(Pictures), nets = self.table(Nets), reads = self.table(Reads);
		const picturesOf = (app: AppId) => query(Pictures).where((row) => eq(row.app, app)), versionsOf = (app: AppId) => query(Versions).where((row) => eq(row.app, app)).orderBy((row) => row.version, "desc"), readsOf = (app: AppId) => query(Reads).where((row) => eq(row.app, app));
		const said = <T>(work: () => T): T => { try { return work(); } catch (error) { throw error instanceof Refusal ? invalid("args", error.message) : error; } };
		const writes = async (app: AppId, author: Caller, of: (tx: Tx) => Promise<Definition>, ctx: any) => {
			return self.tx(async (tx: Tx) => {
				const next = await of(tx), { sources = {} } = next.net ?? {}, before = await tx.get(all, { app }), { source, title, icon, survey } = next, version = (before?.version ?? 0) + 1;
				tx.put(all, { app, version, rev: (before?.rev ?? 0) + 1, title, icon, source, survey, values: said(() => begins(survey, (before?.values ?? {}) as Values)), took: before?.took ?? [] });
				tx.put(versions, { app, version, at: epochNow(), title, author, definition: next });
				if (version > MOST.versions) tx.delete(versions, { app, version: version - MOST.versions });
				const had = await tx.get(nets, { app });
				if (next.net !== undefined || had !== undefined) tx.put(nets, { app, net: next.net ?? {}, allowed: had?.allowed ?? {} });
				for await (const { name } of tx.rows(reads, readsOf(app))) if (!Object.hasOwn(sources, name)) tx.delete(reads, { app, name });
				for (const name of Object.keys(sources)) if ((await tx.get(reads, { app, name })) === undefined) tx.put(reads, { app, name, at: 0, fault: "", value: [] });
				return { version };
			}, ctx);
		};
		/** Whoever looked at the mini app has not seen it with this picture. */
		const moved = async (tx: Tx, app: AppId) => { const now = await tx.get(all, { app }); if (now !== undefined) tx.update(all, { app }, { rev: now.rev + 1 }); };
		return {
			now: self.queries(all, { map: ({ version, rev, title, icon, source, values, took }) => ({ version, rev, title, icon, source, values, took }) as Now, reads: ["version", "rev", "title", "icon", "source", "values", "took"] }, { of: ({ app }: { app: AppId }) => query(Apps).where((row) => eq(row.app, app)) }),
			pictures: self.queries(pictures, { map: ({ id, stamp, width, height }) => ({ id, stamp, width, height }), reads: ["id", "stamp", "width", "height"] }, { of: ({ app }: { app: AppId }) => picturesOf(app) }),
			links: self.queries(nets, { map: ({ net, allowed }) => ({ net, asks: asked(net as Net, allowed as Record<string, Allowed>) }) as never, reads: ["net", "allowed"] }, { of: ({ app }: { app: AppId }) => query(Nets).where((row) => eq(row.app, app)) }),
			survey: ({ app }, ctx) => self.tx(async (tx: Tx) => {
				const found: Reading[] = [];
				for await (const { name, at, fault, value } of tx.rows(reads, readsOf(app))) found.push({ name, at, fault, ...((value as unknown[]).length === 0 ? {} : { value: (value as unknown[])[0] }) });
				return { reads: found, survey: ((await tx.get(all, { app }))?.survey ?? { shared: [], sources: [], types: {} }) as Survey, net: ((await tx.get(nets, { app }))?.net ?? {}) as Net };
			}, ctx),
			told: ({ app, name, fault, value }, ctx) => self.tx(async (tx: Tx) => {
				// Another version doesn't read it any more.
				if ((await tx.get(reads, { app, name })) === undefined || JSON.stringify(value ?? null).length > MOST.bytes) return false;
				tx.update(reads, { app, name }, fault === "" ? { at: epochNow(), fault, value: [value ?? null] } : { fault });
				return true;
			}, ctx),
			allow: ({ app, origin, print, careful }, ctx) => self.tx(async (tx: Tx) => {
				const now = await tx.get(nets, { app }), allowed = (now?.allowed ?? {}) as Record<string, Allowed>;
				if (now === undefined || asked(now.net as Net, allowed).find((one) => one.origin === origin)?.print !== print) throw invalid("args", "它要连接的内容刚刚变了，请再看一遍");
				tx.update(nets, { app }, { allowed: { ...allowed, [origin]: { print, careful: [...careful] } } as never });
				return null;
			}, ctx),
			disallow: ({ app, origin }, ctx) => self.tx(async (tx: Tx) => {
				const now = await tx.get(nets, { app });
				if (now !== undefined) tx.update(nets, { app }, { allowed: Object.fromEntries(Object.entries(now.allowed as object).filter(([key]) => key !== origin)) as never });
				return null;
			}, ctx),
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
			apply: ({ app, edits, id, sure }, ctx) => self.tx(async (tx: Tx) => {
				const now = await tx.get(all, { app });
				if (now === undefined) throw invalid("args", "the mini app is not written yet");
				const took = now.took as string[];
				if (id !== undefined && took.includes(id)) return { rev: now.rev, ids: [] };
				const { values, ids } = said(() => applied(now.survey as Survey, now.values as Values, edits, sure));
				if (values === now.values) return { rev: now.rev, ids };
				tx.update(all, { app }, { rev: now.rev + 1, values, ...(id === undefined ? {} : { took: [...took, id].slice(-TOOK) }) });
				return { rev: now.rev + 1, ids };
			}, ctx),
			versions: ({ app }, ctx) => self.tx(async (tx: Tx) => {
				const found: { version: number; title: string; at: EpochMs }[] = [];
				for await (const { version, at, title } of tx.rows(versions, versionsOf(app))) found.push({ version, title, at });
				return found;
			}, ctx),
			drop: async ({ app }, ctx) => {
				await self.tx(async (tx: Tx) => {
					tx.deleteWhere(versions, (row) => eq(row.app, app));
					tx.deleteWhere(pictures, (row) => eq(row.app, app));
					tx.deleteWhere(reads, (row) => eq(row.app, app));
					tx.delete(nets, { app });
					tx.delete(all, { app });
				}, ctx);
				return null;
			},
		};
	});
}

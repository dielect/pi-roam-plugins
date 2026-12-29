// Every card's versions, data and pictures, a row each. A call is one transaction: all of it, or nothing.
import { arr, type Caller, Caller as CallerOf, EpochMs, epochNow, eq, type FacetHost, int, invalid, json, method, obj, type PiRoamPrincipal, queries, query, str, type Tx, unknown } from "@earendil-works/pi-roam/v1";
import { applied, joined, type Now, Refusal } from "./data.ts";
import { About, CardId, Data, Definition, MOST, Op, Picture, PictureAbout, Row, Value } from "./live.ts";
import { cards } from "./plugin.ts";

const Of = obj({ card: CardId }), By = { card: CardId, author: CallerOf };
const Version = obj({ version: int(), title: str(), at: EpochMs });
export const LiveCards = cards.local("live", {
	version: 1,
	params: {},
	members: {
		about: queries(About, { of: Of }),
		rows: queries(Row, { of: Of }),
		values: queries(Value, { of: Of }),
		pictures: queries(PictureAbout, { of: Of }),
		writeVersion: method(obj({ ...By, definition: Definition }), obj({ version: int() })),
		restore: method(obj({ ...By, version: int() }), obj({ version: int() })),
		apply: method(obj({ card: CardId, ops: arr(Op) }), obj({ rev: int() })),
		versions: method(Of, arr(Version)),
		putPicture: method(obj({ card: CardId, picture: Picture })),
		removePicture: method(obj({ card: CardId, id: str() })),
		readPicture: method(obj({ card: CardId, id: str(), stamp: int() }), obj({ type: str(), data: str() })),
		/** Safe to do again. */
		drop: method(Of),
	},
});

/** `data`: the shape of all versions together, as nothing that was kept is thrown away. */
const Cards = cards.table("cards", {
	version: 1,
	columns: { card: CardId, version: int(), rev: int(), title: str(), icon: str(), source: str(), data: json(Data, { version: 1 }) },
	key: ["card"],
});
const Versions = cards.table("versions", {
	version: 1,
	columns: { card: CardId, version: int(), at: EpochMs, author: json(CallerOf, { version: 1 }), definition: json(Definition, { version: 1 }) },
	key: ["card", "version"],
});
const Rows = cards.table("rows", { version: 1, columns: { card: CardId, list: str(), id: str(), at: int(), fields: json(unknown(), { version: 1 }) }, key: ["card", "list", "id"] });
const Values = cards.table("values", { version: 1, columns: { card: CardId, name: str(), value: json(unknown(), { version: 1 }) }, key: ["card", "name"] });
const Pictures = cards.table("pictures", { version: 1, columns: { card: CardId, id: str(), stamp: int(), type: str(), width: int(), height: int(), data: str() }, key: ["card", "id"] });

export function serveLiveCards(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(LiveCards, (_params, self) => {
		const all = self.table(Cards), versions = self.table(Versions), rows = self.table(Rows), values = self.table(Values), pictures = self.table(Pictures);
		const rowsOf = (card: CardId) => query(Rows).where((row) => eq(row.card, card)).orderBy((row) => row.at, "asc"), valuesOf = (card: CardId) => query(Values).where((row) => eq(row.card, card)), picturesOf = (card: CardId) => query(Pictures).where((row) => eq(row.card, card)), versionsOf = (card: CardId) => query(Versions).where((row) => eq(row.card, card)).orderBy((row) => row.version, "desc");
		const said = <T>(work: () => T): T => { try { return work(); } catch (error) { throw error instanceof Refusal ? invalid("args", error.message) : error; } };
		const writes = (card: CardId, author: Caller, of: (tx: Tx) => Promise<Definition>, ctx: any) => self.tx(async (tx: Tx) => {
			const definition = await of(tx), before = await tx.get(all, { card }), { source, title, icon } = definition, version = (before?.version ?? 0) + 1;
			const data = said(() => joined((before?.data ?? {}) as Data, definition.data));
			tx.put(all, { card, version, rev: (before?.rev ?? 0) + 1, title, icon, source, data });
			tx.put(versions, { card, version, at: epochNow(), author, definition });
			if (version > MOST.versions) tx.delete(versions, { card, version: version - MOST.versions });
			return { version };
		}, ctx);
		/** Whoever looked at the card has not seen it with this picture. */
		const moved = async (tx: Tx, card: CardId) => { const about = await tx.get(all, { card }); if (about !== undefined) tx.update(all, { card }, { rev: about.rev + 1 }); };
		return {
			about: self.queries(all, { map: ({ version, rev, title, icon, source, data }) => ({ version, rev, title, icon, source, data }) as About, reads: ["version", "rev", "title", "icon", "source", "data"] }, { of: ({ card }: { card: CardId }) => query(Cards).where((row) => eq(row.card, card)) }),
			rows: self.queries(rows, { map: ({ list, id, at, fields }) => ({ list, id, at, fields }) as Row, reads: ["list", "id", "at", "fields"] }, { of: ({ card }: { card: CardId }) => rowsOf(card) }),
			values: self.queries(values, { map: ({ name, value }) => ({ name, value }), reads: ["name", "value"] }, { of: ({ card }: { card: CardId }) => valuesOf(card) }),
			pictures: self.queries(pictures, { map: ({ id, stamp, width, height }) => ({ id, stamp, width, height }), reads: ["id", "stamp", "width", "height"] }, { of: ({ card }: { card: CardId }) => picturesOf(card) }),
			putPicture: ({ card, picture }, ctx) => self.tx(async (tx: Tx) => {
				let others = 0, stamp = 0;
				for await (const { id, stamp: was } of tx.rows(pictures, picturesOf(card))) if (id === picture.id) stamp = was; else others += 1;
				if (others >= MOST.pictures) throw invalid("args", `a card has ${MOST.pictures} pictures at most: remove one first`);
				tx.put(pictures, { card, ...picture, stamp: Math.max(stamp + 1, epochNow()) });
				await moved(tx, card);
				return null;
			}, ctx),
			removePicture: ({ card, id }, ctx) => self.tx(async (tx: Tx) => {
				if ((await tx.get(pictures, { card, id })) === undefined) return null;
				tx.delete(pictures, { card, id });
				await moved(tx, card);
				return null;
			}, ctx),
			readPicture: ({ card, id, stamp }, ctx) => self.tx(async (tx: Tx) => {
				const found = await tx.get(pictures, { card, id });
				if (found === undefined || found.stamp !== stamp) throw invalid("args", `there is no such picture "${id}" any more`);
				return { type: found.type, data: found.data };
			}, ctx),
			writeVersion: ({ card, author, definition }, ctx) => writes(card, author, async () => definition, ctx),
			restore: ({ card, author, version }, ctx) => writes(card, author, async (tx) => ((await tx.get(versions, { card, version }))?.definition as Definition | undefined) ?? (() => { throw invalid("args", `there is no version ${version}`); })(), ctx),
			apply: ({ card, ops }, ctx) => self.tx(async (tx: Tx) => {
				const about = await tx.get(all, { card });
				if (about === undefined) throw invalid("args", "the card is not written yet");
				const now: Now = { rows: [], values: [] };
				for await (const { list, id, at, fields } of tx.rows(rows, rowsOf(card))) now.rows.push({ list, id, at, fields } as Row);
				for await (const { name, value } of tx.rows(values, valuesOf(card))) now.values.push({ name, value });
				const next = said(() => applied(about.data as Data, now, ops));
				const key = ({ list, id }: Row) => `${list}\n${id}`, was = new Map(now.rows.map((row) => [key(row), row])), had = new Map(now.values.map((one) => [one.name, one.value]));
				let changed = 0;
				for (const row of next.rows) {
					const old = was.get(key(row));
					was.delete(key(row));
					// What was not touched is the very same.
					if (old === row) continue;
					changed += 1;
					tx.put(rows, { card, ...row });
				}
				for (const { list, id } of was.values()) { changed += 1; tx.delete(rows, { card, list, id }); }
				for (const { name, value } of next.values) if (!had.has(name) || had.get(name) !== value) { changed += 1; tx.put(values, { card, name, value }); }
				if (changed > 0) tx.update(all, { card }, { rev: about.rev + 1 });
				return { rev: about.rev + (changed > 0 ? 1 : 0) };
			}, ctx),
			versions: ({ card }, ctx) => self.tx(async (tx: Tx) => {
				const found: { version: number; title: string; at: EpochMs }[] = [];
				for await (const { version, at, definition } of tx.rows(versions, versionsOf(card))) found.push({ version, title: (definition as Definition).title, at });
				return found;
			}, ctx),
			drop: ({ card }, ctx) => self.tx(async (tx: Tx) => {
				tx.deleteWhere(versions, (row) => eq(row.card, card));
				tx.deleteWhere(rows, (row) => eq(row.card, card));
				tx.deleteWhere(values, (row) => eq(row.card, card));
				tx.deleteWhere(pictures, (row) => eq(row.card, card));
				tx.delete(all, { card });
				return null;
			}, ctx),
		};
	});
}

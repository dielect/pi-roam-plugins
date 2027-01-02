// What is kept of a secret beside its value, which lies encrypted in Pi Roam's own vault under `token`.
import { bool, eq, type FacetHost, int, method, nul, obj, type PiRoamPrincipal, queries, query, type Static, str, ThingId, union } from "@earendil-works/pi-roam/v1";
import { vaultPlugin as plugin } from "./plugin.ts";

/** `expiresAt` and `ttlMs` 0: for good. `owner`: a session's or a place's vault. `boundThing`: whose the value is in Pi Roam's vault. */
const ENTRY = { owner: str(), name: str(), purpose: str(), token: str(), boundThing: ThingId, expiresAt: int(), ttlMs: int() };
const GONE = { owner: str(), name: str(), goneAt: int() };
export const StoredEntry = obj(ENTRY);
export type StoredEntry = Static<typeof StoredEntry>;
/** A name that expired or was deleted, so that a command that still uses it can be told. */
export const StoredGone = obj(GONE);
export type StoredGone = Static<typeof StoredGone>;
const TokenRef = obj({ boundThing: ThingId, token: str() });
export type TokenRef = Static<typeof TokenRef>;

const Entries = plugin.table("entries", { version: 1, columns: ENTRY, key: ["owner", "name"], indexes: { by_owner: ["owner", "name"] } });
const Gone = plugin.table("gone", { version: 1, columns: GONE, key: ["owner", "name"], indexes: { by_owner: ["owner", "goneAt", "name"] } });

export const VaultStore = plugin.local("store", {
	version: 1,
	params: {},
	members: {
		entries: queries(StoredEntry, { all: obj({}) }),
		gone: queries(StoredGone, { all: obj({}) }),
		/** Answers the value it replaced. */
		putEntry: method(obj({ entry: StoredEntry }), union([TokenRef, nul()])),
		updateExpiry: method(obj({ owner: str(), name: str(), expiresAt: int(), ttlMs: int() }), bool()),
		/** `goneAt` null: leaves no trace of the name. */
		deleteEntry: method(obj({ owner: str(), name: str(), goneAt: union([int(), nul()]) })),
		deleteOwner: method(obj({ owner: str() })),
	},
});

export function serveVaultStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		VaultStore,
		(_params, self) => {
			const entries = self.table(Entries), gone = self.table(Gone);
			return {
				entries: self.queries(entries, { map: (row) => row, reads: ["owner", "name", "purpose", "token", "boundThing", "expiresAt", "ttlMs"] }, { all: (_all: Record<string, never>) => query(Entries).orderBy((row) => row.owner, "asc") }),
				gone: self.queries(gone, { map: (row) => row, reads: ["owner", "name", "goneAt"] }, { all: (_all: Record<string, never>) => query(Gone).orderBy((row) => row.owner, "asc") }),
				putEntry: ({ entry }, ctx) => self.tx(async (tx) => {
					const key = { owner: entry.owner, name: entry.name }, before = await tx.get(entries, key);
					tx.put(entries, entry);
					tx.delete(gone, key);
					return before === undefined ? null : { boundThing: before.boundThing, token: before.token };
				}, ctx),
				updateExpiry: ({ owner, name, expiresAt, ttlMs }, ctx) => self.tx(async (tx) => {
					if ((await tx.get(entries, { owner, name })) === undefined) return false;
					tx.update(entries, { owner, name }, { expiresAt, ttlMs });
					return true;
				}, ctx),
				deleteEntry: ({ owner, name, goneAt }, ctx) => self.tx(async (tx) => {
					tx.delete(entries, { owner, name });
					if (goneAt !== null) tx.put(gone, { owner, name, goneAt });
					return null;
				}, ctx),
				deleteOwner: ({ owner }, ctx) => self.tx(async (tx) => {
					tx.deleteWhere(entries, (row) => eq(row.owner, owner));
					tx.deleteWhere(gone, (row) => eq(row.owner, owner));
					return null;
				}, ctx),
			};
		},
		{ untraced: true },
	);
}

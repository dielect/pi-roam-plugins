// The secrets of every vault: what is known of them, their values once they were needed, and when each is over.
import { BACKGROUND_CONTEXT, type Context, invalid, type ThingId } from "@earendil-works/pi-roam/v1";
import { type Kept, type SecretInput, TTL } from "./contract.ts";
import { NAME, secretName } from "./names.ts";
import type { Secret } from "./redact.ts";
import type { StoredEntry, StoredGone, TokenRef } from "./store.ts";
import { validTtl } from "./ttl.ts";

/** Node's timers go no further than 2^31 - 1 ms: a longer wait goes on after a day. */
const MAX_TIMER_MS = 24 * 60 * 60_000;
/** A timer may come a moment early. */
const TIMER_SKEW_MS = 50;
/** A shorter one can't be hidden: its characters stand everywhere. */
const MIN_LENGTH = 4;

export const thingOwner = (thing: ThingId): string => `thing:${thing}`;
export const sessionOwner = (session: string): string => `session:${session}`;

export type Shown = { readonly secrets: readonly Kept[]; readonly gone: readonly string[] };
type Opened = { readonly kind: "ok"; readonly value: string } | { readonly kind: "unavailable" };

/** Pi Roam's own vault. */
export interface CipherBackend {
	readonly maxBytes: number;
	put(thing: ThingId, value: string, context: Context): Promise<string>;
	get(thing: ThingId, token: string, context: Context): Promise<Opened>;
	remove(thing: ThingId, token: string, context: Context): Promise<void>;
	/** Removes every value of `thing` but these. */
	keepOnly(thing: ThingId, tokens: readonly string[], context: Context): Promise<void>;
}

export interface MetaBackend {
	loadAll(context: Context): Promise<{ readonly entries: readonly StoredEntry[]; readonly gone: readonly StoredGone[] }>;
	putEntry(entry: StoredEntry, context: Context): Promise<TokenRef | null>;
	updateExpiry(args: { readonly owner: string; readonly name: string; readonly expiresAt: number; readonly ttlMs: number }, context: Context): Promise<boolean>;
	deleteEntry(args: { readonly owner: string; readonly name: string; readonly goneAt: number | null }, context: Context): Promise<void>;
	deleteOwner(owner: string, context: Context): Promise<void>;
}

type Entry = StoredEntry & { timer?: ReturnType<typeof setTimeout> | undefined };
type Box = { readonly entries: Map<string, Entry>; gone: string[] };

const keyOf = ({ boundThing, token }: TokenRef): string => `${boundThing}\0${token}`;
const isOver = ({ expiresAt }: StoredEntry, now = Date.now()): boolean => expiresAt > 0 && expiresAt <= now + TIMER_SKEW_MS;
const without = (names: readonly string[], name: string) => names.filter((each) => each !== name);

export class VaultEngine {
	readonly #cipher: CipherBackend;
	readonly #meta: MetaBackend;
	readonly #report: (what: string, error: unknown) => void;
	readonly #boxes = new Map<string, Box>();
	readonly #values = new Map<string, string>();
	readonly #locked = new Set<string>();
	readonly #tidied = new Set<ThingId>();
	readonly #followers = new Set<(owner: string) => void>();
	#opened: Promise<void> | undefined;
	#closed = false;
	#tail: Promise<unknown> = Promise.resolve();

	constructor(cipher: CipherBackend, meta: MetaBackend, report: (what: string, error: unknown) => void) {
		this.#cipher = cipher;
		this.#meta = meta;
		this.#report = report;
	}

	/** Reads what is kept, and ends what expired meanwhile. Again and again is fine. */
	open(context: Context): Promise<void> {
		this.#opened ??= this.#load(context).catch((error) => {
			this.#opened = undefined;
			throw error;
		});
		return this.#opened;
	}

	/** Lets go of every value in memory. */
	close(): void {
		this.#closed = true;
		for (const box of this.#boxes.values()) for (const entry of box.entries.values()) clearTimeout(entry.timer);
		this.#boxes.clear();
		this.#values.clear();
		this.#locked.clear();
		this.#followers.clear();
	}

	shown(owner: string): Shown {
		const box = this.#boxes.get(owner);
		if (!box) return { secrets: [], gone: [] };
		const now = Date.now(), all = [...box.entries.values()], over = all.filter((entry) => isOver(entry, now)).map(({ name }) => name);
		if (over.length > 0 && !this.#closed) this.#sweepLater(owner);
		return {
			secrets: all.filter(({ name }) => !over.includes(name)).map((entry) => ({
				name: entry.name,
				purpose: entry.purpose,
				expiresAt: entry.expiresAt === 0 ? null : entry.expiresAt,
				ttlMs: entry.ttlMs === 0 ? null : entry.ttlMs,
				...(this.#locked.has(keyOf(entry)) ? { locked: true } : {}),
			})),
			gone: [...box.gone.filter((name) => !over.includes(name)), ...over],
		};
	}

	/** Tells whose secrets changed, until the answer is called. */
	follow(told: (owner: string) => void): () => void {
		this.#followers.add(told);
		return () => void this.#followers.delete(told);
	}

	/** `usual`: for those that don't say how long. */
	async save(owner: string, boundThing: ThingId, secrets: readonly SecretInput[], usual: number | null, context: Context): Promise<void> {
		const wrong = this.#wrong(secrets, usual);
		if (wrong) throw invalid("args", wrong);
		await this.open(context);
		return this.#inTurn(async () => {
			await this.#tidy(boundThing, context);
			try {
				for (const { name, purpose, value, ttlMs } of secrets) {
					const ttl = ttlMs === undefined ? usual : ttlMs;
					await this.#put({ owner, name, purpose, boundThing, expiresAt: ttl === null ? 0 : Date.now() + ttl, ttlMs: ttl ?? 0 }, value, context);
				}
			} finally {
				this.#tell(owner);
			}
		});
	}

	/** As long again as it was given. */
	renew(owner: string, name: string, context: Context): Promise<void> {
		return this.#expires(owner, name, (entry) => {
			if (entry.expiresAt === 0) throw invalid("args", `${name} is already permanent`);
			return entry.ttlMs > 0 ? entry.ttlMs : TTL;
		}, context);
	}

	/** From now on; `null`: for good. */
	async setExpiry(owner: string, name: string, ttlMs: number | null, context: Context): Promise<void> {
		if (!validTtl(ttlMs)) throw invalid("args", `${name} has an invalid expiration time`);
		return this.#expires(owner, name, () => ttlMs, context);
	}

	/** Moves a secret, for good. It isn't gone where it was: a session still has it from above. */
	async promote(from: string, name: string, to: string, boundThing: ThingId, context: Context): Promise<void> {
		await this.open(context);
		return this.#inTurn(async () => {
			const entry = await this.#live(from, name, context), opened = await this.#value(entry, context);
			if (opened.kind === "unavailable") {
				this.#tell(from);
				throw invalid("args", `${name} can no longer be unlocked; replace it instead`);
			}
			await this.#put({ owner: to, name, purpose: entry.purpose, boundThing, expiresAt: 0, ttlMs: 0 }, opened.value, context);
			this.#tell(to);
			await this.#end(entry, null, BACKGROUND_CONTEXT);
			this.#tell(from);
		});
	}

	async remove(owner: string, name: string, context: Context): Promise<void> {
		await this.open(context);
		return this.#inTurn(async () => {
			const entry = this.#boxes.get(owner)?.entries.get(name);
			if (!entry) return;
			await this.#end(entry, Date.now(), context);
			this.#tell(owner);
		});
	}

	/** Everything of a session or a place that is no more. */
	async forget(owner: string, context: Context): Promise<void> {
		await this.open(context);
		return this.#inTurn(async () => {
			await this.#meta.deleteOwner(owner, context);
			const entries = [...(this.#boxes.get(owner)?.entries.values() ?? [])];
			this.#boxes.delete(owner);
			for (const entry of entries) await this.#letGo(entry);
			this.#tell(owner);
		});
	}

	/** The values in these vaults, farthest first: of one name, the last. `gone`: names that are in none of them any more. */
	async take(owners: readonly string[], context: Context): Promise<{ secrets: Secret[]; gone: string[] }> {
		await this.open(context);
		const values = new Map<string, string>(), gone = new Set<string>();
		for (const owner of owners) {
			if (this.shown(owner).gone.length > (this.#boxes.get(owner)?.gone.length ?? 0)) await this.#inTurn(() => this.#sweep(owner, context));
			const box = this.#boxes.get(owner);
			if (!box) continue;
			for (const name of this.shown(owner).gone) gone.add(name);
			let changed = false;
			for (const entry of [...box.entries.values()]) {
				if (isOver(entry)) continue;
				const was = this.#locked.has(keyOf(entry)), opened = await this.#value(entry, context);
				if (opened.kind === "ok") values.set(entry.name, opened.value);
				changed ||= was !== (opened.kind === "unavailable");
			}
			if (changed) this.#tell(owner);
		}
		return { secrets: [...values].map(([name, value]) => ({ name, value })), gone: [...gone].filter((name) => !values.has(name)) };
	}

	async #load(context: Context): Promise<void> {
		const { entries, gone } = await this.#meta.loadAll(context);
		if (this.#closed) return;
		for (const { owner, name } of [...gone].sort((a, b) => a.goneAt - b.goneAt || a.name.localeCompare(b.name))) this.#boxOf(owner).gone.push(name);
		for (const row of entries) {
			this.#boxOf(row.owner).entries.set(row.name, { ...row });
		}
		for (const thing of new Set(entries.map(({ boundThing }) => boundThing))) await this.#tidy(thing, context);
		for (const [owner, box] of this.#boxes) {
			await this.#sweep(owner, context);
			for (const entry of box.entries.values()) this.#wait(entry);
		}
	}

	/** Once for each: removes the values that no name has, as a removal failed or a save never ended. Only while none is being saved. */
	async #tidy(thing: ThingId, context: Context): Promise<void> {
		if (this.#tidied.has(thing)) return;
		this.#tidied.add(thing);
		const named = [...this.#boxes.values()].flatMap(({ entries }) => [...entries.values()]).filter(({ boundThing }) => boundThing === thing);
		await this.#cipher.keepOnly(thing, named.map(({ token }) => token), context).catch((error) => this.#report("old values were not removed", error));
	}

	/** A new value is there before the one it replaces goes. */
	async #put(what: Omit<StoredEntry, "token">, value: string, context: Context): Promise<void> {
		const { owner, name, boundThing } = what, token = await this.#cipher.put(boundThing, value, context), entry: Entry = { ...what, token };
		let before: TokenRef | null;
		try {
			before = await this.#meta.putEntry({ ...what, token }, context);
		} catch (error) {
			await this.#letGo(entry);
			throw error;
		}
		const box = this.#boxOf(owner);
		clearTimeout(box.entries.get(name)?.timer);
		box.entries.set(name, entry);
		box.gone = without(box.gone, name);
		this.#values.set(keyOf(entry), value);
		this.#wait(entry);
		if (before) await this.#letGo(before);
	}

	/** Written down first: one that only memory has forgotten would be back after a restart. */
	async #end(entry: Entry, goneAt: number | null, context: Context): Promise<void> {
		await this.#meta.deleteEntry({ owner: entry.owner, name: entry.name, goneAt }, context);
		const box = this.#boxOf(entry.owner);
		box.entries.delete(entry.name);
		if (goneAt !== null) box.gone = [...without(box.gone, entry.name), entry.name];
		await this.#letGo(entry);
	}

	async #letGo(ref: TokenRef & { timer?: Entry["timer"] }): Promise<void> {
		clearTimeout(ref.timer);
		this.#values.delete(keyOf(ref));
		this.#locked.delete(keyOf(ref));
		// Nothing names it any more. What stays is removed after the next start.
		await this.#cipher.remove(ref.boundThing, ref.token, BACKGROUND_CONTEXT).catch((error) => this.#report("a value was not removed", error));
	}

	async #expires(owner: string, name: string, lasts: (entry: Entry) => number | null, context: Context): Promise<void> {
		await this.open(context);
		return this.#inTurn(async () => {
			const entry = await this.#live(owner, name, context), ttl = lasts(entry), expiresAt = ttl === null ? 0 : Date.now() + ttl, ttlMs = ttl ?? 0;
			await this.#meta.updateExpiry({ owner, name, expiresAt, ttlMs }, context);
			Object.assign(entry, { expiresAt, ttlMs });
			this.#wait(entry);
			this.#tell(owner);
		});
	}

	async #live(owner: string, name: string, context: Context): Promise<Entry> {
		await this.#sweep(owner, context);
		const entry = this.#boxes.get(owner)?.entries.get(name);
		if (!entry || isOver(entry)) throw invalid("args", `${name} is no longer in the vault`);
		return entry;
	}

	/** One that can't be removed now is over all the same, and removed later. */
	async #sweep(owner: string, context: Context): Promise<void> {
		const over = [...(this.#boxes.get(owner)?.entries.values() ?? [])].filter((entry) => isOver(entry));
		let ended = false;
		for (const entry of over) {
			try {
				await this.#end(entry, Date.now(), context);
				ended = true;
			} catch (error) {
				this.#report("an expired secret was not removed", error);
			}
		}
		// Only then: who is told looks again, which would begin this anew.
		if (ended) this.#tell(owner);
	}
	#sweepLater(owner: string): void {
		void this.#inTurn(() => this.#sweep(owner, BACKGROUND_CONTEXT));
	}

	/** One that couldn't be opened is tried again each time: the owner may have mended the vault. */
	async #value(entry: StoredEntry, context: Context): Promise<Opened> {
		const key = keyOf(entry), known = this.#values.get(key);
		if (known !== undefined) return { kind: "ok", value: known };
		const opened = await this.#cipher.get(entry.boundThing, entry.token, context);
		if (opened.kind === "unavailable") this.#locked.add(key);
		else {
			this.#locked.delete(key);
			this.#values.set(key, opened.value);
		}
		return opened;
	}

	#wait(entry: Entry): void {
		clearTimeout(entry.timer);
		entry.timer = undefined;
		if (entry.expiresAt === 0 || this.#closed) return;
		entry.timer = setTimeout(() => {
			if (this.#closed) return;
			if (isOver(entry)) this.#sweepLater(entry.owner);
			else this.#wait(entry);
		}, Math.min(Math.max(0, entry.expiresAt - Date.now()), MAX_TIMER_MS));
		entry.timer.unref();
	}

	#wrong(secrets: readonly SecretInput[], usual: number | null): string | undefined {
		for (const { name, value, ttlMs } of secrets) {
			if (!NAME.test(name) || secretName(name) !== name) return `${name} can't be a secret's name`;
			if (value.trim() === "") return `${name} is empty`;
			if (value.trim().length < MIN_LENGTH) return `${name} is too short to be hidden (at least ${MIN_LENGTH} characters)`;
			if (value.includes("\0")) return `${name} has a character no command can take`;
			if (Buffer.byteLength(value, "utf8") > this.#cipher.maxBytes) return `${name} is too large (at most ${Math.floor(this.#cipher.maxBytes / 1024)} KB)`;
			if (!validTtl(ttlMs === undefined ? usual : ttlMs)) return `${name} has an invalid expiration time`;
		}
		return undefined;
	}

	#boxOf(owner: string): Box {
		const box = this.#boxes.get(owner) ?? { entries: new Map(), gone: [] };
		this.#boxes.set(owner, box);
		return box;
	}

	#tell(owner: string): void {
		for (const told of this.#followers) told(owner);
	}

	#inTurn<T>(work: () => Promise<T>): Promise<T> {
		const next = this.#tail.then(work);
		this.#tail = next.catch(() => {});
		return next;
	}
}

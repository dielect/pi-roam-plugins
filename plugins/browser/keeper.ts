// What the server alone knows of everybody's browser: the account's key, whose tab is whose, what is allowed, and what waits
// for a person. The app only shows it. A browser costs money while it is awake, so one that nobody needs is closed.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, arr, bool, type Context, type Ctx, EpochMs, epochOf, eq, type FacetHost, int, method, not, nul, num, obj, oneOf, opt, PersonId, type PiRoamPrincipal, PluginError, queries, query, str, ThingId, union, until, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { callerKey, Http, OneThing, RolePersons, ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { Account, Answer, type Ask, type Move, Said, type StepAsked, StepAsked as Step, Why, type Who, type Work } from "./contract.ts";
import { absent, Broke, crowded, Kernel, KernelError, refused, Unanswered } from "./kernel.ts";
import { around, type Asked, changed, type Chore, chore, type Chored, type Done, type Fact, type Found, looking, parted, type Place, planned, type Seen, type Step as Doing, type Text, working, written } from "./page.ts";
import { browser } from "./plugin.ts";
import { blocked, riskOf, siteOf } from "./rules.ts";

/** Where Pi Roam's vault has the key: one row, or none. */
const Tokens = browser.table("tokens", { version: 1, columns: { slot: str(), thing: ThingId, token: str() }, key: ["slot"] });
/** What all names at Kernel from here begin with: another Pi Roam may have the same account. */
const Install = browser.table("install", { version: 1, columns: { slot: str(), id: str() }, key: ["slot"] });
/** A person's one browser. `width` and `height` are for the next one, `wide` and `high` what this one has. `proxy`: Kernel's id of the person's own, and `through` where that is, "" for none. `browser`: Kernel's id, "" for none; `asked`: one of this name was asked for, whether or not an answer came. */
const Browsers = browser.table("browsers", {
	version: 1,
	columns: {
		person: PersonId, browser: str(), name: str(), asked: bool(), phase: str<"none" | "opening" | "open" | "saving">(),
		kept: bool(), unsaved: bool(), front: int(), next: int(), width: int(), height: int(), wide: int(), high: int(), proxy: str(), through: str(), bare: bool(),
	},
	key: ["person"],
});
/** `moves`: as JSON, only while they are done; `work`, too: how far they are, "" before the first. `turn`: how often somebody else had it. `target`: Chrome's name of it, "" until it is there. `executor`: the process at Kernel that has it, "" for the one they share. `hidden`: the document a person typed in. */
const Tabs = browser.table("tabs", {
	version: 1,
	columns: {
		person: PersonId, tab: int(), session: str(), target: str(), opener: int(), executor: str(), url: str(), title: str(), who: str<Who>(), why: str(), login: bool(),
		doing: str<"" | "open" | "read" | "act" | "look">(), words: str(), moves: str(), work: str(), turn: int(), rev: int(), hidden: str(), dialog: str(),
	},
	key: ["person", "tab"],
});
const Rules = browser.table("rules", { version: 1, columns: { person: PersonId, site: str(), rule: str<"always" | "never">() }, key: ["person", "site"] });
/** `kept`: nobody waits for the answer any more, and it is still wanted. `key`: what exactly it is about, so that the same is not asked twice. */
const Asks = browser.table("asks", {
	version: 1,
	columns: { ask: str(), person: PersonId, kind: str<Ask["kind"]>(), session: str(), tab: int(), site: str(), words: str(), why: str(), grave: bool(), until: int(), kept: bool(), key: str() },
	key: ["ask"],
});
const Pasts = browser.table("pasts", { version: 1, columns: { id: str(), person: PersonId, at: int(), session: str(), site: str(), what: str<"open" | "press">(), words: str() }, key: ["id"] });
/** Of browsers that are closed, in millionths of a dollar, by month. */
const Spent = browser.table("spent", { version: 1, columns: { month: str(), micros: int() }, key: ["month"] });
const SLOT = "one";

const seconds = (name: string, usual: number) => Number(process.env[name] ?? usual) * 1000;
/** In ms: how long an agent waits for an answer, and for the person to do something; how long a question is kept after that; how long a yes given then is good. In s: a picture's address, and one that drives the browser, which nobody can take back. */
const ASKS = seconds("BROWSER_ASKS", 600), WAITS = seconds("BROWSER_WAITS", 600), KEEPS = 7 * 24 * 3_600_000, GRANTS = 3_600_000, VIEW = 600, DRIVES = 300;
/** Kernel has eight processes with tabs of their own for each browser; and more would confuse everybody. */
const MOST = 5, PASTS = 200;

const P = { person: PersonId }, One = { ...P, tab: int() };
const TabRow = obj({ tab: int(), session: str(), url: str(), title: str(), who: str<Who>(), why: str(), login: bool(), doing: oneOf("", "open", "read", "act", "look"), words: str(), moves: str(), work: str(), turn: int(), dialog: str() });
export const Keeper = browser.local("keeper", {
	version: 1,
	params: {},
	members: {
		status: obj({ from: oneOf("none", "person", "environment"), logins: int({ min: 0 }) }),
		browsers: queries(obj({ phase: oneOf("none", "opening", "open", "saving"), kept: bool(), unsaved: bool(), front: int(), wide: int(), high: int(), through: str(), bare: bool() }), { of: obj(P) }),
		tabs: queries(TabRow, { of: obj(P) }),
		asks: queries(obj({ ask: str(), kind: oneOf("site", "press", "logins"), session: str(), tab: int(), site: str(), words: str(), why: str(), grave: bool(), until: int(), kept: bool() }), { of: obj(P) }),
		rules: queries(obj({ site: str(), rule: oneOf("always", "never") }), { of: obj(P) }),
		pasts: queries(obj({ at: int(), session: str(), site: str(), what: oneOf("open", "press"), words: str() }), { of: obj(P) }),
		check: method(undefined, oneOf("none", "works", "refused", "unreachable")),
		keepKey: method(obj({ key: str(), anyway: opt(bool()) })),
		removeKey: method(obj({ anyway: opt(bool()) })),
		spent: method(undefined, obj({ month: str(), dollars: num() })),
		size: method(obj({ ...P, width: int(), height: int() })),
		resize: method(obj({ ...P, width: int(), height: int() })),
		route: method(obj({ ...P, to: union([obj({ protocol: oneOf("http", "https"), host: str(), port: int(), username: opt(str()), password: opt(str()) }), nul()]) })),
		mine: method(obj({ ...P, url: str() }), obj({ tab: int(), net: str() })),
		does: method(obj({ ...One, what: oneOf("go", "back", "forward", "reload", "front"), url: opt(str()) }), obj({ net: str() })),
		refresh: method(obj(P)),
		view: method(obj({ ...P, control: bool(), tab: opt(int()), turn: opt(int()) }), obj({ url: str(), until: EpochMs })),
		take: method(obj(One), obj({ turn: int() })),
		giveBack: method(obj({ ...One, note: str(), keep: bool() }), obj({ heard: bool() })),
		share: method(obj({ ...One, session: WorkspaceId })),
		unshare: method(obj(One)),
		shut: method(obj(One)),
		answer: method(obj({ ...P, ask: str(), said: Said }), obj({ heard: bool() })),
		quit: method(obj({ ...P, keep: bool() })),
		forgetLogins: method(obj(P)),
		rule: method(obj({ ...P, site: str(), rule: union([oneOf("always", "never"), nul()]) })),
		/** For an agent: its session is known, whose browser that is asked here. */
		listed: method(obj({ session: WorkspaceId }), obj({ why: Why, tabs: arr(obj({ tab: int(), title: str(), url: str(), who: str<Who>() })) })),
		open: method(obj({ session: WorkspaceId, url: str(), why: str(), tab: opt(int()) }), Answer),
		read: method(obj({ session: WorkspaceId, tab: int(), part: opt(int()), find: opt(str()) }), Answer),
		act: method(obj({ session: WorkspaceId, tab: int(), rev: int(), steps: arr(Step) }), Answer),
		look: method(obj({ session: WorkspaceId, tab: int() }), obj({ why: Why, data: str() })),
		handoff: method(obj({ session: WorkspaceId, tab: int(), why: str(), login: bool() }), Answer),
		drop: method(obj({ session: WorkspaceId, tab: int() }), obj({ why: Why })),
		sessionGone: method(obj({ session: WorkspaceId })),
		personsGone: method(obj({ persons: arr(PersonId) })),
	},
});

const no = (code: string, message: string) => new PluginError(browser.id(code), `browser: ${message}`);
const NONE: Answer = { why: "", tab: 0, rev: 0, url: "", title: "", text: "", changes: false, part: 1, parts: 1, said: [], note: "", done: 0 };
/** Why an agent's work ends here, with what it may see all the same. */
class Stop extends Error {
	readonly why: Why;
	readonly answer: Partial<Answer>;
	constructor(why: Why, answer: Partial<Answer> = {}) {
		super(why);
		[this.why, this.answer] = [why, answer];
	}
}
/** The same to a person, whose methods say it with a code. */
const CODES: Partial<Record<Why, string>> = { off: "unreachable", gone: "gone", blocked: "blocked", full: "full", unknown: "unreachable" };

type Row = {
	person: PersonId; tab: number; session: string; target: string; opener: number; executor: string; url: string; title: string; who: Who; why: string; login: boolean;
	doing: "" | "open" | "read" | "act" | "look"; words: string; moves: string; work: string; turn: number; rev: number; hidden: string; dialog: string;
};
type Own = { person: PersonId; browser: string; name: string; asked: boolean; phase: "none" | "opening" | "open" | "saving"; kept: boolean; unsaved: boolean; front: number; next: number; width: number; height: number; wide: number; high: number; proxy: string; through: string; bare: boolean };
type Read = { rev: number; text: Text; parts: string[]; view: Seen["view"] };

export function serveKeeper(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Keeper, (_params, self) => {
		const tokens = self.table(Tokens), install = self.table(Install), browsers = self.table(Browsers), tabs = self.table(Tabs), rules = self.table(Rules), asks = self.table(Asks), pasts = self.table(Pasts), spent = self.table(Spent);
		const secrets = self.get(Secrets, {}), account = self.get(OneThing, { kind: Account.name }), runtime = self.registry(ServerRuntime), router = self.registry(Http);
		// The tests' own way in, and a server's that is set up without anybody.
		const environment = () => process.env.KERNEL_API_KEY ?? "";
		const kept = self.query(tokens, query(Tokens).where((row) => eq(row.slot, SLOT)), 1);
		const logins = self.query(browsers, query(Browsers).where((row) => eq(row.kept, true)), 10_000);

		// Its own, not a caller's: what was begun goes on when a phone is put away or an agent is stopped.
		let own: (context: Context) => void = () => {};
		const live = new Promise<Context>((resolve) => void (own = resolve));
		const tx = async <T>(work: Parameters<typeof self.tx<T>>[0]): Promise<T> => self.tx(work, await live);
		const root = async <T>(work: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => runtime.value.host.root(work, await live);
		const later = (work: Promise<unknown>) => void work.catch(() => {});

		// One after another for each name.
		const turns = new Map<string, Promise<unknown>>();
		const inTurn = <T>(of: string, run: () => Promise<T>): Promise<T> => {
			const next = (turns.get(of) ?? Promise.resolve()).then(run, run);
			turns.set(of, next);
			void next.catch(() => {}).then(() => turns.get(of) === next && turns.delete(of));
			return next;
		};

		// The key.
		const tokenNow = async () => {
			const row = await tx((tx) => tx.get(tokens, { slot: SLOT }));
			return row === undefined ? undefined : { thing: row.thing, token: row.token };
		};
		const of = (key: string) => new Kernel(key, process.env.KERNEL_API_URL);
		const kernelNow = async (): Promise<Kernel | undefined> => {
			const row = await tokenNow();
			if (row !== undefined) return withSecret(secrets, row, (value) => of(Buffer.from(value).toString()), await live);
			return environment() === "" ? undefined : of(environment());
		};
		const kernel = async (): Promise<Kernel> => {
			const found = await kernelNow();
			if (found === undefined) throw no("no-key", "this Pi has no Kernel key");
			return found;
		};

		// The rows.
		const browserOf = (person: PersonId): Promise<Own | undefined> => tx((tx) => tx.get(browsers, { person }) as Promise<Own | undefined>);
		const tabOf = (person: PersonId, tab: number): Promise<Row | undefined> => tx((tx) => tx.get(tabs, { person, tab }) as Promise<Row | undefined>);
		const tabsOf = (person: PersonId): Promise<Row[]> => tx(async (tx) => {
			const all: Row[] = [];
			for await (const row of tx.rows(tabs, query(Tabs).where((row) => eq(row.person, person)))) all.push(row as Row);
			return all;
		});
		const change = (person: PersonId, to: Partial<Omit<Own, "person">>) => tx(async (tx) => {
			if ((await tx.get(browsers, { person })) !== undefined) return void tx.update(browsers, { person }, to);
			tx.put(browsers, { person, browser: "", name: "", asked: false, phase: "none", kept: false, unsaved: false, front: 0, next: 1, width: 390, height: 844, wide: 0, high: 0, proxy: "", through: "", bare: false, ...to });
		});
		const alter = (person: PersonId, tab: number, to: Partial<Omit<Row, "person" | "tab">>) => tx(async (tx) => {
			const row = await tx.get(tabs, { person, tab });
			if (row !== undefined) tx.update(tabs, { person, tab }, { ...to, ...(to.who === undefined || to.who === row.who ? {} : { turn: row.turn + 1 }) });
		});
		const putTab = (person: PersonId, row: Partial<Row>): Promise<Row> => tx(async (tx) => {
			const { next } = (await tx.get(browsers, { person }))!;
			const made: Row = { person, tab: next, session: "", target: "", opener: 0, executor: "", url: "", title: "", who: "person", why: "", login: false, doing: "", words: "", moves: "", work: "", turn: 0, rev: 0, hidden: "", dialog: "", ...row };
			tx.update(browsers, { person }, { next: next + 1 });
			tx.put(tabs, made);
			return made;
		});
		const remember = (row: { person: PersonId; session: string }, site: string, what: "open" | "press", words: string) => tx(async (tx) => {
			tx.put(pasts, { id: randomUUID(), person: row.person, at: Date.now(), session: row.session, site, what, words: words.slice(0, 300) });
			let count = 0;
			const old: string[] = [];
			for await (const { id } of tx.rows(pasts, query(Pasts).where((one) => eq(one.person, row.person)).orderBy((one) => one.at, "desc"))) if ((count += 1) > PASTS) old.push(id);
			for (const id of old) tx.delete(pasts, { id });
		});

		// What only this process knows. After a restart a page is read again, and what was allowed for a while is asked again.
		const reads = new Map<string, Read>(), runs = new Map<string, { stop: AbortController; browser: string; executor: string }>();
		const allowed = new Map<string, { once: Set<string>; free: Set<string>; grants: Map<string, number> }>();
		const waiting = new Map<string, Set<(how: { note: string } | Why) => void>>(), questions = new Map<string, { person: PersonId; tab: number; kind: Ask["kind"]; grave: boolean; tell: (said: Said | "silent" | "taken") => void }>();
		/** Tabs that a person is just taking: nothing new begins there. And until when a person has a picture. */
		const taking = new Set<string>(), pictures = new Map<string, number>();
		const at = (person: string, tab: number) => `${person} ${tab}`;
		const mayBe = (session: string) => {
			const there = allowed.get(session) ?? { once: new Set<string>(), free: new Set<string>(), grants: new Map<string, number>() };
			allowed.set(session, there);
			return there;
		};
		const wakes = (person: string, tab: number, how: { note: string } | Why): boolean => {
			const all = waiting.get(at(person, tab));
			waiting.delete(at(person, tab));
			for (const one of all ?? []) one(how);
			return (all?.size ?? 0) > 0;
		};
		const withdraw = (person: string, tab?: number) => {
			for (const one of questions.values()) if (one.person === person && (tab === undefined || one.tab === tab)) one.tell("taken");
			// A site can still be allowed without the tab, or the browser.
			later(tx(async (tx) => void tx.deleteWhere(asks, (row) => and(eq(row.person, person as PersonId), eq(row.kept, true), not(eq(row.kind, "site")), ...(tab === undefined ? [] : [eq(row.tab, tab)])))));
		};

		// While the sign-ins are kept the browser starts anew: nothing goes on then, and nothing begins.
		const saving = new Map<string, Promise<unknown>>(), busy = new Map<string, Set<Promise<unknown>>>();
		const steady = async <T>(person: string, run: () => Promise<T>): Promise<T> => {
			while (saving.has(person)) await saving.get(person)!.catch(() => {});
			const all = busy.get(person) ?? new Set();
			busy.set(person, all);
			const work = run();
			all.add(work);
			return work.finally(() => all.delete(work));
		};

		/** The browser is gone from Kernel, and its tabs with it. */
		const vanished = async (person: PersonId, id: string) => {
			if ((await browserOf(person))?.browser !== id) return;
			const lost = await tabsOf(person);
			await tx(async (tx) => {
				tx.deleteWhere(tabs, (row) => eq(row.person, person));
				tx.update(browsers, { person }, { browser: "", asked: false, phase: "none", front: 0, unsaved: false });
			});
			for (const { tab, session } of lost) {
				reads.delete(at(person, tab));
				wakes(person, tab, "gone");
				allowed.delete(session);
			}
			withdraw(person);
		};
		/** Kernel's faults in this plugin's words. `acts`: what was asked may have been done. */
		const understood = async <T>(person: PersonId, id: string, acts: boolean, work: Promise<T>): Promise<T> => {
			try {
				return await work;
			} catch (error) {
				if (absent(error)) {
					await vanished(person, id);
					throw new Stop("gone");
				}
				if (crowded(error)) throw new Stop("full");
				if (refused(error)) throw new Stop("off");
				if (error instanceof Unanswered) throw new Stop(acts && !error.unsent ? "unknown" : "off");
				if (error instanceof Broke) throw new Stop(acts ? "unknown" : "failed");
				if (error instanceof KernelError) throw new Stop(acts && error.status >= 500 ? "unknown" : "off");
				throw error;
			}
		};
		/** The person's browser, made if there is none. */
		const opened = (person: PersonId): Promise<string> => inTurn(`${person} browser`, async () => {
			const before = await browserOf(person);
			if (before !== undefined && before.browser !== "") return before.browser;
			const service = await kernel(), prefix = await prefixNow();
			// Cut off while one was made: that one, if it was, and never a second.
			let id = before?.asked === true ? await understood(person, "", false, service.find(before.name)) : undefined;
			if (id === undefined) {
				const name = `${prefix}${randomBytes(6).toString("hex")}`, size = { width: before?.width ?? 390, height: before?.height ?? 844, proxy: before?.proxy ?? "" };
				await change(person, { name, asked: true, phase: "opening", wide: size.width, high: size.height });
				const profile = before?.kept === true ? { profile: await profileOf(person) } : {};
				try {
					id = await service.open(name, { ...size, ...profile }).catch(async (error) => {
						// Deleted at Kernel by hand.
						if (error instanceof KernelError && (error.status === 400 || error.status === 404) && before?.kept === true && !(await service.hasProfile(profile.profile!))) {
							await change(person, { kept: false });
							return service.open(name, size);
						}
						if (!(error instanceof Unanswered) || error.unsent) throw error;
						const made = await service.find(name);
						if (made === undefined) throw error;
						return made;
					});
				} catch (error) {
					// Without an answer it may still come to be: then the next one finds it by its name.
					await change(person, { phase: "none", ...(error instanceof Unanswered && !error.unsent ? {} : { asked: false }) });
					return understood(person, "", false, Promise.reject(error));
				}
			}
			await change(person, { browser: id, phase: "open", unsaved: false, front: 0, bare: false });
			later(bares(person, service, id));
			return id;
		});
		/** Nobody waits for it: until it is done, the app draws no arrow of its own. */
		const bares = async (person: PersonId, service: Kernel, id: string) => {
			await service.bare(id);
			if ((await browserOf(person))?.browser === id) await change(person, { bare: true });
		};
		const prefixNow = () => tx(async (tx) => {
			const row = await tx.get(install, { slot: SLOT }), id = row?.id ?? randomBytes(4).toString("hex");
			if (row === undefined) tx.put(install, { slot: SLOT, id });
			return `roam-${id}-`;
		});
		const profileOf = async (person: PersonId) => `${await prefixNow()}${createHash("sha256").update(person).digest("hex").slice(0, 16)}`;

		/** What Kernel says it cost goes to its month, and the browser away. */
		const closed = (person: PersonId): Promise<void> => inTurn(`${person} browser`, async () => {
			const now = await browserOf(person);
			if (now === undefined || now.browser === "") return;
			const service = await kernelNow();
			if (service !== undefined) {
				const micros = await service.cost(now.browser).catch(() => 0), month = new Date().toISOString().slice(0, 7);
				await understood(person, now.browser, false, service.close(now.browser)).catch((error) => {
					if (!(error instanceof Stop) || error.why !== "gone") throw error;
				});
				await tx(async (tx) => {
					const row = await tx.get(spent, { month });
					if (row === undefined) tx.put(spent, { month, micros });
					else tx.update(spent, { month }, { micros: row.micros + micros });
				});
			}
			await vanished(person, now.browser);
		});
		/** After the last tab nobody needs it. The person is asked first, where a sign-in would be lost. */
		const emptied = async (person: PersonId): Promise<void> => {
			const now = await browserOf(person);
			if (now === undefined || now.browser === "" || (await tabsOf(person)).length > 0) return;
			if (now.unsaved) {
				const said = await asked({ person, kind: "logins", session: "", tab: 0, site: "", words: [], why: "", grave: false, key: "" });
				// It waits with the question: asleep it costs nothing, and the sign-in is still there.
				if (said === "silent") return;
				if (said === "once") await save(person).catch(() => {});
			}
			if ((await tabsOf(person)).length === 0) await closed(person);
		};

		/** Brings the rows in line with the tabs there are. Whoever's tab opened another has that too. */
		const adopt = async (person: PersonId, places: readonly Place[]): Promise<void> => {
			const extra = await tx(async (tx) => {
				const rows: Row[] = [], extra: string[] = [];
				for await (const row of tx.rows(tabs, query(Tabs).where((row) => eq(row.person, person)))) rows.push(row as Row);
				const mine = (await tx.get(browsers, { person }))!;
				let { next } = mine;
				// One that is being opened has no name here yet: it must not be taken for somebody else's.
				const coming = rows.some(({ target }) => target === "");
				for (const place of places) {
					const row = rows.find(({ target }) => target === place.target);
					if (row !== undefined) {
						if (row.url !== place.url || row.title !== place.title) tx.update(tabs, { person, tab: row.tab }, { url: place.url, title: place.title });
						continue;
					}
					const from = place.opener === "" ? undefined : rows.find(({ target }) => target === place.opener);
					if (from === undefined && (coming || siteOf(place.url) === "")) continue;
					const agents = from !== undefined && from.session !== "" && from.who === "agent";
					if (agents && rows.length >= MOST) {
						extra.push(place.target);
						continue;
					}
					const made: Row = { person, tab: next, session: agents ? from.session : "", target: place.target, opener: from?.tab ?? 0, executor: "", url: place.url, title: place.title, who: agents ? "agent" : "person", why: "", login: false, doing: "", words: "", moves: "", work: "", turn: 0, rev: 0, hidden: "", dialog: "" };
					next += 1;
					rows.push(made);
					tx.put(tabs, made);
				}
				for (const { target, tab } of rows) if (target !== "" && !places.some((place) => place.target === target)) {
					tx.delete(tabs, { person, tab });
					if (mine.front === tab) tx.update(browsers, { person }, { front: 0 });
					queueMicrotask(() => (reads.delete(at(person, tab)), wakes(person, tab, "gone")));
				}
				if (next !== mine.next) tx.update(browsers, { person }, { next });
				return extra;
			});
			for (const target of extra) later(errand(person, { do: "shut", target }));
		};
		/** Something the shared process does, and no agent asked for. */
		const errand = async (person: PersonId, what: Chore): Promise<Chored> => steady(person, async () => {
			const id = (await browserOf(person))?.browser ?? "";
			if (id === "") throw new Stop("gone");
			return understood(person, id, false, (await kernel()).run(id, chore(what), { executor: "", seconds: 40 }));
		});
		const front = async (person: PersonId, row: Pick<Row, "tab" | "target">) => {
			await errand(person, { do: "front", target: row.target });
			await change(person, { front: row.tab });
		};

		/** Keeps the sign-ins, for which Kernel starts the browser anew. Its tabs may have other names after that. */
		const save = async (person: PersonId): Promise<void> => {
			while (saving.has(person)) await saving.get(person)!.catch(() => {});
			let done = () => {};
			saving.set(person, new Promise<void>((resolve) => void (done = resolve)));
			try {
				await Promise.allSettled([...(busy.get(person) ?? [])]);
				const now = await browserOf(person), service = await kernel();
				if (now === undefined || now.browser === "") throw new Stop("gone");
				const id = now.browser, look = async (): Promise<Place[]> => (await service.run(id, chore({ do: "places" }), { executor: "", seconds: 40 })).places;
				await understood(person, id, false, (async () => {
					await adopt(person, await look());
					await change(person, { phase: "saving" });
					const rows = await tabsOf(person), before = await look();
					let fault: unknown;
					await service.save(id, await profileOf(person)).then(() => change(person, { kept: true, unsaved: false }), (error) => (fault = error));
					// Its own tab a process has no more: from now on the shared one looks after them.
					await Promise.all(rows.filter(({ executor }) => executor !== "").map(({ executor }) => service.stop(id, executor).catch(() => {})));
					const after = await look(), same = claimed(rows, before, after);
					await tx(async (tx) => {
						for (const row of rows) {
							const place = same.get(row.tab);
							if (place === undefined) tx.delete(tabs, { person, tab: row.tab });
							else tx.update(tabs, { person, tab: row.tab }, { target: place.target, url: place.url, title: place.title, executor: "", turn: row.turn + 1, rev: row.rev + 1, hidden: "", dialog: "" });
						}
					});
					for (const { tab } of rows) {
						reads.delete(at(person, tab));
						if (same.get(tab) === undefined) wakes(person, tab, "gone");
					}
					later(bares(person, service, id));
					const shown = same.get(now.front);
					if (shown !== undefined) await service.run(id, chore({ do: "front", target: shown.target }), { executor: "", seconds: 20 }).catch(() => {});
					if (fault !== undefined) throw fault;
				})());
			} finally {
				if ((await browserOf(person))?.phase === "saving") await change(person, { phase: "open" });
				saving.delete(person);
				done();
			}
		};

		/** Asks the person, on their phone; nobody else's word counts, an agent's least of all. */
		const asked = async (what: Omit<Ask, "ask" | "until" | "kept"> & { person: PersonId; key: string }, ends?: AbortSignal): Promise<Said | "silent" | "taken"> => {
			const { words, ...rest } = what, until = Date.now() + ASKS;
			// Asked before, when nobody was there: the same question again, and not a second one.
			const ask = await tx(async (tx) => {
				let same: string | undefined;
				for await (const row of tx.rows(asks, query(Asks).where((row) => and(eq(row.person, what.person), eq(row.kept, true))))) {
					if (row.kind === what.kind && row.session === what.session && row.site === what.site && row.key === what.key) same = row.ask;
					else if (row.until < Date.now()) tx.delete(asks, { ask: row.ask });
				}
				const id = same ?? randomUUID();
				if (same !== undefined) tx.delete(asks, { ask: id });
				tx.put(asks, { ask: id, ...rest, words: JSON.stringify(words), until, kept: false });
				return id;
			});
			let clock: ReturnType<typeof setTimeout> | undefined, gone = () => {}, how: Said | "silent" | "taken" = "silent";
			try {
				how = await new Promise<Said | "silent" | "taken">((resolve) => {
					// Whoever answers from here on finds nobody waiting.
					const tell = (said: Said | "silent" | "taken") => (questions.delete(ask), resolve(said));
					questions.set(ask, { person: what.person, tab: what.tab, kind: what.kind, grave: what.grave, tell });
					clock = setTimeout(() => tell("silent"), ASKS);
					gone = () => tell("silent");
					if (ends?.aborted === true) gone();
					ends?.addEventListener("abort", gone, { once: true });
				});
				return how;
			} finally {
				clearTimeout(clock);
				ends?.removeEventListener("abort", gone);
				await tx(async (tx) => {
					if ((await tx.get(asks, { ask })) === undefined) return;
					// Stopped by the person: they don't want it any more.
					if (how !== "silent" || ends?.aborted === true) tx.delete(asks, { ask });
					// The page of a site that wasn't allowed is left, so its question hangs on no tab.
					else tx.update(asks, { ask }, { kept: true, until: Date.now() + KEEPS, ...(what.kind === "site" ? { tab: 0 } : {}) });
				});
			}
		};
		const said = (answer: Said | "silent" | "taken") => {
			if (answer === "silent" || answer === "taken") throw new Stop(answer);
			if (answer === "no" || answer === "never") throw new Stop("denied");
			return answer;
		};
		/** Whether a session's agents may be on a site, asked if nobody ever said. */
		const permit = async (person: PersonId, session: string, tab: number, url: string, why: string, ends?: AbortSignal): Promise<void> => {
			if (blocked(url, [...router.value.hosts])) throw new Stop("blocked");
			const site = siteOf(url), rule = (await tx((tx) => tx.get(rules, { person, site })))?.rule;
			if (rule === "never") throw new Stop("denied");
			if (rule === "always" || mayBe(session).once.has(site)) return;
			const answer = await asked({ person, kind: "site", session, tab, site, words: [], why: why.slice(0, 300), grave: false, key: "" }, ends);
			if (answer === "always" || answer === "never") await tx(async (tx) => void tx.put(rules, { person, site, rule: answer }));
			said(answer);
			mayBe(session).once.add(site);
		};

		/** Whose browser a session's agents may use: the one person's who writes there. Whoever else could would act with that person's sign-ins. */
		const whose = (session: WorkspaceId): Promise<PersonId> => root(async (ctx) => {
			if ((await kernelNow()) === undefined) throw new Stop("off");
			const everybody = await until((await ctx.get(RolePersons, { workspace: "" as WorkspaceId })).persons, () => true, ctx), writers: PersonId[] = [];
			for (const person of everybody) {
				const key = callerKey({ kind: "person", person, name: "" } as unknown as PiRoamPrincipal), access = await until((await ctx.get(SessionAccess, { session, callerKey: key } as never)).answer, () => true, ctx);
				if (access?.ticks.includes("send") === true) writers.push(person as PersonId);
			}
			if (writers.length !== 1) throw new Stop("shared");
			return writers[0]!;
		});
		/** What an agent asked for, with its answer whatever comes of it. */
		const forAgent = async (session: WorkspaceId, tab: number, work: (person: PersonId) => Promise<Answer>): Promise<Answer> => {
			try {
				return await work(await whose(session));
			} catch (error) {
				if (error instanceof Stop) return { ...NONE, tab, ...error.answer, why: error.why };
				if (error instanceof PluginError) return { ...NONE, tab, why: "off" };
				throw error;
			}
		};
		/** An agent's turn in a tab of its session, as long as the person doesn't have it. */
		const inTab = <T>(person: PersonId, session: string, tab: number, doing: Row["doing"], words: string, work: (row: Row) => Promise<T>): Promise<T> => inTurn(at(person, tab), async () => {
			const row = await tabOf(person, tab);
			if (row === undefined || row.session !== session) throw new Stop("gone");
			if (row.who !== "agent") throw new Stop("person");
			await alter(person, tab, { doing, words: words.slice(0, 200) });
			try {
				return await work(row);
			} finally {
				await alter(person, tab, { doing: "", words: "", moves: "" });
			}
		});
		/** Runs a program in an agent's tab. The person may take it at any time: then this ends at once, and nothing of it is told. */
		const run = async (row: Row, code: string, acts: boolean): Promise<any> => steady(row.person, async () => {
			const { person, tab } = row, key = at(person, tab), service = await kernel(), stop = new AbortController(), mine = { stop, browser: "", executor: "" };
			// Before it is looked at whose the tab is: who takes it from here on ends this.
			runs.set(key, mine);
			const now = await tabOf(person, tab), id = (await browserOf(person))?.browser ?? "";
			[mine.browser, mine.executor] = [id, now?.executor ?? ""];
			if (now === undefined || id === "" || now.who !== "agent" || stop.signal.aborted || taking.has(key)) {
				if (runs.get(key) === mine) runs.delete(key);
				throw new Stop(now === undefined || id === "" ? "gone" : "taken");
			}
			try {
				return await understood(person, id, acts, service.run(id, code, { executor: now.executor, seconds: 90, ends: stop.signal }));
			} catch (error) {
				if (stop.signal.aborted || taking.has(key)) throw new Stop("taken");
				throw error;
			} finally {
				if (runs.get(key) === mine) runs.delete(key);
			}
		});
		const away = async (row: Row) => {
			reads.delete(at(row.person, row.tab));
			await run(row, chore({ do: "go", target: (await tabOf(row.person, row.tab))?.target ?? row.target, url: "about:blank" }), false).catch(() => {});
			await alter(row.person, row.tab, { url: "about:blank", title: "" });
		};
		/** Follows what the program that does an agent's steps writes of them. */
		const hears = async (person: PersonId, file: string, ends: AbortSignal, tell: (now: Partial<Work>) => Promise<void>) => {
			const id = (await browserOf(person))?.browser ?? "", service = await kernel();
			for (let had = 0; !ends.aborted;) {
				const all = await service.more(id, file, had, ends), last = all.slice(0, all.lastIndexOf("\n") + 1).trimEnd().split("\n").at(-1) ?? "";
				if (last === "" || ends.aborted) continue;
				had = Buffer.byteLength(all);
				const [step = 0, done = 0, x = 0, y = 0, width = 0, height = 0] = JSON.parse(last) as number[];
				await tell({ step, done, box: width > 0 ? { x, y, width, height } : undefined });
			}
		};
		/** Works in an agent's tab, and tells what is there then: only of a site it may be on. */
		const load = async (row: Row, what: Pick<Asked, "url" | "steps" | "site" | "tell">, ends?: AbortSignal, over?: (done: Done) => Promise<void>): Promise<Answer> => {
			const { person, session, tab } = row, key = at(person, tab), acts = what.steps !== undefined;
			const now = (await tabOf(person, tab)) ?? row, shown = (await browserOf(person))?.front ?? 0, there = shown === 0 ? undefined : await tabOf(person, shown);
			// Until it is read again nothing that was read counts.
			const before = reads.get(key)?.text;
			reads.delete(key);
			const done: Done = await run(now, working({ target: now.target, hidden: now.hidden, front: there?.target ?? "", ...what }), acts);
			await over?.(done);
			if (done.seen !== undefined) await alter(person, tab, { target: done.seen.target, url: done.seen.url, title: done.seen.title });
			await adopt(person, done.places);
			const after = await tabOf(person, tab);
			if (done.gone === true || after === undefined) throw new Stop("gone");
			if (after.who !== "agent") throw new Stop("taken");
			if (done.dialog !== "") {
				await alter(person, tab, { dialog: done.dialog });
				throw new Stop("dialog", { said: [...done.said, done.dialog], done: done.done });
			}
			if (done.net !== undefined && (done.net === "download" || siteOf(done.seen?.url ?? "") === "")) throw new Stop("network", { text: done.net });
			const { seen } = done;
			if (seen === undefined) throw new Stop("failed");
			if (siteOf(seen.url) !== "" || !/^about:(blank|srcdoc)$/.test(seen.url)) await permit(person, session, tab, seen.url, "", ends).catch(async (error) => {
				// Not left standing there: the next thing it reads or presses would be on that site.
				if (error instanceof Stop && error.why !== "taken") await away(after);
				throw error;
			});
			const last = await tabOf(person, tab);
			if (last === undefined) throw new Stop("gone");
			if (last.who !== "agent") throw new Stop("taken");
			if (there === undefined) later(front(person, last));
			const text = written(seen, before), read: Read = { rev: last.rev + 1, text, parts: parted(text.lines), view: seen.view }, news = acts ? changed(before, text) : undefined;
			reads.set(key, read);
			await alter(person, tab, { rev: read.rev, hidden: last.hidden === "?" || seen.doc === last.hidden ? seen.doc : "" });
			const why = ({ gone: "gone", secret: "secret", left: "left", late: "late", timeout: "failed", failed: "failed" } as Record<string, Why>)[done.why] ?? "";
			const answer = { ...told(last, read, 1), ...(news === undefined ? {} : { text: news, changes: true }), said: done.said, done: done.done };
			if (why !== "") throw new Stop(why, answer);
			return answer;
		};
		const told = (row: Row, read: Read, part: number): Answer => ({ ...NONE, tab: row.tab, rev: read.rev, url: row.url, title: row.title, text: read.parts[part - 1] ?? "", part, parts: read.parts.length });

		/** A tab's end, whoever wants it. */
		const shut = async (row: Row): Promise<void> => {
			const { person, tab } = row, id = (await browserOf(person))?.browser ?? "";
			withdraw(person, tab);
			if (id !== "") {
				// Its own process takes its tab with it, also one that never came to have a name here.
				const work = row.executor !== "" ? kernel().then((service) => understood(person, id, false, service.stop(id, row.executor, true))) : row.target === "" ? undefined : errand(person, { do: "shut", target: row.target });
				await work?.catch((error) => {
					if (!(error instanceof Stop) || error.why !== "gone") throw error;
				});
			}
			await tx(async (tx) => {
				tx.delete(tabs, { person, tab });
				if ((await tx.get(browsers, { person }))?.front === tab) tx.update(browsers, { person }, { front: 0 });
			});
			reads.delete(at(person, tab));
			wakes(person, tab, "gone");
			if (row.session !== "" && !(await tabsOf(person)).some(({ session }) => session === row.session)) allowed.delete(row.session);
			later(emptied(person));
		};
		/**
		 * From now on no agent does or learns anything there. What it was doing has ended before the tab is the person's; where
		 * Kernel doesn't say so it stays the agent's, unless it is to go anyway (`goes`).
		 */
		const taken = async (person: PersonId, tab: number, to: Partial<Row>, goes = false): Promise<void> => {
			const key = at(person, tab);
			taking.add(key);
			try {
				const now = runs.get(key);
				if (now !== undefined && now.browser !== "") {
					const stopped = await kernel().then((service) => service.stop(now.browser, now.executor)).then(() => true, () => false);
					if (!stopped && !goes) throw new Stop("off");
				}
				now?.stop.abort();
				// Its process is ended and its tab stays: another of that name would open one more.
				await alter(person, tab, { who: "person", ...to, ...(now === undefined ? {} : { executor: "" }) });
				withdraw(person, tab);
				reads.delete(key);
			} finally {
				taking.delete(key);
			}
		};
		const fresh = async (person: PersonId, session: string, make: () => Promise<Partial<Row>>): Promise<Row> => inTurn(`${person} new`, async () => {
			if ((await tabsOf(person)).length >= MOST) throw new Stop("full");
			await opened(person);
			await tx(async (tx) => void tx.deleteWhere(asks, (row) => and(eq(row.person, person), eq(row.kept, true), eq(row.kind, "logins"))));
			const row = await putTab(person, { session, ...(await make()) });
			return row;
		});

		/** For a person: the same faults, as codes. */
		const forPerson = async <T>(work: () => Promise<T>): Promise<T> => {
			try {
				return await work();
			} catch (error) {
				if (!(error instanceof Stop)) throw error;
				throw no(CODES[error.why] ?? "not-now", error.why);
			}
		};
		const hers = async (person: PersonId, tab: number, who?: Who): Promise<Row> => {
			const row = await tabOf(person, tab);
			if (row === undefined) throw new Stop("gone");
			if (who !== undefined && row.who !== who) throw no("not-now", "this tab is an agent's right now");
			return row;
		};
		const address = (typed: string): string => {
			const text = typed.trim(), url = /^[a-z][a-z\d+.-]*:/i.test(text) && !/^[\w.-]+:\d+(\/|$)/.test(text) ? text : `https://${text}`;
			if (blocked(url, [...router.value.hosts])) throw new Stop("blocked");
			return new URL(url).href;
		};

		self.open(async (ctx) => {
			own(ctx);
			// What a restart in the middle of a change left in the vault.
			const row = await tokenNow();
			if (row !== undefined) await secrets.keepOnly({ thing: row.thing, tokens: [row.token] }, ctx);
			// Whoever asked, waited or worked stopped with the server before.
			await tx(async (tx) => {
				tx.deleteWhere(asks, (row) => eq(row.kept, false));
				const some: Row[] = [], all: Own[] = [];
				for await (const row of tx.rows(tabs, query(Tabs))) some.push(row as Row);
				for await (const row of tx.rows(browsers, query(Browsers))) all.push(row as Own);
				for (const { person, tab, target } of some) if (target === "") tx.delete(tabs, { person, tab });
				else tx.update(tabs, { person, tab }, { doing: "", words: "", moves: "" });
				for (const { person, browser } of all) tx.update(browsers, { person }, { phase: browser === "" ? "none" : "open" });
			});
			later(sweep());
		}, () => {});
		/** Closes the browsers from here that nobody knows of any more. All others of the account are none of its business. */
		const sweep = async (): Promise<void> => {
			const service = await kernelNow();
			if (service === undefined) return;
			const there = await service.named(await prefixNow()), known = await owns();
			for (const { id, name } of there) if (!known.some((one) => one.browser === id || (one.asked && one.name === name))) await service.close(id).catch(() => {});
		};

		return {
			status: self.derive([kept, logins], ([[row], some]) => ({ from: row !== undefined ? "person" as const : environment() !== "" ? "environment" as const : "none" as const, logins: some.length })),
			browsers: self.queries(browsers, { map: ({ phase, kept, unsaved, front, wide, high, through, bare }) => ({ phase, kept, unsaved, front, wide, high, through, bare }), reads: ["phase", "kept", "unsaved", "front", "wide", "high", "through", "bare"] }, { of: ({ person }: { person: PersonId }) => query(Browsers).where((row) => eq(row.person, person)) }),
			tabs: self.queries(tabs, { map: ({ tab, session, url, title, who, why, login, doing, words, moves, work, turn, dialog }) => ({ tab, session, url, title, who, why, login, doing, words, moves, work, turn, dialog }), reads: ["tab", "session", "url", "title", "who", "why", "login", "doing", "words", "moves", "work", "turn", "dialog"] }, { of: ({ person }: { person: PersonId }) => query(Tabs).where((row) => eq(row.person, person)) }),
			asks: self.queries(asks, { map: ({ ask, kind, session, tab, site, words, why, grave, until, kept }) => ({ ask, kind, session, tab, site, words, why, grave, until, kept }), reads: ["ask", "kind", "session", "tab", "site", "words", "why", "grave", "until", "kept"] }, { of: ({ person }: { person: PersonId }) => query(Asks).where((row) => eq(row.person, person)) }),
			rules: self.queries(rules, { map: ({ site, rule }) => ({ site, rule }), reads: ["site", "rule"] }, { of: ({ person }: { person: PersonId }) => query(Rules).where((row) => eq(row.person, person)) }),
			pasts: self.queries(pasts, { map: ({ at, session, site, what, words }) => ({ at, session, site, what, words }), reads: ["at", "session", "site", "what", "words"] }, { of: ({ person }: { person: PersonId }) => query(Pasts).where((row) => eq(row.person, person)).orderBy((row) => row.at, "desc") }),

			check: async () => {
				const now = await kernelNow();
				return now === undefined ? "none" : now.takesKey().then((takes) => (takes ? "works" as const : "refused" as const), () => "unreachable" as const);
			},
			keepKey: ({ key: typed, anyway }) => inTurn("key", async () => {
				const key = typed.trim(), next = of(key), out = () => no("unreachable", "Kernel can't be reached");
				// Anything else is no key, and would come back in the words of what it broke.
				if (!/^[\w.-]+$/.test(key) || !(await next.takesKey().catch(() => { throw out(); }))) throw no("key-refused", "Kernel does not take this key");
				const left: PersonId[] = [], astray: PersonId[] = [];
				for (const { person } of logins.value) if (!(await next.hasProfile(await profileOf(person)).catch(() => { throw out(); }))) left.push(person);
				for (const { person, proxy } of await owns()) if (proxy !== "" && !(await next.hasProxy(proxy).catch(() => { throw out(); }))) astray.push(person);
				if (left.length > 0 && anyway !== true) throw no("other-account", "the sign-ins that are kept are not found with this key");
				const before = await tokenNow(), old = await kernelNow(), ctx = await live, thing = await until(account.thing, (now) => now !== "", ctx), value = new TextEncoder().encode(key);
				if (old !== undefined && old.mark !== next.mark) await everyone(async (person, id) => {
					// The same project's: it goes on.
					if ((await next.find(id).catch(() => undefined)) === undefined) await closed(person).catch(() => vanished(person, id));
				});
				try {
					const token = await secrets.put({ thing, value }, ctx);
					await tx(async (tx) => {
						if (before !== undefined) tx.delete(tokens, { slot: SLOT });
						tx.put(tokens, { slot: SLOT, thing, token });
						for (const person of left) tx.update(browsers, { person }, { kept: false });
						for (const person of astray) tx.update(browsers, { person }, { proxy: "", through: "" });
					});
				} finally {
					value.fill(0);
				}
				if (before !== undefined) await secrets.remove(before, ctx);
				later(sweep());
				return null;
			}),
			removeKey: ({ anyway }) => inTurn("key", async () => {
				const row = await tokenNow(), some = [...logins.value];
				if (row === undefined) return null;
				if (some.length > 0 && anyway !== true) throw no("logins-left", "sign-ins are kept at Kernel, which nobody could delete from here without the key");
				await everyone((person) => closed(person).catch(() => {}));
				const service = await kernelNow();
				for (const { person } of some) {
					await service?.forget(await profileOf(person)).catch(() => {});
					await change(person, { kept: false });
				}
				for (const { person, proxy } of await owns()) if (proxy !== "") {
					await service?.dropProxy(proxy).catch(() => {});
					await change(person, { proxy: "", through: "" });
				}
				await tx(async (tx) => void tx.delete(tokens, { slot: SLOT }));
				await secrets.remove(row, await live);
				return null;
			}),
			spent: async () => {
				const month = new Date().toISOString().slice(0, 7), service = await kernelNow();
				let micros = (await tx((tx) => tx.get(spent, { month })))?.micros ?? 0;
				if (service !== undefined) await everyone(async (_person, id) => void (micros += await service.cost(id).catch(() => 0)));
				return { month, dollars: micros / 1e6 };
			},

			size: async ({ person, width, height }) => (await change(person, { width, height }), null),
			resize: ({ person, width, height }) => forPerson(() => inTurn(`${person} browser`, async () => {
				const now = await browserOf(person), id = now?.browser ?? "";
				if (id === "") throw new Stop("gone");
				if (now!.phase !== "open" || (await tabsOf(person)).some(({ doing }) => doing === "act")) throw no("not-now", "something is going on in it");
				const service = await kernel();
				await understood(person, id, false, service.resize(id, width, height));
				await change(person, { wide: width, high: height });
				await bares(person, service, id).catch(() => {});
				return null;
			})),
			route: ({ person, to }) => forPerson(() => inTurn(`${person} browser`, async () => {
				const service = await kernel(), before = await browserOf(person), host = to?.host.trim() ?? "", works = <T>(work: Promise<T>) => understood(person, before?.browser ?? "", false, work);
				let id = "";
				if (to !== null) {
					if (!/^[\w.:[\]-]+$/.test(host) || blocked(`http://${host}`, [])) throw new Stop("blocked");
					id = await service.proxy(`${await prefixNow()}proxy-${randomBytes(4).toString("hex")}`, { ...to, host }).catch((error) => {
						if (error instanceof KernelError && error.code === "insufficient_plan") throw no("plan", "Kernel has this only in its larger plans");
						throw error instanceof KernelError && error.status === 400 ? no("proxy-failed", "Kernel doesn't take this proxy") : error instanceof KernelError || error instanceof Unanswered ? new Stop("off") : error;
					});
				}
				try {
					if (id !== "" && !(await service.proxyWorks(id).catch(() => false))) throw no("proxy-failed", "nothing comes through this proxy");
					if (before !== undefined && before.browser !== "") await works(service.route(before.browser, id));
				} catch (error) {
					if (id !== "") later(service.dropProxy(id));
					throw error;
				}
				await change(person, { proxy: id, through: to === null ? "" : `${host}:${to.port}` });
				if (before !== undefined && before.proxy !== "") later(service.dropProxy(before.proxy));
				return null;
			})),
			mine: ({ person, url }) => forPerson(async () => {
				const to = address(url);
				for (let tries = 1; ; tries += 1) {
					const row = await fresh(person, "", async () => ({ who: "person", url: to }));
					try {
						const known = (await tabsOf(person)).map(({ target }) => target).filter((target) => target !== "");
						const done = await errand(person, { do: "new", url: to, known });
						await alter(person, row.tab, { target: done.target });
						await adopt(person, done.places);
						await change(person, { front: row.tab, unsaved: true });
						return { tab: row.tab, net: done.net ?? "" };
					} catch (error) {
						await tx(async (tx) => void tx.delete(tabs, { person, tab: row.tab }));
						// Kernel had closed it, which is learnt only now.
						if (tries === 2 || !(error instanceof Stop) || error.why !== "gone") throw error;
					}
				}
			}),
			does: ({ person, tab, what, url }) => forPerson(async () => {
				const row = await hers(person, tab, what === "front" ? undefined : "person");
				if (what === "front") return front(person, row).then(() => ({ net: "" }));
				const done = await errand(person, what === "go" ? { do: "go", target: row.target, url: address(url ?? "") } : { do: what, target: row.target });
				await adopt(person, done.places);
				if (done.gone === true) throw new Stop("gone");
				return { net: done.net ?? "" };
			}),
			refresh: ({ person }) => forPerson(async () => {
				if (((await browserOf(person))?.browser ?? "") === "") return null;
				await adopt(person, (await errand(person, { do: "places" })).places);
				return null;
			}),
			view: ({ person, control, tab, turn }) => forPerson(async () => {
				const right = async (): Promise<string> => {
					const now = await browserOf(person), id = now?.browser ?? "";
					if (id === "") throw new Stop("gone");
					if (!control && tab === undefined) return id;
					const row = await hers(person, tab ?? 0, control ? "person" : undefined);
					if (now!.phase !== "open" || now!.front !== tab || (control || turn !== undefined) && row.turn !== turn) throw no("not-now", "something else is in the picture");
					return id;
				};
				const id = await right(), { url, until } = await understood(person, id, false, (await kernel()).view(id, control, control ? DRIVES : VIEW));
				// Whatever changed while Kernel was asked: then nobody gets to know it.
				if ((await right()) !== id) throw no("not-now", "this is another browser");
				pictures.set(person, Math.max(until, pictures.get(person) ?? 0));
				return { url, until: epochOf(until) };
			}),
			take: ({ person, tab }) => forPerson(async () => {
				await hers(person, tab);
				await taken(person, tab, {});
				await change(person, { unsaved: true });
				return { turn: (await hers(person, tab)).turn };
			}),
			giveBack: ({ person, tab, note, keep }) => forPerson(async () => {
				const row = await hers(person, tab);
				if (row.session === "" || row.who === "agent") throw no("not-now", "this tab was not taken from an agent");
				const now = await errand(person, { do: "places" });
				await adopt(person, now.places);
				const { target } = await hers(person, tab);
				// What the person typed there is not the agent's to read; it is, once there is another page.
				const doc = (await errand(person, { do: "doc", target })).doc;
				if (keep) await save(person).catch((error) => { throw error instanceof Stop && error.why === "gone" ? error : no("not-kept", "the sign-ins could not be kept"); });
				const after = await hers(person, tab), hidden = keep ? (await errand(person, { do: "doc", target: after.target })).doc : doc;
				// They brought it there themselves.
				const site = siteOf(after.url);
				if (site !== "") mayBe(row.session).once.add(site);
				await alter(person, tab, { who: "agent", why: "", login: false, dialog: "", hidden: hidden === "" ? "?" : hidden, rev: after.rev + 1 });
				reads.delete(at(person, tab));
				return { heard: wakes(person, tab, { note }) };
			}),
			share: ({ person, tab, session }) => forPerson(async () => {
				const row = await hers(person, tab, "person");
				if (row.session !== "") throw no("not-now", "this tab is of a session already");
				const writer = await whose(session).catch((error) => { throw error instanceof Stop && error.why === "shared" ? no("shared", "others write in this session, too") : error; });
				if (writer !== person) throw no("shared", "this session is somebody else's");
				const { doc } = await errand(person, { do: "doc", target: row.target }), site = siteOf(row.url);
				if (site !== "") mayBe(session).once.add(site);
				await alter(person, tab, { session, who: "agent", hidden: doc === "" ? "?" : doc, rev: row.rev + 1 });
				return null;
			}),
			unshare: ({ person, tab }) => forPerson(async () => {
				await hers(person, tab);
				await taken(person, tab, { session: "", why: "", login: false, dialog: "" });
				wakes(person, tab, "gone");
				return null;
			}),
			shut: ({ person, tab }) => forPerson(async () => {
				const row = await hers(person, tab);
				await taken(person, tab, {}, true);
				await shut({ ...row, executor: (await tabOf(person, tab))?.executor ?? "" });
				return null;
			}),
			answer: async ({ person, ask, said }) => {
				const one = questions.get(ask), row = await tx((tx) => tx.get(asks, { ask }));
				// Somebody else's, or it is over.
				if (row === undefined || row.person !== person) throw no("gone", "nobody asks this any more");
				const may = row.kind === "site" ? ["no", "once", "always", "never"] : row.kind === "press" && !row.grave ? ["no", "once", "free"] : ["no", "once"];
				if (!may.includes(said)) throw no("not-now", `this can't be answered with ${said}`);
				if (one !== undefined) {
					one.tell(said);
					return { heard: true };
				}
				// Nobody waits for it: what they said is there for when the agent asks for the same again.
				await tx(async (tx) => {
					tx.delete(asks, { ask });
					if (said === "always" || said === "never") tx.put(rules, { person, site: row.site, rule: said });
				});
				if (row.kind === "logins") {
					later((async () => {
						if (said === "once") await save(person).catch(() => {});
						if ((await tabsOf(person)).length === 0) await closed(person);
					})());
					return { heard: true };
				}
				if (said === "no" || said === "never") return { heard: true };
				const mine = mayBe(row.session);
				if (row.kind === "site") mine.once.add(row.site);
				else if (said === "free") mine.free.add(row.site);
				else mine.grants.set(row.key, Date.now() + GRANTS);
				return { heard: false };
			},
			quit: ({ person, keep }) => forPerson(async () => {
				if (keep) await save(person).catch(() => { throw no("not-kept", "the sign-ins could not be kept"); });
				for (const { tab } of await tabsOf(person)) await taken(person, tab, {}, true);
				await closed(person);
				return null;
			}),
			forgetLogins: ({ person }) => forPerson(async () => {
				for (const { tab } of await tabsOf(person)) await taken(person, tab, {}, true);
				await closed(person);
				await understood(person, "", false, (await kernel()).forget(await profileOf(person)));
				await change(person, { kept: false, unsaved: false });
				return null;
			}),
			rule: async ({ person, site, rule }) => {
				await tx(async (tx) => {
					if ((await tx.get(rules, { person, site })) !== undefined) tx.delete(rules, { person, site });
					if (rule !== null) tx.put(rules, { person, site, rule });
				});
				// Also what was allowed only for now.
				if (rule !== "always") for (const row of await tabsOf(person)) for (const all of [allowed.get(row.session)?.once, allowed.get(row.session)?.free]) all?.delete(site);
				return null;
			},

			listed: async ({ session }) => {
				try {
					const person = await whose(session);
					return { why: "" as const, tabs: (await tabsOf(person)).filter((row) => row.session === session && row.target !== "").map(({ tab, title, url, who }) => (who === "agent" ? { tab, title, url, who } : { tab, title: "", url: "", who })) };
				} catch (error) {
					if (error instanceof Stop) return { why: error.why, tabs: [] };
					throw error;
				}
			},
			open: ({ session, url, why, tab }, ctx) => forAgent(session, tab ?? 0, async (person) => {
				const to = address(url), site = siteOf(to);
				await permit(person, session, tab ?? 0, to, why, ctx.abortSignal);
				await remember({ person, session }, site, "open", "");
				if (tab !== undefined) return inTab(person, session, tab, "open", site, (row) => load(row, { url: to }, ctx.abortSignal));
				for (let tries = 1; ; tries += 1) {
					const row = await fresh(person, session, async () => ({ who: "agent", url: to, executor: `t${randomBytes(5).toString("hex")}` }));
					try {
						return await inTab(person, session, row.tab, "open", site, (now) => load(now, { url: to }, ctx.abortSignal));
					} catch (error) {
						if (!(error instanceof Stop)) throw error;
						const now = await tabOf(person, row.tab);
						// Kernel had closed the browser, which is learnt only now.
						if (now === undefined && error.why === "gone" && tries === 1) continue;
						if (now?.who === "agent" && error.why !== "dialog") await shut(now).catch(() => {});
						throw error;
					}
				}
			}),
			read: ({ session, tab, part, find }, ctx) => forAgent(session, tab, (person) => inTab(person, session, tab, "read", "", async (row) => {
				const last = reads.get(at(person, tab));
				if (part !== undefined && part > 1 && last !== undefined) {
					if (part > last.parts.length) throw new Stop("gone", { parts: last.parts.length });
					return told(row, last, part);
				}
				if (row.dialog !== "") throw new Stop("dialog", { said: [row.dialog] });
				const answer = await load(row, {}, ctx.abortSignal), now = reads.get(at(person, tab));
				if (find === undefined || now === undefined) return answer;
				const parts = parted(around(now.text.lines, find));
				return { ...answer, text: parts[0]!, parts: 1 };
			})),
			act: ({ session, tab, rev, steps }, ctx) => forAgent(session, tab, (person) => inTab(person, session, tab, "act", "", async (row) => {
				if (row.dialog !== "") throw new Stop("dialog", { said: [row.dialog] });
				const read = reads.get(at(person, tab));
				if (read === undefined || read.rev !== rev || row.rev !== rev) throw new Stop("stale", await load(row, {}, ctx.abortSignal));
				const facts = steps.map((step) => ("ref" in step && step.ref !== undefined ? named(read.text.refs, step.ref) : undefined));
				if (steps.some((step, at) => "ref" in step && step.ref !== undefined && facts[at] === undefined)) throw new Stop("gone", told(row, read, 1));
				if (steps.some((step, at) => facts[at]?.fact.secret === true && step.do !== "click" && step.do !== "scroll")) throw new Stop("secret");
				const site = siteOf(row.url), pressed: { words: string; risk: "ask" | "grave" }[] = [];
				let focus: Fact | undefined;
				for (const [at, step] of steps.entries()) {
					const fact = facts[at]?.fact;
					if (fact !== undefined) focus = fact;
					if (step.do !== "click" && step.do !== "press" && step.do !== "check" && step.do !== "select") continue;
					const on = step.do === "press" ? (fact ?? focus) : fact, risk = step.do === "select" ? "none" : riskOf(on, step.do === "press" ? step.key : undefined);
					if (risk !== "none") pressed.push({ risk, words: on === undefined ? (step.do === "press" ? step.key : "") : on.kind === "field" ? on.sends || "Enter" : on.words });
				}
				const grave = pressed.some(({ risk }) => risk === "grave"), words = pressed.map(({ words }) => words);
				if (pressed.length > 0) {
					await alter(person, tab, { words: words.join("、").slice(0, 200) });
					// The very same steps on the very same page: a yes to them that came late is for nothing else, and once.
					const key = JSON.stringify([tab, site, steps.map((step, at) => doing(step, facts[at]))]), { grants } = mayBe(session), granted = (grants.get(key) ?? 0) > Date.now();
					grants.delete(key);
					if (!granted && (grave || !mayBe(session).free.has(site))) {
						const near = [...new Set(facts.map((one) => one?.fact.near ?? ""))].filter(Boolean).join(" · ");
						if (said(await asked({ person, kind: "press", session, tab, site, words, why: near.slice(0, 300), grave, key }, ctx.abortSignal)) === "free") mayBe(session).free.add(site);
						const now = await tabOf(person, tab);
						if (now?.who !== "agent") throw new Stop("taken");
						// The sign-ins were kept meanwhile, and all pages are new ones.
						if (now.rev !== rev) throw new Stop("stale", await load(now, {}, ctx.abortSignal));
					}
					await remember(row, site, "press", words.join("、"));
				}
				// Told before they are done, so that the app shows them on their way and nobody waits for it.
				const id = Math.max(Date.now(), row.work === "" ? 0 : (JSON.parse(row.work) as Work).id + 1), file = `/tmp/roam-${id}`, over = new AbortController();
				const works = (now: Partial<Work>) => tx(async (tx) => {
					const there = await tx.get(tabs, { person, tab }), was = there === undefined || there.work === "" ? undefined : (JSON.parse(there.work) as Work);
					// Heard late, or after it was over.
					if (there === undefined || was?.id === id && (was.state !== "running" || (now.done ?? was.done) < was.done)) return;
					tx.update(tabs, { person, tab }, { work: JSON.stringify({ step: 0, done: 0, state: "running", ...(was?.id === id ? was : {}), ...now, id, at: Date.now() }) });
				});
				await alter(person, tab, { moves: JSON.stringify(moving(steps, facts, read.view)) });
				await works({});
				// Heard beside the work, which waits for nobody.
				const seen = (pictures.get(person) ?? 0) > Date.now();
				if (seen) later(hears(person, file, over.signal, works));
				try {
					return await load(row, { site, steps: steps.map((step, at) => doing(step, facts[at])), ...(seen ? { tell: file } : {}) }, ctx.abortSignal, async ({ done, why, dialog, gone }) => {
						over.abort();
						await works({ step: Math.min(done, steps.length - 1), done, state: gone === true || why !== "" || dialog !== "" ? "failed" : "done", box: undefined });
					});
				} catch (error) {
					over.abort();
					await works({ state: error instanceof Stop && error.why === "taken" ? "cancelled" : "failed", box: undefined });
					throw error;
				}
			})),
			look: async ({ session, tab }) => {
				let data = "";
				const { why } = await forAgent(session, tab, (person) => inTab(person, session, tab, "look", "", async (row) => {
					if (row.dialog !== "") throw new Stop("dialog");
					// Only of a site it was let on: where a page went by itself is asked as it is read.
					const site = siteOf(row.url), allowedHere = mayBe(session).once.has(site) || (await tx((tx) => tx.get(rules, { person, site })))?.rule === "always";
					if (!allowedHere) throw new Stop("stale");
					const shown = (await browserOf(person))?.front ?? 0, there = shown === 0 ? undefined : await tabOf(person, shown);
					const done = await run(row, looking({ target: row.target, hidden: row.hidden, front: there === undefined ? "" : there.who === "agent" || there.tab === tab ? there.target : "?" }), false);
					if (done.gone === true) throw new Stop("gone");
					if ((await tabOf(person, tab))?.who !== "agent") throw new Stop("taken");
					if (siteOf(done.url) !== site) throw new Stop("stale");
					data = done.data;
					return NONE;
				}));
				return { why, data };
			},
			handoff: ({ session, tab, why, login }, ctx) => forAgent(session, tab, async (person) => {
				const key = at(person, tab), ends = ctx.abortSignal;
				let clock: ReturnType<typeof setTimeout> | undefined, stopped = () => {}, mine: (how: { note: string } | Why) => void = () => {};
				const how = await new Promise<{ note: string } | Why>((tell, fail) => {
					const all = waiting.get(key) ?? new Set();
					waiting.set(key, all.add((mine = tell)));
					clock = setTimeout(() => tell("waiting"), WAITS);
					stopped = () => tell("silent");
					ends?.addEventListener("abort", stopped, { once: true });
					inTurn(key, async () => {
						const row = await tabOf(person, tab);
						if (row === undefined || row.session !== session) throw new Stop("gone");
						// Who has it already only gives it back.
						if (row.who !== "person") await alter(person, tab, { who: "waiting", why, login });
					}).catch(fail);
				}).finally(() => {
					clearTimeout(clock);
					ends?.removeEventListener("abort", stopped);
					waiting.get(key)?.delete(mine);
				});
				if (typeof how !== "string") {
					const answer = await inTab(person, session, tab, "read", "", (row) => load(row, {}, ends)).catch((error) => {
						throw error instanceof Stop ? new Stop(error.why, { ...error.answer, note: how.note }) : error;
					});
					return { ...answer, note: how.note };
				}
				// The session was stopped before anybody came: nobody waits for the person any more.
				if (how === "silent") await tx(async (tx) => {
					const row = await tx.get(tabs, { person, tab });
					if (row?.who === "waiting") tx.update(tabs, { person, tab }, { who: "agent", turn: row.turn + 1, why: "", login: false });
				});
				throw new Stop(how);
			}),
			drop: async ({ session, tab }) => {
				const { why } = await forAgent(session, tab, (person) => inTurn(at(person, tab), async () => {
					const row = await tabOf(person, tab);
					if (row === undefined || row.session !== session) throw new Stop("gone");
					if (row.who !== "agent") throw new Stop("person");
					await shut(row);
					return NONE;
				}));
				return { why };
			},
			sessionGone: async ({ session }) => {
				const all = await tx(async (tx) => {
					const some: Row[] = [];
					for await (const row of tx.rows(tabs, query(Tabs).where((row) => eq(row.session, session)))) some.push(row as Row);
					return some;
				});
				for (const row of all) {
					await taken(row.person, row.tab, {}, true);
					later(shut(row));
				}
				await tx(async (tx) => {
					tx.deleteWhere(pasts, (row) => eq(row.session, session));
					tx.deleteWhere(asks, (row) => eq(row.session, session));
				});
				allowed.delete(session);
				return null;
			},
			personsGone: async ({ persons }) => {
				for (const person of persons) {
					const now = await browserOf(person), service = await kernelNow();
					if (now !== undefined) {
						await closed(person).catch(() => {});
						if (now.kept) await service?.forget(await profileOf(person)).catch(() => {});
						if (now.proxy !== "") await service?.dropProxy(now.proxy).catch(() => {});
					}
					await tx(async (tx) => {
						tx.deleteWhere(tabs, (row) => eq(row.person, person));
						tx.deleteWhere(rules, (row) => eq(row.person, person));
						tx.deleteWhere(asks, (row) => eq(row.person, person));
						tx.deleteWhere(pasts, (row) => eq(row.person, person));
						tx.deleteWhere(browsers, (row) => eq(row.person, person));
					});
				}
				return null;
			},
		};

		function owns(): Promise<Own[]> {
			return tx(async (tx) => {
				const some: Own[] = [];
				for await (const row of tx.rows(browsers, query(Browsers))) some.push(row as Own);
				return some;
			});
		}
		async function everyone(work: (person: PersonId, browser: string) => Promise<unknown>): Promise<void> {
			for (const { person, browser } of await owns()) if (browser !== "") await work(person, browser);
		}
	});
}

/**
 * Which tab is which once Kernel started the browser anew: they come back under other names and in another order. So by
 * their addresses, and the last one by being the last. Where two of one address were not the same one's, neither is anybody's
 * any more: it could be the person's own.
 */
export function claimed(rows: readonly Pick<Row, "tab" | "target" | "session" | "who">[], before: readonly Place[], after: readonly Place[]): Map<number, Place> {
	const same = new Map<number, Place>(), rowOf = ({ target }: Place) => rows.find((row) => row.target === target), whose = (place: Place) => { const row = rowOf(place); return row === undefined ? "" : `${row.who} ${row.session}`; };
	const claim = (old: Place, now: Place) => { const row = rowOf(old); if (row !== undefined) same.set(row.tab, now); };
	for (const now of after) for (const old of before) if (old.target === now.target) claim(old, now);
	let lost = before.filter(({ target }) => !after.some((one) => one.target === target)), free = after.filter(({ target }) => !before.some((one) => one.target === target));
	for (const url of new Set(lost.map((one) => one.url))) {
		const olds = lost.filter((one) => one.url === url), nows = free.filter((one) => one.url === url);
		if (nows.length === 0) continue;
		if (olds.length === nows.length && new Set(olds.map(whose)).size === 1) for (const [at, old] of olds.entries()) claim(old, nows[at]!);
		[lost, free] = [lost.filter((one) => one.url !== url), free.filter((one) => one.url !== url)];
	}
	// One went on to another address as it was loaded, as a page to sign in does.
	if (lost.length === 1 && free.length === 1) claim(lost[0]!, free[0]!);
	return same;
}
/** By its number, or by the words on it if there is just one with them. */
function named(refs: Text["refs"], ref: number | string): Found | undefined {
	if (typeof ref === "number") return refs.get(ref);
	const all = [...refs.values()], exact = all.filter(({ fact }) => fact.words === ref), some = exact.length > 0 ? exact : all.filter(({ fact }) => fact.words.includes(ref));
	return some.length === 1 ? some[0] : undefined;
}
/** The same steps as a person is shown them. */
function moving(steps: readonly StepAsked[], found: readonly (Found | undefined)[], view: Seen["view"]): Move[] {
	const spots = planned(steps.map((step, at) => ({ by: step.do === "scroll" ? (step.by ?? 1) : 0, box: found[at]?.fact.box })), view);
	return steps.map((step, at) => ({
		do: step.do, ...spots[at]!, words: (found[at]?.fact.words ?? "").slice(0, 100),
		text: (step.do === "fill" ? step.text : step.do === "select" ? step.option : step.do === "press" ? step.key : step.do === "wait" ? (step.text ?? "") : "").slice(0, 300),
	}));
}
/** A step as it is done: with what was read there, which is looked at once more before. */
function doing(step: StepAsked, found: Found | undefined): Doing {
	const on = { ref: found?.ref ?? "", words: found?.fact.words ?? "" };
	switch (step.do) {
		case "fill": return { do: "fill", ...on, text: step.text };
		case "click": return { do: "click", ...on };
		case "select": return { do: "select", ...on, option: step.option };
		case "check": return { do: "check", ...on, on: step.on ?? true };
		case "press": return { do: "press", ...on, key: step.key };
		case "scroll": return { do: "scroll", ...on, by: step.by ?? 1 };
		case "wait": return { do: "wait", ...on, text: step.text ?? "", seconds: step.seconds ?? (step.text === undefined ? 1 : 10) };
	}
}

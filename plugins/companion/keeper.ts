// What the server alone knows: the account's key, and which sandbox stands behind each machine.
import { bool, eq, type FacetHost, int, method, ne, obj, oneOf, opt, type PiRoamPrincipal, PluginError, queries, query, str, ThingId, until, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { Account, SandboxId, Way } from "./contract.ts";
import { E2B, E2BError, PACE } from "./e2b.ts";
import { companion } from "./plugin.ts";

type Phase = "none" | "waking" | "ready" | "failed";
/** The contract's, but that there is no key: that is seen from the key. */
type Trouble = "none" | "gone" | "other-key" | "key-refused";
/**
 * E2B's name of each machine's sandbox, "" until it is made; `asked`: one was asked for, whether or not an answer came;
 * `home`: its session; `by`: the mark of the key it last answered to. The rest is the contract's `life`.
 */
const Sandboxes = companion.table("sandboxes", {
	version: 1,
	columns: { thing: SandboxId, template: str(), sandbox: str(), asked: bool(), trouble: str<Trouble>(), by: str(), home: WorkspaceId, phase: str<Phase>(), turn: int(), at: int() },
	key: ["thing"],
});
/** Where Pi Roam's vault has the key: one row, or none. */
const Tokens = companion.table("tokens", { version: 1, columns: { slot: str(), thing: ThingId, token: str() }, key: ["slot"] });
const SLOT = "e2b";

export const Keeper = companion.local("keeper", {
	version: 1,
	params: {},
	members: {
		status: obj({ from: oneOf("none", "person", "environment"), sandboxes: int({ min: 0 }) }),
		rows: queries(obj({ template: str(), trouble: oneOf("none", "gone", "other-key", "key-refused"), home: WorkspaceId, phase: oneOf("none", "waking", "ready", "failed"), turn: int(), at: int() }), { one: obj({ thing: SandboxId }) }),
		check: method(undefined, oneOf("none", "works", "refused", "unreachable")),
		keep: method(obj({ key: str(), anyway: opt(bool()) })),
		forget: method(obj({ anyway: opt(bool()) })),
		plan: method(obj({ thing: SandboxId, template: str(), home: WorkspaceId })),
		wake: method(obj({ thing: SandboxId }), Way),
		look: method(obj({ thing: SandboxId })),
		remove: method(obj({ thing: SandboxId })),
	},
});

const no = (code: string, message: string, details?: { count: number }) => new PluginError(companion.id(code), `companion: ${message}`, details);
export const noKey = () => no("no-key", "this Pi has no E2B key");
/** What keeps E2B from answering, in words that never hold the key. */
const unreachable = (error: unknown) => {
	const cause = (error as Error)?.cause as { code?: string } | undefined;
	return no("unreachable", error instanceof E2BError ? error.message : `E2B can't be reached${cause?.code === undefined ? "" : ` (${cause.code})`}`);
};
const absent = (error: unknown) => error instanceof E2BError && error.status === 404;
const denied = (error: unknown) => error instanceof E2BError && (error.status === 401 || error.status === 403);
/** What whoever wanted to work there is told. */
const TROUBLES = {
	gone: () => no("sandbox-gone", "this sandbox is gone from E2B with all that was in it: it slept for 30 days, or was deleted there. This session can't have another; a person can begin a new session in one"),
	"other-key": () => no("other-key", "the E2B key this Pi has now doesn't find this sandbox: it belongs to another account, or was deleted there. It is back with the right key, which a person has to put in"),
	"key-refused": () => no("key-refused", "E2B no longer takes the key this Pi has. It is back once a person puts in a new one"),
};

/** How many of the sandboxes there are asked for, to tell whose account a key is of. */
const LOOKS = 5;
/** In ms: E2B is not asked again after one so soon. */
const SAME = 3000;

export function serveKeeper(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Keeper, (_params, self) => {
		const all = self.table(Sandboxes), tokens = self.table(Tokens), secrets = self.get(Secrets, {}), account = self.get(OneThing, { kind: Account.name });
		// The tests' own way in, and a server's that is set up without anybody.
		const environment = () => process.env.E2B_API_KEY ?? "";
		const kept = self.query(tokens, query(Tokens).where((row) => eq(row.slot, SLOT)), 1);
		const standing = self.query(all, query(Sandboxes).where((row) => ne(row.sandbox, "")), 10_000);
		type Context = Parameters<typeof secrets.get>[1];
		const tokenNow = async (ctx: Context) => {
			const row = await self.tx((tx) => tx.get(tokens, { slot: SLOT }), ctx);
			return row === undefined ? undefined : { thing: row.thing, token: row.token };
		};
		self.open(async (ctx) => {
			// What a restart in the middle of a change left in the vault.
			const row = await tokenNow(ctx);
			if (row !== undefined) await secrets.keepOnly({ thing: row.thing, tokens: [row.token] }, ctx);
			// Whoever waked one stopped with the server before.
			await self.tx(async (tx) => {
				const left: SandboxId[] = [];
				for await (const { thing, phase } of tx.rows(all, query(Sandboxes))) if (phase === "waking") left.push(thing);
				for (const thing of left) tx.update(all, { thing }, { phase: "none" });
			}, ctx);
		}, () => {});

		const of = (key: string) => new E2B(key, process.env.E2B_API_URL);
		const account2b = async (ctx: Context): Promise<E2B | undefined> => {
			const row = await tokenNow(ctx);
			if (row !== undefined) return withSecret(secrets, row, (value) => of(Buffer.from(value).toString()), ctx);
			return environment() === "" ? undefined : of(environment());
		};
		const e2b = async (ctx: Context): Promise<E2B> => {
			const found = await account2b(ctx);
			if (found === undefined) throw noKey();
			return found;
		};
		// One after another for each: two that come at once make no two sandboxes.
		const turns = new Map<string, Promise<unknown>>();
		const inTurn = <T>(of: string, run: () => Promise<T>): Promise<T> => {
			const next = (turns.get(of) ?? Promise.resolve()).then(run, run);
			turns.set(of, next);
			void next.catch(() => {}).then(() => turns.get(of) === next && turns.delete(of));
			return next;
		};
		const rowOf = (thing: SandboxId, ctx: Context) => self.tx((tx) => tx.get(all, { thing }), ctx);
		const change = (thing: SandboxId, to: { sandbox?: string; asked?: boolean; trouble?: Trouble; by?: string; phase?: Phase; turn?: number; at?: number }, ctx: Context) => self.tx(async (tx) => void tx.update(all, { thing }, to), ctx);
		/** When each was last given its time anew. */
		const touched = new Map<string, number>();
		/** What E2B's refusal says of the sandbox itself, kept and in words; undefined: nothing, it may do the next time. */
		const learnt = async (thing: SandboxId, by: string, account: E2B, error: unknown, ctx: Context) => {
			// It answered to this very key before: so it is no other account's.
			const trouble = denied(error) ? "key-refused" : !absent(error) ? undefined : by === account.mark ? "gone" : "other-key";
			if (trouble === undefined) return undefined;
			await change(thing, { trouble, phase: "none" }, ctx);
			return TROUBLES[trouble]();
		};
		const looked = new Map<string, number>();
		const look = async (thing: SandboxId, ctx: Context): Promise<void> => {
			const now = await rowOf(thing, ctx), account = await account2b(ctx);
			if (now === undefined || now.sandbox === "" || now.trouble === "gone" || account === undefined) return;
			try {
				await account.state(now.sandbox);
				if (now.trouble !== "none" || now.by !== account.mark) await change(thing, { trouble: "none", by: account.mark }, ctx);
			} catch (error) {
				// Out of reach is no trouble of its own: that shows once somebody needs it.
				await learnt(thing, now.by, account, error, ctx);
			}
		};
		const rowsNow = (which: (row: { sandbox: string; trouble: Trouble }) => boolean, ctx: Context, most = Infinity) => self.tx(async (tx) => {
			const found: { thing: SandboxId; sandbox: string; by: string }[] = [];
			for await (const row of tx.rows(all, query(Sandboxes))) if (row.sandbox !== "" && which(row) && found.push(row) === most) break;
			return found;
		}, ctx);

		/** Whether what stands at E2B is another account's than `key`'s. */
		const others = async (next: E2B, ctx: Context): Promise<boolean> => {
			const some = await rowsNow(({ trouble }) => trouble !== "gone", ctx, LOOKS);
			const sees = async (account: E2B) => {
				for (const row of some) if (await account.state(row.sandbox).then(() => true, (error) => { if (absent(error) || denied(error)) return false; throw error; })) return row;
				return undefined;
			};
			if (some.length === 0) return false;
			const seen = await sees(next);
			if (seen !== undefined) {
				// Another key of the same account: what it doesn't find from now on is deleted.
				await self.tx(async (tx) => {
					const same: SandboxId[] = [];
					for await (const { thing, by } of tx.rows(all, query(Sandboxes))) if (by === seen.by) same.push(thing);
					for (const thing of same) tx.update(all, { thing }, { by: next.mark });
				}, ctx);
				return false;
			}
			// None is there for it. Were they deleted at E2B, the key before sees none either.
			const before = await account2b(ctx);
			return before === undefined || (await sees(before).then((row) => row !== undefined, () => true));
		};

		return {
			status: self.derive([kept, standing], ([[row], rows]) => ({
				from: row !== undefined ? "person" as const : environment() !== "" ? "environment" as const : "none" as const,
				sandboxes: rows.filter(({ trouble }) => trouble !== "gone").length,
			})),
			rows: self.queries(all, { map: ({ template, trouble, home, phase, turn, at }) => ({ template, trouble, home, phase, turn, at }), reads: ["template", "trouble", "home", "phase", "turn", "at"] }, { one: ({ thing }: { thing: SandboxId }) => query(Sandboxes).where((row) => eq(row.thing, thing)) }),
			check: async (ctx) => {
				const now = await account2b(ctx);
				return now === undefined ? "none" : now.takesKey().then((takes) => (takes ? "works" as const : "refused" as const), () => "unreachable" as const);
			},
			keep: ({ key: typed, anyway }, ctx) =>
				inTurn(SLOT, async () => {
					const key = typed.trim(), next = of(key);
					// Anything else is no key, and would come back in the words of what it broke.
					if (!/^[\w-]+$/.test(key) || !(await next.takesKey().catch((error) => { throw unreachable(error); }))) throw no("key-refused", "E2B does not take this key");
					if (anyway !== true && (await others(next, ctx).catch((error) => { throw unreachable(error); }))) throw no("other-account", "the sandboxes here belong to another E2B account than this key");
					const before = await tokenNow(ctx), thing = await until(account.thing, (now) => now !== "", ctx), value = new TextEncoder().encode(key);
					try {
						const token = await secrets.put({ thing, value }, ctx);
						await self.tx(async (tx) => {
							if (before !== undefined) tx.delete(tokens, { slot: SLOT });
							tx.put(tokens, { slot: SLOT, thing, token });
						}, ctx);
					} finally {
						value.fill(0);
					}
					if (before !== undefined) await secrets.remove(before, ctx);
					// It may be what those waited for.
					for (const { thing } of await rowsNow(({ trouble }) => trouble === "other-key" || trouble === "key-refused", ctx)) await look(thing, ctx).catch(() => {});
					return null;
				}),
			forget: ({ anyway }, ctx) =>
				inTurn(SLOT, async () => {
					const row = await tokenNow(ctx), count = standing.value.filter(({ trouble }) => trouble !== "gone").length;
					if (row === undefined) return null;
					if (anyway !== true && count > 0) throw no("sandboxes-left", "sandboxes at E2B still need this key to be deleted", { count });
					await self.tx(async (tx) => void tx.delete(tokens, { slot: SLOT }), ctx);
					await secrets.remove(row, ctx);
					return null;
				}),
			plan: async ({ thing, template, home }, ctx) => {
				await self.tx(async (tx) => {
					if ((await tx.get(all, { thing })) === undefined) tx.put(all, { thing, template, sandbox: "", asked: false, trouble: "none", by: "", home, phase: "none", turn: 0, at: 0 });
				}, ctx);
				return null;
			},
			wake: ({ thing }, ctx) =>
				inTurn(thing, async () => {
					const now = await rowOf(thing, ctx);
					if (now === undefined) throw new Error("companion: the sandbox is gone");
					if (now.trouble === "gone") throw TROUBLES.gone();
					const account = await e2b(ctx), { abortSignal } = ctx;
					// Cut off while it was made: that one, if it was, and never a second.
					const sandbox = now.sandbox !== "" || !now.asked ? now.sandbox : (await account.find("machine", thing)) ?? "";
					if (sandbox !== now.sandbox) await change(thing, { sandbox, by: account.mark }, ctx);
					if (sandbox !== "") {
						const says = (phase: Phase) => change(thing, { phase, turn: now.turn + 1, at: Date.now() }, ctx);
						// Out of its time it may sleep.
						const due = Date.now() - (touched.get(thing) ?? 0) > (PACE.idle - PACE.checks) * 1000;
						let waking = false;
						try {
							// Only then is it asked first, so that nobody is told of a wake that is none.
							if (due && (await account.state(sandbox)) === "paused") {
								waking = true;
								await says("waking");
							}
							const way = await account.wake(sandbox, abortSignal);
							touched.set(thing, Date.now());
							if (now.trouble !== "none" || now.by !== account.mark) await change(thing, { trouble: "none", by: account.mark }, ctx);
							if (waking) await says("ready");
							// It is well again.
							else if (now.phase === "failed") await says("none");
							return way;
						} catch (error) {
							// Gone, there is never another in its place: what was in it is lost.
							const why = await learnt(thing, now.by, account, error, ctx);
							if (why !== undefined) throw why;
							// One that runs is asked again and again, and a single time says nothing of it.
							if (waking || (due && abortSignal?.aborted !== true)) await says("failed");
							throw error;
						}
					}
					await change(thing, { asked: true }, ctx);
					const way = await account.create(now.template, { by: "pi-roam-companion", machine: thing }, abortSignal);
					try {
						await change(thing, { sandbox: way.sandbox, by: account.mark }, ctx);
					} catch (error) {
						await account.remove(way.sandbox);
						throw error;
					}
					touched.set(thing, Date.now());
					return way;
				}),
			look: async ({ thing }, ctx) => {
				const last = looked.get(thing) ?? 0, soon = last + SAME - Date.now();
				if (soon > 0) {
					// What happened since then is told as well, once for all who asked meanwhile.
					await new Promise((resolve) => setTimeout(resolve, soon));
					if (looked.get(thing) !== last) return null;
				}
				looked.set(thing, Date.now());
				await look(thing, ctx);
				return null;
			},
			remove: ({ thing }, ctx) =>
				inTurn(thing, async () => {
					const now = await rowOf(thing, ctx);
					// Without a key nobody can delete it from here, which who took the key away was told: it sleeps until E2B does.
					if (now !== undefined && now.asked && now.trouble !== "gone") {
						const account = await account2b(ctx);
						try {
							const sandbox = now.sandbox === "" ? await account?.find("machine", thing) : now.sandbox;
							if (sandbox !== undefined) await account?.remove(sandbox);
						} catch (error) {
							// A key E2B takes no more is none.
							if (!denied(error)) throw error;
						}
					}
					touched.delete(thing);
					looked.delete(thing);
					await self.tx(async (tx) => void tx.delete(all, { thing }), ctx);
					return null;
				}),
		};
	});
}

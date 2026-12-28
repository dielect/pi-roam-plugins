// What the server alone knows: the account's key, and which sandbox stands behind each machine.
import { bool, eq, type FacetHost, int, method, ne, obj, oneOf, opt, type PiRoamPrincipal, PluginError, queries, query, str, ThingId, until } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { Account, SandboxId, Way } from "./contract.ts";
import { E2B, E2BError } from "./e2b.ts";
import { companion } from "./plugin.ts";

/** E2B's name of each machine's sandbox, "" until it is made; `asked`: one was asked for, whether or not an answer came. */
const Sandboxes = companion.table("sandboxes", {
	version: 1,
	columns: { thing: SandboxId, template: str(), sandbox: str(), asked: bool(), gone: bool() },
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
		rows: queries(obj({ gone: bool() }), { one: obj({ thing: SandboxId }) }),
		check: method(undefined, oneOf("none", "works", "refused", "unreachable")),
		keep: method(obj({ key: str(), anyway: opt(bool()) })),
		forget: method(obj({ anyway: opt(bool()) })),
		plan: method(obj({ thing: SandboxId, template: str() })),
		wake: method(obj({ thing: SandboxId }), Way),
		renew: method(obj({ thing: SandboxId })),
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

/** How many of the sandboxes there are asked for, to tell whose account a key is of. */
const LOOKS = 5;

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
		const change = (thing: SandboxId, to: { sandbox?: string; asked?: boolean; gone?: boolean }, ctx: Context) => self.tx(async (tx) => void tx.update(all, { thing }, to), ctx);
		const lost = () => no("sandbox-gone", "this sandbox is gone from E2B with all that was in it: it slept for 30 days, or was deleted there. A person can start over here in a new, empty one");

		/** Whether what stands at E2B is another account's than `key`'s. */
		const others = async (next: E2B, ctx: Context): Promise<boolean> => {
			const some = await self.tx(async (tx) => {
				const found: string[] = [];
				for await (const row of tx.rows(all, query(Sandboxes))) if (row.sandbox !== "" && !row.gone && found.push(row.sandbox) === LOOKS) break;
				return found;
			}, ctx);
			const sees = async (account: E2B) => {
				for (const sandbox of some) if (await account.state(sandbox).then(() => true, (error) => { if (absent(error)) return false; throw error; })) return true;
				return false;
			};
			if (some.length === 0 || (await sees(next))) return false;
			// None is there for it. Were they deleted at E2B, the key before sees none either.
			const before = await account2b(ctx);
			return before === undefined || (await sees(before).catch(() => true));
		};

		return {
			status: self.derive([kept, standing], ([[row], rows]) => ({
				from: row !== undefined ? "person" as const : environment() !== "" ? "environment" as const : "none" as const,
				sandboxes: rows.filter(({ gone }) => !gone).length,
			})),
			rows: self.queries(all, { map: ({ gone }) => ({ gone }), reads: ["gone"] }, { one: ({ thing }: { thing: SandboxId }) => query(Sandboxes).where((row) => eq(row.thing, thing)) }),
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
					return null;
				}),
			forget: ({ anyway }, ctx) =>
				inTurn(SLOT, async () => {
					const row = await tokenNow(ctx), count = standing.value.filter(({ gone }) => !gone).length;
					if (row === undefined) return null;
					if (anyway !== true && count > 0) throw no("sandboxes-left", "sandboxes at E2B still need this key to be deleted", { count });
					await self.tx(async (tx) => void tx.delete(tokens, { slot: SLOT }), ctx);
					await secrets.remove(row, ctx);
					return null;
				}),
			plan: async ({ thing, template }, ctx) => {
				await self.tx(async (tx) => {
					if ((await tx.get(all, { thing })) === undefined) tx.put(all, { thing, template, sandbox: "", asked: false, gone: false });
				}, ctx);
				return null;
			},
			wake: ({ thing }, ctx) =>
				inTurn(thing, async () => {
					const now = await rowOf(thing, ctx);
					if (now === undefined) throw new Error("companion: the sandbox is gone");
					if (now.gone) throw lost();
					const account = await e2b(ctx), { abortSignal } = ctx;
					// Cut off while it was made: that one, if it was, and never a second.
					const sandbox = now.sandbox !== "" || !now.asked ? now.sandbox : (await account.find("machine", thing)) ?? "";
					if (sandbox !== now.sandbox) await change(thing, { sandbox }, ctx);
					if (sandbox !== "") {
						try {
							return await account.wake(sandbox, abortSignal);
						} catch (error) {
							if (!absent(error)) throw error;
							// Never another in its place without a word: what was in it is lost.
							await change(thing, { gone: true }, ctx);
							throw lost();
						}
					}
					await change(thing, { asked: true }, ctx);
					const way = await account.create(now.template, { by: "pi-roam-companion", machine: thing }, abortSignal);
					try {
						await change(thing, { sandbox: way.sandbox }, ctx);
					} catch (error) {
						await account.remove(way.sandbox);
						throw error;
					}
					return way;
				}),
			renew: ({ thing }, ctx) =>
				inTurn(thing, async () => {
					if ((await rowOf(thing, ctx))?.gone !== true) throw no("not-gone", "the sandbox here is not gone");
					await change(thing, { sandbox: "", asked: false, gone: false }, ctx);
					return null;
				}),
			remove: ({ thing }, ctx) =>
				inTurn(thing, async () => {
					const now = await rowOf(thing, ctx);
					// Without a key nobody can delete it from here, which who took the key away was told: it sleeps until E2B does.
					if (now !== undefined && now.asked && !now.gone) {
						const account = await account2b(ctx), sandbox = now.sandbox === "" ? await account?.find("machine", thing) : now.sandbox;
						if (sandbox !== undefined) await account?.remove(sandbox);
					}
					await self.tx(async (tx) => void tx.delete(all, { thing }), ctx);
					return null;
				}),
		};
	});
}

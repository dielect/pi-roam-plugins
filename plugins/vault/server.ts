// Who may see and change which secrets, and where they are kept: a session's own, and those of the places above it.
import {
	type Admission, type Admit, allow, BACKGROUND_CONTEXT, type Context, callerKeyOf, contribute, defineFacet, deny, forbidden, invalid, Locate, mayMake, NOT_ASKED, type PathRow, Pi, type PiRoamPrincipal,
	type Reference, reportError, type ThingId, type ThingListRow, ThingsList, until, type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { callerOfPrincipal, givesTo, makeThing, OneThing, serveRequestTypes, Things, thingServer, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { MAX_SECRET_VALUE_BYTES, Secrets, valueUnavailable, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { About, Ask, type EffectiveSecret, type InheritedVault, type Kept, type SecretInput, SWITCHES, ToolsKind, TTL, Values, Vault, VaultKind, type VaultTarget, VERSION } from "./contract.ts";
import { vaultPlugin as plugin } from "./plugin.ts";
import { serveVaultStore, VaultStore } from "./store.ts";
import { type Shown, sessionOwner, thingOwner, VaultEngine } from "./vault.ts";

const Switches = plugin.thingValue(ToolsKind, "switches", switchesValue(SWITCHES));
const READ = allow({}), EDIT = allow({ granted: ["edit"] });
const NOT_HERE: Admission<never> = deny("secrets: no session of yours there");

/** Whoever is in the session sees the names. Only who may change the session changes them, never its agent. */
const admit: Admit<typeof Vault, PiRoamPrincipal> = ({ session }, principal, self) => {
	const caller = callerOfPrincipal(principal), kind = self.get(WorkspaceKindOf, { workspace: session }).kind;
	return self.derive([kind, givesTo(self, session, caller)], ([of, answers]) => {
		if (of !== SessionWorkspace.name || !Object.hasOwn(answers, session)) return NOT_HERE;
		if (caller.kind === "agent") return caller.session === session ? READ : NOT_HERE;
		return answers[session]!.ticks.includes("rename") ? EDIT : READ;
	});
};
/** The session's own worker alone. */
const admitValues: Admit<typeof Values, PiRoamPrincipal> = ({ session }, principal, self) => {
	const caller = callerOfPrincipal(principal), kind = self.get(WorkspaceKindOf, { workspace: session }).kind;
	return self.derive([kind], ([of]) => (of === SessionWorkspace.name && caller.kind === "agent" && caller.session === session ? READ : NOT_HERE));
};

const ended = (ctx: Context) => new Promise<void>((done) => {
	if (ctx.abortSignal?.aborted) done();
	else ctx.abortSignal?.addEventListener("abort", () => done(), { once: true });
});

type Refs = { readonly secrets: Reference<typeof Secrets>; readonly store: Reference<typeof VaultStore>; readonly fileVault: Reference<typeof OneThing>; readonly globalVault: Reference<typeof OneThing> };
type Snapshot = { readonly secrets: readonly Kept[]; readonly effective: readonly EffectiveSecret[]; readonly inherited: readonly InheritedVault[]; readonly targets: readonly VaultTarget[]; readonly gone: readonly string[] };
const EMPTY: Snapshot = { secrets: [], effective: [], inherited: [], targets: [], gone: [] };

type Page<T> = { readonly items: readonly T[]; readonly next?: string | undefined };
async function all<T>(page: (at: { after?: string }) => Promise<Page<T>>): Promise<T[]> {
	const found: T[] = [];
	for (let after: string | undefined; ; ) {
		const { items, next } = await page(after === undefined ? {} : { after });
		found.push(...items);
		if (next === undefined) return found;
		after = next;
	}
}

export default defineFacet((host) => {
	host.serve(About, (_params, principal) => {
		if (principal.kind !== "person") throw forbidden("secrets: for people only");
		return { version: async () => VERSION };
	});
	serveVaultStore(host);
	serveToolSwitches(host, ToolsKind, SWITCHES, Switches);

	const ready = Promise.withResolvers<Refs>();
	const engine = new VaultEngine(
		{
			maxBytes: MAX_SECRET_VALUE_BYTES,
			put: async (thing, value, context) => {
				const { secrets, fileVault } = await ready.promise;
				await until(fileVault.thing, (id) => id !== "", context);
				const bytes = new TextEncoder().encode(value);
				try {
					return await secrets.put({ thing, value: bytes }, context);
				} finally {
					bytes.fill(0);
				}
			},
			get: async (thing, token, context) => {
				const { secrets } = await ready.promise;
				try {
					return { kind: "ok", value: await withSecret(secrets, { thing, token }, (bytes) => new TextDecoder().decode(bytes), context) };
				} catch (error) {
					if (valueUnavailable(error)) return { kind: "unavailable" };
					throw error;
				}
			},
			remove: async (thing, token, context) => {
				try {
					await (await ready.promise).secrets.remove({ thing, token }, context);
				} catch (error) {
					if (!valueUnavailable(error)) throw error;
				}
			},
			keepOnly: async (thing, tokens, context) => void (await (await ready.promise).secrets.keepOnly({ thing, tokens: [...tokens] }, context)),
		},
		{
			loadAll: async (context) => {
				const { store } = await ready.promise;
				return { entries: await all((at) => store.entries.all.page({}, 100, context, at)), gone: await all((at) => store.gone.all.page({}, 100, context, at)) };
			},
			putEntry: async (entry, context) => (await ready.promise).store.putEntry({ entry }, context),
			updateExpiry: async (args, context) => (await ready.promise).store.updateExpiry(args, context),
			deleteEntry: async (args, context) => void (await (await ready.promise).store.deleteEntry(args, context)),
			deleteOwner: async (owner, context) => void (await (await ready.promise).store.deleteOwner({ owner }, context)),
		},
		(what, error) => reportError(`secrets: ${what}`, error, BACKGROUND_CONTEXT),
	);
	/** Global's vault. In Pi Roam's own, the sessions' values are its, too: a session is no thing to bind them to. */
	const globalVault = async (context: Context): Promise<ThingId> => until((await ready.promise).globalVault.thing, (id) => id !== "", context);

	contribute(host, plugin.id("life"), (self) => {
		serveRequestTypes(self, [Ask]);
		// It is called again until it works.
		self.contribute(SessionRemoved, (session, ctx) => engine.forget(sessionOwner(session), ctx));
		const refs: Refs = { secrets: self.get(Secrets, {}), store: self.get(VaultStore, {}), fileVault: self.get(OneThing, { kind: FileVaultKind.name }), globalVault: self.get(OneThing, { kind: VaultKind.name }) };
		self.open(async (ctx) => {
			// Only here are they real: at an update Pi Roam first runs this function with stand-ins, whose pages never end.
			ready.resolve(refs);
			await engine.open(ctx);
		}, () => engine.close());
	});

	thingServer(host, VaultKind, {
		implement: ({ thing, self }) => {
			const owner = thingOwner(thing), shown = self.writable<Shown>({ secrets: [], gone: [] });
			self.open(async (ctx) => {
				await engine.open(ctx);
				shown.set(engine.shown(owner));
			}, () => {});
			self.onLive(async (ctx) => {
				const stop = engine.follow((whose) => {
					if (whose === owner) shown.set(engine.shown(owner));
				});
				shown.set(engine.shown(owner));
				await ended(ctx);
				stop();
			});
			return {
				secrets: () => self.derive([shown], ([now]) => [...now.secrets]),
				gone: () => self.derive([shown], ([now]) => [...now.gone]),
				save: async ({ secrets }, ctx) => (await engine.save(owner, thing, secrets, null, ctx), null),
				renew: async ({ name }, ctx) => (await engine.renew(owner, name, ctx), null),
				setExpiry: async ({ name, ttlMs }, ctx) => (await engine.setExpiry(owner, name, ttlMs, ctx), null),
				remove: async ({ name }, ctx) => (await engine.remove(owner, name, ctx), null),
			};
		},
		deleted: (thing, ctx) => engine.forget(thingOwner(thing), ctx),
	});

	host.serve(
		Vault,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal), own = sessionOwner(session), things = self.get(Things, {});
			const agentAnswers = givesTo(self, session, { kind: "agent", session }), callerAnswers = givesTo(self, session, caller);
			const located = self.get(Locate, { ...NOT_ASKED, workspace: session }).located;
			const listed = self.get(ThingsList, { workspace: session, kind: VaultKind.name, from: "" }).list;
			const snapshot = self.writable<Snapshot>(EMPTY);

			const path = (): readonly PathRow[] => (located.value.kind === "ready" ? located.value.path : []);
			const placed = (workspace: WorkspaceId) => {
				const row = path().find((each) => each.workspace === workspace), isGlobal = row?.kind === Pi.name;
				return { workspace, place: isGlobal ? "Global" : (row?.name ?? ""), isGlobal };
			};
			const rowsNow = async (ctx: Context): Promise<readonly ThingListRow[]> => {
				const watch = await listed.watch(ctx);
				try {
					return watch.value.rows;
				} finally {
					await watch.stop();
				}
			};
			/** What the caller may do with `thing` in `workspace`, asked there: a session below may be given less. */
			const answer = (workspace: WorkspaceId, thing: ThingId | WorkspaceId, ctx: Context) => things.answerOf({ workspace, thing: thing as ThingId, callerKey: callerKeyOf(caller) }, ctx);
			const mayEdit = async (workspace: WorkspaceId, thing: ThingId, ctx: Context) => {
				const found = await answer(workspace, thing, ctx);
				return found?.kind === VaultKind.name && found.ticks.includes("edit");
			};
			const mayMakeIn = async (workspace: WorkspaceId, ctx: Context) => {
				const makes = (await answer(workspace, workspace, ctx))?.makes;
				return makes !== undefined && makes !== null && mayMake(makes, VaultKind);
			};

			const look = async (ctx: Context): Promise<Snapshot> => {
				const rows = await rowsNow(ctx), homeOf = (row: ThingListRow | undefined) => row?.from ?? session, mine = engine.shown(own);
				const effective = new Map<string, EffectiveSecret>(), gone = new Set<string>();
				const add = (from: Shown, scope: EffectiveSecret["scope"], place: string) => {
					for (const name of from.gone) gone.add(name);
					for (const secret of from.secrets) effective.set(secret.name, { ...secret, scope, place });
				};
				for (const thing of usable()) {
					const home = placed(homeOf(rows.find((row) => row.thing === thing)));
					add(engine.shown(thingOwner(thing)), home.isGlobal ? "global" : home.workspace === session ? "session" : "workspace", home.place);
				}
				add(mine, "session", "");
				const inherited: InheritedVault[] = [], targets: VaultTarget[] = [];
				if (caller.kind === "person") {
					for (const row of rows.filter(({ hidden }) => !hidden).reverse()) {
						if (!callerAnswers.value[row.thing]?.ticks.includes("read")) continue;
						const home = placed(homeOf(row));
						inherited.push({ ...home, thing: row.thing, name: row.name, canEdit: await mayEdit(home.workspace, row.thing, ctx), secrets: [...engine.shown(thingOwner(row.thing)).secrets] });
					}
					for (const { workspace } of path().slice(0, -1).reverse()) {
						const there = rows.find((row) => row.from === workspace);
						if (there === undefined ? await mayMakeIn(workspace, ctx) : !there.hidden && (await mayEdit(workspace, there.thing, ctx))) targets.push({ ...placed(workspace), thing: there?.thing ?? null });
					}
				}
				return { secrets: mine.secrets, effective: [...effective.values()], inherited, targets, gone: [...gone].filter((name) => !effective.has(name)) };
			};
			/** The vaults above that the session's agent may use, farthest first. */
			const usable = (): ThingId[] => usableOf(agentAnswers.value);
			const lookAgain = async (ctx: Context) => snapshot.set(await look(ctx));

			self.open(async (ctx) => {
				await engine.open(ctx);
				await lookAgain(ctx);
			}, () => {});
			self.onLive(async (ctx) => {
				let running = false, again = false;
				const refresh = async () => {
					again = true;
					if (running) return;
					running = true;
					try {
						while (again && !ctx.abortSignal?.aborted) {
							again = false;
							await lookAgain(ctx);
						}
					} catch (error) {
						if (!ctx.abortSignal?.aborted) reportError("secrets: what a session has could not be read", error, ctx);
					} finally {
						running = false;
					}
				};
				const stop = engine.follow((whose) => {
					if (whose === own || whose.startsWith("thing:")) void refresh();
				});
				const watches = await Promise.all([listed.watch(ctx), located.watch(ctx), agentAnswers.watch(ctx), callerAnswers.watch(ctx)]);
				for (const watch of watches) watch.start(async () => refresh());
				void refresh();
				await ended(ctx);
				stop();
				await Promise.allSettled(watches.map((watch) => watch.stop()));
			});

			/** Whose secret is meant: the session's, or that of a vault above it which this person may change. */
			const ownerFor = async (thing: ThingId | undefined, ctx: Context): Promise<string> => {
				if (thing === undefined) return own;
				const row = (await rowsNow(ctx)).find((each) => each.thing === thing && !each.hidden);
				if (!row || !(await mayEdit(row.from ?? session, thing, ctx))) throw forbidden("secrets: you can't change that vault");
				return thingOwner(thing);
			};
			/** The vault of a place above, made if there is none. */
			const vaultAt = async (workspace: WorkspaceId, thing: ThingId | undefined, ctx: Context): Promise<ThingId> => {
				if (caller.kind !== "person") throw forbidden("secrets: for people only");
				const there = path().find((row) => row.workspace === workspace);
				if (!there) throw forbidden("secrets: that place is not above this session");
				const row = (await rowsNow(ctx)).find((each) => (each.from ?? session) === workspace && (thing === undefined || each.thing === thing));
				if (row?.hidden) throw forbidden("secrets: that vault is disabled in this session");
				const found = row?.thing ?? (there.kind === Pi.name && thing === undefined ? await globalVault(ctx) : undefined);
				if (found !== undefined) {
					if (!(await mayEdit(workspace, found, ctx))) throw forbidden("secrets: you can't change that vault");
					return found;
				}
				if (thing !== undefined || workspace === (session as WorkspaceId) || !(await mayMakeIn(workspace, ctx))) throw forbidden("secrets: you can't make a vault there");
				return (await makeThing(things, VaultKind, { workspace, name: "Secrets", input: {}, by: { kind: "person", person: caller.person } }, ctx)).thing as ThingId;
			};
			/** A session's own are never for good: nobody would look for them there. */
			const notForGood = (secrets: readonly Pick<SecretInput, "name" | "ttlMs">[]) => {
				const wrong = secrets.find(({ ttlMs }) => ttlMs === null);
				if (wrong) throw invalid("args", `${wrong.name} can't stay in a session for good: choose a place above it`);
			};
			/** Does it, and shows it before it answers. */
			const done = async (work: Promise<void>, ctx: Context) => {
				await work;
				await lookAgain(ctx);
				return null;
			};

			return {
				secrets: self.derive([snapshot], ([now]) => [...now.secrets]),
				effective: self.derive([snapshot], ([now]) => [...now.effective]),
				inherited: self.derive([snapshot], ([now]) => [...now.inherited]),
				targets: self.derive([snapshot], ([now]) => [...now.targets]),
				gone: self.derive([snapshot], ([now]) => [...now.gone]),
				save: async ({ secrets, target }, ctx) => {
					if (target === undefined) {
						notForGood(secrets);
						return done(engine.save(own, await globalVault(ctx), secrets, TTL, ctx), ctx);
					}
					const thing = await vaultAt(target.workspace, target.thing, ctx);
					return done(engine.save(thingOwner(thing), thing, secrets, null, ctx), ctx);
				},
				renew: async ({ name, thing }, ctx) => done(engine.renew(await ownerFor(thing, ctx), name, ctx), ctx),
				setExpiry: async ({ name, ttlMs, thing }, ctx) => {
					if (thing === undefined) notForGood([{ name, ttlMs }]);
					return done(engine.setExpiry(await ownerFor(thing, ctx), name, ttlMs, ctx), ctx);
				},
				promote: async ({ name, workspace, thing }, ctx) => {
					const to = await vaultAt(workspace, thing, ctx);
					return done(engine.promote(own, name, thingOwner(to), to, ctx), ctx);
				},
				remove: async ({ name, thing }, ctx) => done(engine.remove(await ownerFor(thing, ctx), name, ctx), ctx),
			};
		},
		{ admit, untraced: true },
	);

	host.serve(
		Values,
		({ session }, _principal, _admitted, self) => {
			const answers = givesTo(self, session, { kind: "agent", session });
			return { take: async (_args, ctx) => engine.take([...usableOf(answers.value).map(thingOwner), sessionOwner(session)], ctx) };
		},
		{ admit: admitValues, untraced: true },
	);
});

/** The vaults among what an agent is given, farthest first. */
function usableOf(answers: Readonly<Record<string, { readonly kind: string; readonly ticks: readonly string[]; readonly depth: number }>>): ThingId[] {
	return Object.entries(answers)
		.filter(([, { kind, ticks }]) => kind === VaultKind.name && ticks.includes("use"))
		.sort(([a, one], [b, two]) => two.depth - one.depth || a.localeCompare(b))
		.map(([thing]) => thing as ThingId);
}

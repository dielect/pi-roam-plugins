import { allow, BACKGROUND_CONTEXT, constant, contribute, defineFacet, deny, forbidden, keyed, method, obj, str, type Reference } from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, Connection, connectionFetch, givesTo, piEnvDaemons, placedFolder, RemoteExecutionEnv, remoteUploadsDir, thingServer } from "@earendil-works/pi-roam/v1/server";
import { keptTerminals, machineAvailable, machineGone, MachineHosts, machineStatus } from "@earendil-works/pi-roam/v1/server/environments";
import { About, Sandbox, SandboxId, Way, Ways } from "./contract.ts";
import { daemonOf } from "./daemon.ts";
import { E2B, E2BError, inSandbox } from "./e2b.ts";
import { companion } from "./plugin.ts";

const VERSION = "0.1.0";

/** What stands behind each machine: E2B's name of its sandbox, "" until it is made. */
const Made = obj({ template: str(), sandbox: str() });
const Sandboxes = companion.document("sandboxes", {
	schema: Made,
	version: 1,
	keyed: true,
	persist: true,
	// No template a machine can have: a write that changes nothing makes no record.
	initial: () => ({ template: "", sandbox: "" }),
	checkpointWhen: () => true,
});
const Keeper = companion.local("keeper", {
	version: 1,
	params: {},
	members: {
		all: keyed(Made),
		plan: method(obj({ thing: SandboxId, template: str() })),
		wake: method(obj({ thing: SandboxId }), Way),
		remove: method(obj({ thing: SandboxId })),
	},
});

/** The key is the server's alone: for now from its own environment. */
function e2b(): E2B {
	const key = process.env.E2B_API_KEY;
	if (key === undefined || key === "") throw new Error("companion: this Pi has no E2B key");
	return new E2B(key, process.env.E2B_API_URL);
}

export default defineFacet((host) => {
	host.serve(About, (_params, principal) => {
		if (principal.kind !== "person") throw forbidden("companion: for people only");
		return { version: async () => VERSION };
	});

	host.serve(Keeper, (_params, self) => {
		const all = self.document(Sandboxes);
		// One after another for each: two that come at once make no two sandboxes.
		const turns = new Map<string, Promise<unknown>>();
		const inTurn = <T>(thing: string, run: () => Promise<T>): Promise<T> => {
			const next = (turns.get(thing) ?? Promise.resolve()).then(run, run);
			turns.set(thing, next);
			void next.catch(() => {}).then(() => turns.get(thing) === next && turns.delete(thing));
			return next;
		};
		return {
			all,
			plan: async ({ thing, template }, ctx) => {
				await all.change(thing, (draft) => void (draft.template = template), ctx);
				return null;
			},
			wake: ({ thing }, ctx) =>
				inTurn(thing, async () => {
					const now = await all.get(thing, ctx);
					if (now === undefined) throw new Error("companion: the sandbox is gone");
					if (now.sandbox !== "") {
						return e2b().wake(now.sandbox).catch((error) => {
							// Never another in its place without a word: what was in it is lost.
							if (error instanceof E2BError && error.status === 404) throw new Error("companion: E2B no longer has this sandbox, or what was in it");
							throw error;
						});
					}
					const way = await e2b().create(now.template, { by: "pi-roam-companion", machine: thing });
					try {
						await all.change(thing, (draft) => void (draft.sandbox = way.sandbox), ctx);
					} catch (error) {
						await e2b().remove(way.sandbox);
						throw error;
					}
					return way;
				}),
			remove: ({ thing }, ctx) =>
				inTurn(thing, async () => {
					const now = await all.get(thing, ctx);
					if (now !== undefined && now.sandbox !== "") await e2b().remove(now.sandbox);
					await all.retire(thing, ctx);
					return null;
				}),
		};
	});

	thingServer(host, Sandbox, {
		implement: ({ thing, self }) => ({ status: machineStatus(self, thing) }),
		making: async ({ thing, input }, ctx) => {
			await (await ctx.get(Keeper, {})).plan({ thing, template: input.template ?? "base" }, ctx);
		},
		deleted: async (thing, ctx) => {
			await machineGone(thing, ctx);
			await (await ctx.get(Keeper, {})).remove({ thing }, ctx);
		},
	});

	contribute(host, companion.id("hosts"), (part) => {
		const keeper: Reference<typeof Keeper> = part.get(Keeper, {});
		part.contribute(MachineHosts, {
			kind: Sandbox.name,
			connect: async (machine, context) => {
				const thing = machine as unknown as SandboxId, wake = () => keeper.wake({ thing }, BACKGROUND_CONTEXT);
				const connection = new Connection({
					transport: async (token, events, signal) => inSandbox(await wake(), await daemonOf(piEnvDaemons().for({ platform: "linux", arch: "x64" })), token, events, signal, wake),
				});
				try {
					const info = await connection.info(context.abortSignal), env = new RemoteExecutionEnv({ connection, id: `shanhai.companion:${machine}`, cwd: "/" });
					const home = await placedFolder(env, info.home, context);
					if (!home.ok) throw home.error;
					const http = connectionFetch(connection);
					return {
						host: { env, hidden: [], platform: "posix", home: home.value, uploads: remoteUploadsDir(info), terminals: keptTerminals(connection), fetch: http.fetch },
						close: () => {
							http.close();
							void connection.close();
						},
					};
				} catch (error) {
					void connection.close();
					throw error;
				}
			},
		});
	});

	const REFUSED = deny("companion: not an agent working in this sandbox here"), WORKS = allow({});
	host.serve(Ways, ({ machine }, _principal, _admitted, self) => {
		const keeper = self.get(Keeper, {});
		return { check: async () => null, wake: (ctx) => keeper.wake({ thing: machine }, ctx) };
	}, {
		// A session's agents alone, for as long as they may work there.
		admit: ({ workspace, machine }, principal, self) => {
			const caller = callerOfPrincipal(principal);
			if (caller.kind !== "agent") return constant(REFUSED);
			return self.derive([givesTo(self, workspace, caller)], ([answers]) => {
				const answer = Object.hasOwn(answers, machine) ? answers[machine] : undefined;
				return answer?.kind === Sandbox.name && machineAvailable(caller, answer) ? WORKS : REFUSED;
			});
		},
	});
});

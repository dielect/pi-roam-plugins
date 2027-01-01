import { allow, BACKGROUND_CONTEXT, constant, contribute, defineFacet, deny, epochOf, forbidden, type Reference } from "@earendil-works/pi-roam/v1";
import { admitOwner, callerOfPrincipal, Connection, connectionFetch, givesTo, piEnvDaemons, placedFolder, RemoteExecutionEnv, remoteUploadsDir, thingServer } from "@earendil-works/pi-roam/v1/server";
import { keptTerminals, machineAvailable, machineGone, MachineHosts, machineStatus } from "@earendil-works/pi-roam/v1/server/environments";
import { About, Account, Key, Sandbox, type SandboxId, Ways } from "./contract.ts";
import { daemonOf } from "./daemon.ts";
import { TEMPLATES } from "./e2b.ts";
import { Keeper, serveKeeper } from "./keeper.ts";
import { companion } from "./plugin.ts";
import { restingConnection } from "./resting.ts";
import { serveStarts } from "./starts.ts";

const VERSION = "0.11.0";

export default defineFacet((host) => {
	host.serve(About, (_params, principal) => {
		if (principal.kind !== "person") throw forbidden("companion: for people only");
		return { version: async () => VERSION };
	});

	serveKeeper(host);
	serveStarts(host);

	thingServer(host, Sandbox, {
		implement: ({ thing, self }) => {
			const keeper = self.get(Keeper, {}), row = self.liveQuery(keeper.rows.one, { thing }, { first: 1 });
			return {
				status: machineStatus(self, thing),
				trouble: self.derive([row, keeper.status], ([{ rows }, { from }]) => {
					const trouble = rows[0]?.trouble ?? "none";
					return from === "none" && trouble !== "gone" ? "no-key" as const : trouble;
				}),
				life: self.derive([row], ([{ rows }]) => ({ phase: rows[0]?.phase ?? "none", turn: rows[0]?.turn ?? 0, at: epochOf(rows[0]?.at ?? 0) })),
				size: self.derive([row], ([{ rows }]) => (["standard", "large"] as const).find((size) => TEMPLATES[size] === rows[0]?.template) ?? "other" as const),
				look: (ctx) => keeper.look({ thing }, ctx),
				wakeNow: async (ctx) => {
					await keeper.wake({ thing }, ctx);
					return null;
				},
			};
		},
		making: async ({ thing, workspace, input }, ctx) => {
			await (await ctx.get(Keeper, {})).plan({ thing, template: TEMPLATES[input.size], home: workspace }, ctx);
		},
		deleted: async (thing, ctx) => {
			await machineGone(thing, ctx);
			await (await ctx.get(Keeper, {})).remove({ thing }, ctx);
		},
	});

	thingServer(host, Account, { implement: () => ({}) });
	host.serve(Key, (_params, _principal, _admitted, self) => {
		const keeper = self.get(Keeper, {});
		return { status: keeper.status, check: (ctx) => keeper.check(ctx), keep: (asked, ctx) => keeper.keep(asked, ctx), remove: (asked, ctx) => keeper.forget(asked, ctx) };
	}, { admit: admitOwner });

	/** This server's own connections, by sandbox: a session's work wakes theirs too. */
	const stirs = new Map<string, () => void>();
	contribute(host, companion.id("hosts"), (part) => {
		const keeper: Reference<typeof Keeper> = part.get(Keeper, {});
		part.contribute(MachineHosts, {
			kind: Sandbox.name,
			connect: async (machine, context) => {
				const thing = machine as unknown as SandboxId, wake = () => keeper.wake({ thing }, BACKGROUND_CONTEXT);
				const { connection, stir } = restingConnection(Connection, wake, () => daemonOf(piEnvDaemons().for({ platform: "linux", arch: "x64" })));
				try {
					const info = await connection.info(context.abortSignal), env = new RemoteExecutionEnv({ connection, id: `shanhai.companion:${machine}`, cwd: "/" });
					const home = await placedFolder(env, info.home, context);
					if (!home.ok) throw home.error;
					const http = connectionFetch(connection);
					stirs.set(machine, stir);
					return {
						host: { env, hidden: [], platform: "posix", home: home.value, uploads: remoteUploadsDir(info), terminals: keptTerminals(connection), fetch: http.fetch },
						close: () => {
							if (stirs.get(machine) === stir) stirs.delete(machine);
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
		return { check: async () => null, wake: async (ctx) => {
			const way = await keeper.wake({ thing: machine }, ctx);
			stirs.get(machine)?.();
			return way;
		} };
	}, {
		// A session's agents alone, for as long as they may work there.
		admit: ({ workspace, machine }, principal, self) => {
			const caller = callerOfPrincipal(principal);
			if (caller.kind !== "agent") return constant(REFUSED);
			const keeper = self.get(Keeper, {});
			return self.derive([givesTo(self, workspace, caller), self.liveQuery(keeper.rows.one, { thing: machine }, { first: 1 })], ([answers, { rows }]) => {
				const answer = Object.hasOwn(answers, machine) ? answers[machine] : undefined;
				// Wherever the thing may be moved to, it is its own session's alone.
				return answer?.kind === Sandbox.name && rows[0]?.home === workspace && machineAvailable(caller, answer) ? WORKS : REFUSED;
			});
		},
	});
});

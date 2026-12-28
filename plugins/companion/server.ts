import { allow, BACKGROUND_CONTEXT, constant, contribute, defineFacet, deny, forbidden, type Reference } from "@earendil-works/pi-roam/v1";
import { admitOwner, callerOfPrincipal, Connection, connectionFetch, givesTo, piEnvDaemons, placedFolder, RemoteExecutionEnv, remoteUploadsDir, thingServer } from "@earendil-works/pi-roam/v1/server";
import { keptTerminals, machineAvailable, machineGone, MachineHosts, machineStatus } from "@earendil-works/pi-roam/v1/server/environments";
import { About, Account, Key, Sandbox, type SandboxId, Ways } from "./contract.ts";
import { daemonOf } from "./daemon.ts";
import { inSandbox } from "./e2b.ts";
import { Keeper, serveKeeper } from "./keeper.ts";
import { companion } from "./plugin.ts";
import { serveStarts } from "./starts.ts";

const VERSION = "0.2.0";

export default defineFacet((host) => {
	host.serve(About, (_params, principal) => {
		if (principal.kind !== "person") throw forbidden("companion: for people only");
		return { version: async () => VERSION };
	});

	serveKeeper(host);
	serveStarts(host);

	thingServer(host, Sandbox, {
		implement: ({ thing, self }) => {
			const keeper = self.get(Keeper, {});
			return {
				status: machineStatus(self, thing),
				gone: () => self.derive([self.liveQuery(keeper.rows.one, { thing }, { first: 1 })], ([{ rows }]) => rows[0]?.gone ?? false),
				renew: (ctx) => keeper.renew({ thing }, ctx),
			};
		},
		making: async ({ thing, input }, ctx) => {
			await (await ctx.get(Keeper, {})).plan({ thing, template: input.template ?? "base" }, ctx);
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

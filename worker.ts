import { type Context, contribute, defineFacet, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Connection, chord, connectionFetch, openProcess, piEnvDaemons, RemoteExecutionEnv, remoteUploadsDir } from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Sandbox, type SandboxId, type Way, Ways } from "./contract.ts";
import { daemonOf } from "./daemon.ts";
import { inSandbox } from "./e2b.ts";
import { companion } from "./plugin.ts";

type Kept = { readonly connection: Connection; readonly http: ReturnType<typeof connectionFetch> };

/** This worker's connections, one to each sandbox. */
class Connections {
	readonly #kept = new Map<string, Kept>();
	/** Asked at each use, so a right that was taken away opens nothing more. */
	async to(machine: string, workspace: WorkspaceId, context: Context): Promise<Kept> {
		const params = { workspace, machine: machine as unknown as SandboxId };
		await chord(async (ctx) => (await ctx.get(Ways, params)).check(ctx), context);
		const key = `${machine} ${workspace}`, kept = this.#kept.get(key);
		if (kept !== undefined) return kept;
		// The connection outlives the call that first needed it.
		const lasting: Context = { abortSignal: undefined, telemetry: context.telemetry, value: (key) => context.value(key), toString: () => "companion connection" };
		const wake = () => chord(async (ctx): Promise<Way> => (await ctx.get(Ways, params)).wake(ctx), lasting);
		const connection = new Connection({
			transport: async (token, events, signal) => inSandbox(await wake(), await daemonOf(piEnvDaemons().for({ platform: "linux", arch: "x64" })), token, events, signal, wake),
		});
		const next = { connection, http: connectionFetch(connection) };
		this.#kept.set(key, next);
		return next;
	}
	close(): void {
		for (const { connection, http } of this.#kept.values()) {
			http.close();
			void connection.close();
		}
		this.#kept.clear();
	}
}

export default defineFacet((host, self) => {
	thingHarness(self, Sandbox);
	contribute(host, companion.id("envs"), (part) => {
		const all = part.open(async () => new Connections(), (opened) => opened.close());
		part.contribute(MachineEnvs, [
			{
				kind: Sandbox.name,
				env: async (machine, workspace, { folder }, context) =>
					new RemoteExecutionEnv({ connection: (await all.value.to(machine, workspace, context)).connection, id: `shanhai.companion:${machine}`, cwd: folder }),
				process: async (machine, workspace, { folder }, options, context) => openProcess((await all.value.to(machine, workspace, context)).connection, { ...options, cwd: folder }),
				fetch: async (machine, workspace, input, init, context) => (await all.value.to(machine, workspace, context)).http.fetch(input, init),
				uploads: async (machine, workspace, context) => remoteUploadsDir(await (await all.value.to(machine, workspace, context)).connection.info(context.abortSignal)),
			},
		]);
	});
});

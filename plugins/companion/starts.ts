// Sessions made with a sandbox in them. The caller is asked once whether they may; everything after that is the server's
// own work in their name, each step written down, so that it goes on without them and through a restart.
import { allow, type Context, constant, type Ctx, deny, epochOf, evolveTable, type FacetHost, forbidden, idOf, int, isChordError, json, method, obj, oneOf, opt, PersonId, type PiRoamPrincipal, query, str, ThingsList, unknown, until, Workspace, WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { machineHome } from "@earendil-works/pi-roam/v1/server/environments";
import { AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { Sandbox, type SandboxId, Size, Starts } from "./contract.ts";
import { Keeper, noKey } from "./keeper.ts";
import { companion } from "./plugin.ts";

/** One start: `session` "" until it is made. From `sending` on the message may have arrived, and nothing is taken back. */
const Begun1 = companion.table("begun", {
	version: 1,
	columns: {
		id: str(), person: PersonId, called: str(), place: WorkspaceId, name: str(), text: str(), model: json(unknown(), { version: 1 }),
		session: str(), step: str<"making" | "sending" | "sent">(), at: int(),
	},
	key: ["id"],
});
const Begun = evolveTable(Begun1, (table) => table.add("size", str<Size>({ default: "standard" })));
const Starter = companion.local("starter", {
	version: 1,
	params: {},
	members: {
		look: method(obj({ id: str() }), obj({ step: oneOf("none", "making", "sending", "sent"), session: opt(WorkspaceId) })),
		begin: method(obj({ id: str(), person: PersonId, called: str(), place: WorkspaceId, name: str(), text: str(), model: opt(unknown()), size: Size }), obj({ session: WorkspaceId })),
	},
});

/** One not yet sent is finished after a restart this soon; later nobody waits for it any more. */
const SOON = 10 * 60_000;
/** For so long the same request is known again. */
const KNOWN = 24 * 60 * 60_000;

export function serveStarts(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Starter, (_params, self) => {
		const all = self.table(Begun), runtime = self.registry(ServerRuntime), keeper = self.get(Keeper, {});
		const running = new Map<string, Promise<{ session: WorkspaceId }>>();
		// Its own: a caller's ends with their connection.
		let own: (context: Context) => void = () => {};
		const live = new Promise<Context>((resolve) => void (own = resolve));

		const read = async (id: string) => self.tx((tx) => tx.get(all, { id }), await live);
		const note = async (id: string, to: { session?: string; step?: "sending" | "sent"; text?: string }) => self.tx(async (tx) => void tx.update(all, { id }, to), await live);
		const drop = async (id: string) => self.tx(async (tx) => void tx.delete(all, { id }), await live);
		const asServer = async <T>(work: (root: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => runtime.value.host.root(work, await live);

		/** With the session its sandbox goes too. */
		const clean = (id: string) =>
			asServer(async (root) => {
				const row = await read(id);
				if (row !== undefined && row.session !== "") {
					const above = withTicks(await root.get(Workspace, { workspace: row.place }), "move");
					await above?.removeWorkspace({ workspace: row.session as WorkspaceId }, root);
				}
				await drop(id);
			});

		const work = (id: string) =>
			asServer(async (root) => {
				const row = (await read(id))!, things = await root.get(Things, {}), by = { kind: "person", person: row.person } as const;
				if (row.step === "sent") return { session: row.session as WorkspaceId };
				const device = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value;
				let session = row.session as WorkspaceId;
				if (row.session === "") {
					const make = async (location: object) =>
						(await things.makeWorkspace({ kind: SessionWorkspace.name, workspace: row.place, name: row.name, by, input: { nameFromFirstMessage: true, ...(row.model === null ? {} : { model: row.model }), ...location } }, root)).workspace;
					// It begins in a folder that is there: a new one would stay on the computer, empty. Who may not use that computer
					// begins nowhere, by leaving it out.
					session = await make({ location: { kind: "folder", location: { machine: device, folder: runtime.value.home } } }).catch((error) => {
						if (!isChordError(error)) throw error;
						return make({});
					});
					await note(id, { session });
				}
				if (row.step === "making") {
					// The same one again by its key.
					const { thing } = await things.make({ kind: Sandbox.name, workspace: session, name: "E2B", input: { size: row.size }, by, key: `start:${session}` }, root);
					// First by itself: what E2B says of it is lost behind a machine that can't be reached.
					await keeper.wake({ thing: thing as SandboxId }, root);
					const home = await machineHome(session, thing as never, root);
					if (home === null) throw new Error("companion: the new sandbox has no home folder");
					const agents = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "here" }), agent = idOf(AgentKind, (await until(agents.list, ({ rows }) => rows.length > 0, root)).rows[0]!)!;
					await withTicks(await root.get(AgentKind.contract, { workspace: session, thing: agent }), "configure")!.moveLocation({ location: { machine: thing as never, folder: home } }, root);
					// Its agents stay in there; a person can let them out.
					await withTicks(await root.get(Workspace, { workspace: session }), "hide")!.hideThing({ thing: device, shown: false }, root);
					await note(id, { step: "sending" });
				}
				await (await root.get(SessionControl, { session: session as never })).send({ text: row.text, author: { kind: "person", person: row.person, name: row.called }, requestId: `start:${id}` }, root);
				await note(id, { step: "sent", text: "" });
				return { session };
			});

		const run = (id: string): Promise<{ session: WorkspaceId }> => {
			const now = running.get(id);
			if (now !== undefined) return now;
			const next = work(id).catch(async (error) => {
				// The plugin or the server stops: the next one goes on with it.
				if ((await live).abortSignal?.aborted === true) throw error;
				const row = await read(id);
				// It may have arrived: the same request again finds out.
				if (row === undefined || row.step === "making" || isChordError(error, "invalid") || isChordError(error, "forbidden")) await clean(id);
				throw error;
			}).finally(() => running.delete(id));
			running.set(id, next);
			return next;
		};

		self.onLive(async (ctx) => {
			own(ctx);
			const now = epochOf(Date.now()), left = await self.tx(async (tx) => {
				const rows: { id: string; step: string; at: number }[] = [];
				for await (const { id, step, at } of tx.rows(all, query(Begun))) rows.push({ id, step, at });
				return rows;
			}, ctx);
			for (const { id, step, at } of left) {
				if (step === "sent") {
					if (now - at > KNOWN) await drop(id);
				} else if (step === "making" && now - at > SOON) await clean(id).catch((error) => console.error(`companion: a start left over can't be cleared: ${error.message}`));
				else void run(id).catch((error) => console.error(`companion: a start could not be finished: ${error.message}`));
			}
		});
		return {
			look: async ({ id }) => {
				const row = await read(id);
				return row === undefined ? { step: "none" } : { step: row.step, ...(row.step === "sent" ? { session: row.session as WorkspaceId } : {}) };
			},
			begin: async ({ model, ...asked }) => {
				await self.tx(async (tx) => {
					if ((await tx.get(all, { id: asked.id })) === undefined) tx.put(all, { ...asked, model: (model ?? null) as never, session: "", step: "making", at: Date.now() });
				}, await live);
				return run(asked.id);
			},
		};
	});

	host.serve(Starts, (_params, principal, _admitted, self) => {
		const starter = self.get(Starter, {}), keeper = self.get(Keeper, {});
		return {
			ready: self.derive([keeper.status], ([{ from }]) => from !== "none"),
			look: async ({ requestId }, ctx) => {
				if (principal.kind !== "person") throw forbidden("companion: for people only");
				return starter.look({ id: `${principal.person} ${requestId}` }, ctx);
			},
			start: async ({ place, requestId, ...asked }, ctx) => {
				if (principal.kind !== "person") throw forbidden("companion: for people only");
				if (keeper.status.value.from === "none") throw noKey();
				// As the caller: what comes after is not checked against them again.
				const here = withTicks(await ctx.get(Workspace, { workspace: place }), "present"), makes = here === undefined ? [] : await until(here.makes, () => true, ctx);
				if (!makes.includes(SessionWorkspace.name)) throw forbidden("companion: no sessions of yours here");
				return starter.begin({ ...asked, place, id: `${principal.person} ${requestId}`, person: principal.person, called: principal.name }, ctx);
			},
		};
	}, { admit: (_params, principal) => constant(principal.kind === "person" ? allow({}) : deny("companion: for people only")) });
}

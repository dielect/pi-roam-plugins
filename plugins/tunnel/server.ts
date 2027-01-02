import { allow, BACKGROUND_CONTEXT, callerKeyOf, constant, contribute, type Ctx, defineFacet, deny, forbidden, type PiRoamPrincipal, until, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { callerKey, Gives, Http, OwnerAccess, RolePersons, ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { About, Doors, type Found, LanKind, SWITCHES, VERSION, type Why } from "./contract.ts";
import { Entries, Phones, Refusal } from "./entries.ts";
import { tunnel } from "./plugin.ts";

/** What was switched off stays off; the tools that came with a later version are on. */
const Switches = tunnel.thingValue(LanKind, "switches", { ...switchesValue(SWITCHES), version: 3, migrate: (old) => old as never });
/** How often it is looked at whether those who write in a session are still the same, in ms, while it has entries. */
const LOOKS = 5000;
type Context = Ctx<PiRoamPrincipal>;

const as = (person: string) => callerKey({ kind: "person", person, name: "" } as PiRoamPrincipal);
const writes = async (session: WorkspaceId, person: string, ctx: Context) =>
	(await until((await ctx.get(SessionAccess, { session, callerKey: as(person) } as never)).answer, () => true, ctx))?.ticks.includes("send") === true;
const owns = async (person: string, ctx: Context) => until((await ctx.get(OwnerAccess, { callerKey: as(person) })).owner, () => true, ctx);

/**
 * Whose phone a session's agents may use: the one person's who writes there, asked of the server itself. Whoever else
 * could write there could send the agents into that person's home, so then it is nobody's. An owner is let pass: they
 * have this whole computer, and the entries on it, anyway.
 */
async function whose(session: WorkspaceId, phones: Phones, ctx: Context): Promise<{ why: Why; person: string }> {
	const there = phones.people();
	if (there.length === 0) return { why: "off", person: "" };
	const everybody = await until((await ctx.get(RolePersons, { workspace: "" as WorkspaceId })).persons, () => true, ctx);
	const writers: string[] = [];
	for (const person of everybody) if (await writes(session, person, ctx)) writers.push(person);
	const able = there.filter((person) => writers.includes(person));
	if (able.length === 0) return { why: "off", person: "" };
	const guests: string[] = [];
	for (const person of writers) if (!(await owns(person, ctx))) guests.push(person);
	const [one, ...more] = able.filter((person) => guests.every((guest) => guest === person));
	return one === undefined || more.length > 0 ? { why: "shared", person: "" } : { why: "", person: one };
}

export default defineFacet((host) => {
	serveToolSwitches(host, LanKind, SWITCHES, Switches);
	host.serve(About, (_params, principal) => {
		if (principal.kind !== "person") throw forbidden("tunnel: for people only");
		return { version: async () => VERSION };
	});

	const sessions = new Map<WorkspaceId, Entries>();
	const drop = (session: WorkspaceId) => {
		sessions.get(session)?.close();
		sessions.delete(session);
	};
	const phones = new Phones((person) => {
		for (const [session, entries] of sessions) if (entries.person === person) drop(session);
	});

	contribute(host, tunnel.id("sockets"), (part) => {
		const runtime = part.registry(ServerRuntime);
		let looking = false;
		part.open(async () => setInterval(() => {
			if (looking || sessions.size === 0) return;
			looking = true;
			void runtime.value.host.root(async (ctx) => {
				for (const [session, { person }] of [...sessions]) {
					// Merely out of reach, a phone is back in a moment, and nothing leads anywhere meanwhile.
					if (phones.of(person) !== undefined && (await whose(session, phones, ctx)).person !== person) drop(session);
				}
			}, BACKGROUND_CONTEXT).catch(() => {}).finally(() => (looking = false));
		}, LOOKS), (clock) => {
			clearInterval(clock);
			phones.close();
		});
		const closed = (socket: { on(what: "close", then: () => void): unknown }) => new Promise<void>((done) => socket.on("close", () => done()));
		const caller = ({ principal }: { readonly principal: unknown }) => {
			const who = principal as PiRoamPrincipal | undefined;
			if (who?.kind !== "person") throw forbidden("tunnel: for people only");
			return who;
		};
		part.contribute(Http, {
			sockets: {
				[tunnel.route("control")]: (socket, _request, ctx) => {
					const { person, signIn } = caller(ctx);
					phones.control(socket, person, signIn);
					return closed(socket);
				},
				[`${tunnel.route("data")}/:id`]: (socket, request, ctx) => {
					const { person, signIn } = caller(ctx);
					phones.data(socket, request.params.id!, person, signIn);
					return closed(socket);
				},
			},
		});
	});

	host.serve(Doors, (_params, principal, _admitted, self) => {
		const { session } = principal as Extract<PiRoamPrincipal, { kind: "worker" }>, runtime = self.registry(ServerRuntime);
		const mine = callerKeyOf({ kind: "agent", session });
		/** The entries of this session, once everything about it is right. */
		const entries = (machine: string, ctx: Context): Promise<{ why: Why } | Entries> => runtime.value.host.root(async (root) => {
			const gives = await until((await root.get(Gives, { workspace: session, callerKey: mine })).answers, () => true, root);
			// An entry is on this server: a program anywhere else finds nothing there, or something of that machine's own.
			if (!Object.hasOwn(gives, machine) || gives[machine]!.kind !== ThisDevice.name) return { why: "elsewhere" as const };
			const { why, person } = await whose(session, phones, root);
			if (why !== "") return { why };
			const there = sessions.get(session);
			if (there?.person === person) return there;
			drop(session);
			const place = await until((await root.get(Workspace, { workspace: session })).info, () => true, root), title = place.present ? place.name : "";
			const made = new Entries(person, { session, title }, () => phones.of(person));
			sessions.set(session, made);
			return made;
		}, ctx);
		const attempt = async <T extends object>(machine: string, ctx: Context, none: T, work: (entries: Entries) => Promise<T>): Promise<{ why: Why } & T> => {
			const found = await entries(machine, ctx);
			if (!(found instanceof Entries)) return { why: found.why, ...none };
			try {
				return { why: "" as Why, ...(await work(found)) };
			} catch (error) {
				if (error instanceof Refusal) return { why: error.why, ...none };
				throw error;
			}
		};
		/** The person took their time: it may be another's session by now, and nobody else is told what is at home. */
		const same = async (all: Entries, machine: string, ctx: Context) => {
			const now = await entries(machine, ctx);
			// Gone just after it answered is not the same as never there: what was asked for has been done.
			if (now !== all) throw new Refusal(now instanceof Entries || now.why === "off" ? "dropped" : now.why);
		};
		const network = () => phones.of(sessions.get(session)?.person ?? "")?.network ?? "";
		return {
			status: async ({ machine }, ctx) => {
				const found = await entries(machine, ctx);
				if (!(found instanceof Entries)) return { why: found.why, minutes: 0, network: "", failed: [] };
				const phone = phones.of(found.person);
				return phone === undefined ? { why: "off", minutes: 0, network: "", failed: [] } : { why: "", minutes: Math.ceil((phone.until - Date.now()) / 60_000), network: phone.network, failed: [...found.failed] };
			},
			scan: async ({ machine, range }, ctx) => attempt(machine, ctx, { range: "", devices: [] as Found[] }, async (all) => {
				const { range: searched, found } = await all.ask("scan", range === undefined ? {} : { range }, ctx.abortSignal);
				await same(all, machine, ctx);
				return { range: searched, devices: found };
			}),
			ping: async ({ machine, host, count }, ctx) => attempt(machine, ctx, { sent: 0, times: [] as number[] }, async (all) => {
				const { sent, times } = await all.ask("echo", { host, count }, ctx.abortSignal);
				return { sent, times };
			}),
			run: async ({ machine, env, ...what }, ctx) => attempt(machine, ctx, { code: 0, out: "", err: "", late: false, cut: false, blocked: [] as string[], ms: 0 }, async (all) => {
				const ran = await all.ask("run", { ...what, env: env ?? {} }, ctx.abortSignal);
				await same(all, machine, ctx);
				return ran;
			}),
			connect: async ({ machine, ...to }, ctx) => {
				const done = await attempt(machine, ctx, { port: 0 }, async (all) => ({ port: await all.connect(to) }));
				return { ...done, alias: `phone-${network()}-${to.host}`.replace(/[^\w.-]+/g, "_") };
			},
			proxy: async ({ machine, names }, ctx) => attempt(machine, ctx, { port: 0 }, async (all) => ({ port: await all.proxy(names ?? []) })),
		};
	}, { admit: (_params, { kind }) => constant(kind === "worker" ? allow({}) : deny("tunnel: for a session's agents only")) });
});

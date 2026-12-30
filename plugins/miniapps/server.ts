import { BACKGROUND_CONTEXT, contribute, defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { MiniAppsKind, SWITCHES } from "./contract.ts";
import { type About, AboutApps, type AppId, type Fault, LiveApp, MOST, type Source, type Screen, VERSION } from "./live.ts";
import { miniapps } from "./plugin.ts";
import { LiveApps, serveLiveApps } from "./store.ts";

const Switches = miniapps.thingValue(MiniAppsKind, "switches", { ...switchesValue(SWITCHES), version: 1 });
const NONE: About = { version: 0, rev: 0, title: "", icon: "", source: "", data: {} };

export default defineFacet((host) => {
	serveToolSwitches(host, MiniAppsKind, SWITCHES, Switches);
	host.serve(AboutApps, (_params, principal) => {
		if (principal.kind !== "person") throw forbidden("mini apps: for people only");
		return { version: async () => VERSION };
	});
	serveLiveApps(host);
	/** What the app last saw of each: how it looks, and what went wrong. It goes when this server stops. */
	const screens = new Map<AppId, Screen>(), faults = new Map<AppId, Fault[]>();
	/** Until when somebody looks at each, and when each source is read next: known only as long as this server runs. */
	const looked = new Map<AppId, number>(), due = new Map<string, number>(), pauses = new Map<string, number>(), going = new Set<string>();
	const again = (app: AppId, names?: readonly string[]) => { for (const key of due.keys()) if (key.startsWith(`${app} `) && (names === undefined || names.includes(key.slice(app.length + 1)))) due.set(key, 0); };
	contribute(host, miniapps.id("clock"), (part) => {
		const runtime = part.registry(ServerRuntime);
		let busy = false;
		part.open(async () => setInterval(() => {
			if (busy) return;
			busy = true;
			void runtime.value.host.root(async (ctx: any) => {
				const store = await ctx.get(LiveApps, {}), now = Date.now();
				for (const { app, sources } of await store.plans(ctx) as { app: AppId; sources: Record<string, Source> }[]) {
					const seen = (looked.get(app) ?? 0) > now;
					for (const [name, { every, always }] of Object.entries(sources)) {
						const key = `${app} ${name}`;
						if (going.has(key) || !(seen || always === true)) continue;
						// Where nobody looks, no more often than every five minutes; what isn't said to change is read as somebody comes.
						const wait = every === undefined ? Infinity : Math.max(seen ? 2 : 300, every) * 1000, at = due.get(key);
						if (at !== undefined && Math.min(at, Infinity) > now) continue;
						if (at === undefined && !seen && always === true) { due.set(key, now + Math.min(wait, 300_000)); continue; }
						going.add(key);
						// Each on its own: a slow one keeps no other waiting.
						void runtime.value.host.root(async (ctx: any) => {
							const store = await ctx.get(LiveApps, {});
							await store.read({ app, name, every: always === true }, ctx);
							const failed = (await store.reads.of.page({ app }, 50, ctx)).items.find((one: { name: string }) => one.name === name)?.fault !== "", pause = failed ? Math.min(600_000, (pauses.get(key) ?? 2500) * 2) : 0;
							if (failed) pauses.set(key, pause); else pauses.delete(key);
							due.set(key, Date.now() + Math.max(wait === Infinity && failed ? pause : wait, pause));
						}, BACKGROUND_CONTEXT).catch(() => due.set(key, Date.now() + 60_000)).finally(() => going.delete(key));
					}
				}
			}, BACKGROUND_CONTEXT).catch(() => {}).finally(() => (busy = false));
		}, 700), (clock) => clearInterval(clock));
	});
	thingServer(host, LiveApp, {
		// Those who only know the first version go on: nothing of it is another.
		accepts: { 1: {} },
		implement: ({ thing: app, caller, self }) => {
			const store = self.get(LiveApps, {}), about = self.liveQuery(store.about.of, { app }, { first: 1 }), links = self.liveQuery(store.links.of, { app }, { first: 1 }), reads = self.liveQuery(store.reads.of, { app }, { first: 20 });
			const now = async (ctx: any): Promise<About> => (await store.about.of.page({ app }, 1, ctx)).items[0] ?? NONE;
			const wrote = <T>(done: T): T => { faults.delete(app); again(app); return done; };
			return {
				about: () => self.derive([about], ([{ rows }]) => (rows[0] ?? NONE) as never),
				rows: () => self.list("rows", [[store.rows.of, { app }]]).value,
				values: () => self.list("values", [[store.values.of, { app }]]).value,
				pictures: () => self.list("pictures", [[store.pictures.of, { app }]]).value,
				links: () => self.derive([links, reads], ([{ rows: [one] }, { rows }]) => ({ asks: (one as any)?.asks ?? [], reads: [...rows] }) as never),
				watch: async ({ again: anew }) => {
					const now = Date.now();
					// Somebody who comes sees what is there now, not what was.
					if ((looked.get(app) ?? 0) < now) again(app);
					looked.set(app, now + 45_000);
					if (anew) { again(app); for (const key of pauses.keys()) if (key.startsWith(`${app} `)) pauses.delete(key); }
					return null;
				},
				send: async (given, ctx) => {
					if (caller.kind !== "person") throw forbidden("mini apps: only a person's tap sends something");
					try {
						const { rev, then } = await store.send({ app, ...given }, ctx);
						again(app, then);
						return { rev };
					} catch (error) {
						// Whatever became of it, the next reading says so.
						again(app);
						throw error;
					}
				},
				answers: (given, ctx) => store.answers({ app, ...given }, ctx),
				took: (given, ctx) => store.took({ app, ...given }, ctx),
				allow: async (given, ctx) => {
					if (caller.kind !== "person") throw forbidden("mini apps: only a person allows this");
					await store.allow({ app, ...given }, ctx);
					again(app);
					return null;
				},
				disallow: async (given, ctx) => {
					if (caller.kind !== "person") throw forbidden("mini apps: only a person changes this");
					await store.disallow({ app, ...given }, ctx);
					return null;
				},
				writeVersion: async (definition, ctx) => wrote(await store.writeVersion({ app, author: caller, definition }, ctx)),
				restore: async ({ version }, ctx) => wrote(await store.restore({ app, author: caller, version }, ctx)),
				apply: ({ ops }, ctx) => store.apply({ app, ops }, ctx),
				readAll: async (ctx) => ({ about: await now(ctx), rows: [...(await store.rows.of.page({ app }, MOST.rows, ctx)).items], values: [...(await store.values.of.page({ app }, 1000, ctx)).items], pictures: [...(await store.pictures.of.page({ app }, MOST.pictures, ctx)).items] }),
				versions: (ctx) => store.versions({ app }, ctx),
				report: async (fault, ctx) => {
					const known = faults.get(app) ?? [];
					if ((await now(ctx)).version !== fault.version || known.length >= 10 || known.some(({ text }) => text === fault.text)) return false;
					faults.set(app, [...known, fault]);
					return true;
				},
				faults: async () => faults.get(app) ?? [],
				putPicture: (picture, ctx) => store.putPicture({ app, picture }, ctx),
				removePicture: ({ id }, ctx) => store.removePicture({ app, id }, ctx),
				readPicture: ({ id, stamp }, ctx) => store.readPicture({ app, id, stamp }, ctx),
				seen: async (screen, ctx) => {
					// Of another state than this, or no picture at all, it is of no use.
					if (caller.kind !== "person" || !screen.data.startsWith(screen.type === "image/png" ? "iVBORw0KGgo" : "/9j/") || (await now(ctx)).rev !== screen.rev) return false;
					screens.set(app, screen);
					return true;
				},
				screen: async (ctx) => {
					const last = screens.get(app);
					return last !== undefined && last.rev === (await now(ctx)).rev ? last : null;
				},
			};
		},
		deleted: async (app, ctx) => {
			screens.delete(app);
			faults.delete(app);
			looked.delete(app);
			for (const key of due.keys()) if (key.startsWith(`${app} `)) { due.delete(key); pauses.delete(key); }
			await (await ctx.get(LiveApps, {})).drop({ app }, ctx);
		},
	});
});

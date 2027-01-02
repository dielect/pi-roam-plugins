import { defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { MiniAppsKind, SWITCHES } from "./contract.ts";
import { AboutApps, type AppId, type Fault, LiveApp, MOST, type Net, type Now, type Screen, VERSION } from "./live.ts";
import { isHttp } from "./net.ts";
import { miniapps } from "./plugin.ts";
import { LiveApps, serveLiveApps } from "./store.ts";

const Switches = miniapps.thingValue(MiniAppsKind, "switches", { ...switchesValue(SWITCHES), version: 1 });
const NONE: Now = { version: 0, rev: 0, title: "", icon: "", source: "", values: {}, took: [] };
/** What an app of before 1.2 can do of it: it would ask any address by HTTP. */
const older = ({ sources = {}, commands = {} }: Net): any => {
	const http = <T extends { readonly url: string }>(all: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(all).filter(([, { url }]) => isHttp(url)));
	return { sources: http(sources), commands: http(commands) };
};

export default defineFacet((host) => {
	serveToolSwitches(host, MiniAppsKind, SWITCHES, Switches);
	host.serve(AboutApps, (_params, principal) => {
		if (principal.kind !== "person") throw forbidden("mini apps: for people only");
		return { version: async () => VERSION };
	});
	serveLiveApps(host);
	/** What the app last saw of each: how it looks, and what went wrong. It goes when this server stops. */
	const screens = new Map<AppId, Screen>(), faults = new Map<AppId, Fault[]>();
	thingServer(host, LiveApp, {
		accepts: {
			3: {
				state: { links: ({ net, asks }) => ({ net: older(net), asks: asks.filter(({ origin }) => isHttp(origin)) }) },
				methods: { writeVersion: { args: (old) => old }, readAll: { result: (now) => ({ ...now, net: older(now.net) }) } },
			},
		},
		implement: ({ thing: app, caller, self }) => {
			const store = self.get(LiveApps, {}), about = self.liveQuery(store.now.of, { app }, { first: 1 }), links = self.liveQuery(store.links.of, { app }, { first: 1 });
			const now = async (ctx: any): Promise<Now> => (await store.now.of.page({ app }, 1, ctx)).items[0] ?? NONE;
			const wrote = <T>(done: T): T => { faults.delete(app); return done; };
			const person = (what: string) => { if (caller.kind !== "person") throw forbidden(`mini apps: only a person ${what}`); };
			return {
				now: () => self.derive([about], ([{ rows }]) => (rows[0] ?? NONE) as never),
				pictures: () => self.list("pictures", [[store.pictures.of, { app }]]).value,
				links: () => self.derive([links], ([{ rows }]) => (rows[0] ?? { net: {}, asks: [] }) as never),
				told: (given, ctx) => {
					person("reads something");
					return store.told({ app, ...given }, ctx);
				},
				allow: (given, ctx) => {
					person("allows this");
					return store.allow({ app, ...given }, ctx);
				},
				disallow: (given, ctx) => {
					person("changes this");
					return store.disallow({ app, ...given }, ctx);
				},
				writeVersion: async (definition, ctx) => wrote(await store.writeVersion({ app, author: caller, definition }, ctx)),
				restore: async ({ version }, ctx) => wrote(await store.restore({ app, author: caller, version }, ctx)),
				apply: (given, ctx) => store.apply({ app, ...given }, ctx),
				readAll: async (ctx) => ({ now: await now(ctx), ...(await store.survey({ app }, ctx)), pictures: [...(await store.pictures.of.page({ app }, MOST.pictures, ctx)).items] }),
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
			await (await ctx.get(LiveApps, {})).drop({ app }, ctx);
		},
	});
});

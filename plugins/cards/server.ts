import { defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { CardsKind, SWITCHES } from "./contract.ts";
import { type About, AboutCards, type CardId, type Fault, LiveCard, MOST, type Screen, VERSION } from "./live.ts";
import { cards } from "./plugin.ts";
import { LiveCards, serveLiveCards } from "./store.ts";

const Switches = cards.thingValue(CardsKind, "switches", {
	...switchesValue(SWITCHES),
	version: 2,
	// There was a switch for cards that are only looked at, by another name.
	migrate: (old) => (old as readonly string[]).map((name) => (name === "show" ? "cards" : name)) as never,
});
const NONE: About = { version: 0, rev: 0, title: "", icon: "", source: "", data: {} };

export default defineFacet((host) => {
	serveToolSwitches(host, CardsKind, SWITCHES, Switches);
	host.serve(AboutCards, (_params, principal) => {
		if (principal.kind !== "person") throw forbidden("cards: for people only");
		return { version: async () => VERSION };
	});
	serveLiveCards(host);
	/** What the app last saw of each: how it looks, and what went wrong. It goes when this server stops. */
	const screens = new Map<CardId, Screen>(), faults = new Map<CardId, Fault[]>();
	thingServer(host, LiveCard, {
		implement: ({ thing: card, caller, self }) => {
			const store = self.get(LiveCards, {}), about = self.liveQuery(store.about.of, { card }, { first: 1 });
			const now = async (ctx: any): Promise<About> => (await store.about.of.page({ card }, 1, ctx)).items[0] ?? NONE;
			const wrote = <T>(done: T): T => { faults.delete(card); return done; };
			return {
				about: () => self.derive([about], ([{ rows }]) => (rows[0] ?? NONE) as never),
				rows: () => self.list("rows", [[store.rows.of, { card }]]).value,
				values: () => self.list("values", [[store.values.of, { card }]]).value,
				pictures: () => self.list("pictures", [[store.pictures.of, { card }]]).value,
				writeVersion: async (definition, ctx) => wrote(await store.writeVersion({ card, author: caller, definition }, ctx)),
				restore: async ({ version }, ctx) => wrote(await store.restore({ card, author: caller, version }, ctx)),
				apply: ({ ops }, ctx) => store.apply({ card, ops }, ctx),
				readAll: async (ctx) => ({ about: await now(ctx), rows: [...(await store.rows.of.page({ card }, MOST.rows, ctx)).items], values: [...(await store.values.of.page({ card }, 1000, ctx)).items], pictures: [...(await store.pictures.of.page({ card }, MOST.pictures, ctx)).items] }),
				versions: (ctx) => store.versions({ card }, ctx),
				report: async (fault, ctx) => {
					const known = faults.get(card) ?? [];
					if ((await now(ctx)).version !== fault.version || known.length >= 10 || known.some(({ text }) => text === fault.text)) return false;
					faults.set(card, [...known, fault]);
					return true;
				},
				faults: async () => faults.get(card) ?? [],
				putPicture: (picture, ctx) => store.putPicture({ card, picture }, ctx),
				removePicture: ({ id }, ctx) => store.removePicture({ card, id }, ctx),
				readPicture: ({ id, stamp }, ctx) => store.readPicture({ card, id, stamp }, ctx),
				seen: async (screen, ctx) => {
					// Of another state than this, or no picture at all, it is of no use.
					if (caller.kind !== "person" || !screen.data.startsWith(screen.type === "image/png" ? "iVBORw0KGgo" : "/9j/") || (await now(ctx)).rev !== screen.rev) return false;
					screens.set(card, screen);
					return true;
				},
				screen: async (ctx) => {
					const last = screens.get(card);
					return last !== undefined && last.rev === (await now(ctx)).rev ? last : null;
				},
			};
		},
		deleted: async (card, ctx) => {
			screens.delete(card);
			faults.delete(card);
			await (await ctx.get(LiveCards, {})).drop({ card }, ctx);
		},
	});
});

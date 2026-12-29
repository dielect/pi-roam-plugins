import { defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { AboutBoards, type BoardId, MOST, type Picture, VERSION, Whiteboard } from "./contract.ts";
import { inRegion, problemsOf } from "./layout.ts";
import { whiteboard } from "./plugin.ts";
import { Boards, serveBoards } from "./store.ts";
import { BoardsKind, SWITCHES } from "./switches.ts";

const Switches = whiteboard.thingValue(BoardsKind, "switches", { ...switchesValue(SWITCHES), version: 1 });
const FIRST = { rev: 0, height: 200 };

export default defineFacet((host) => {
	serveToolSwitches(host, BoardsKind, SWITCHES, Switches);
	host.serve(AboutBoards, (_params, principal) => {
		if (principal.kind !== "person") throw forbidden("whiteboard: for people only");
		return { version: async () => VERSION };
	});
	serveBoards(host);
	/** How the app last saw each board. It goes when this server stops, and is no part of the board. */
	const pictures = new Map<BoardId, Picture>();
	thingServer(host, Whiteboard, {
		implement: ({ thing: board, caller, self }) => {
			const store = self.get(Boards, {}), by = { board, author: caller }, sheet = self.liveQuery(store.sheets.of, { board }, { first: 1 });
			const now = async (ctx: any) => (await store.sheets.of.page({ board }, 1, ctx)).items[0] ?? FIRST;
			return {
				elements: () => self.list("elements", [[store.elements.of, { board }]]).value,
				sheet: () => self.derive([sheet], ([{ rows }]) => rows[0] ?? FIRST),
				put: ({ items }, ctx) => store.put({ ...by, items }, ctx),
				flow: (chart, ctx) => store.flow({ ...by, chart }, ctx),
				change: ({ items }, ctx) => store.change({ ...by, items }, ctx),
				erase: async ({ ids }, ctx) => ({ ids: (await store.erase({ ...by, ids }, ctx)).ids }),
				readItems: async ({ region, after, first }, ctx) => {
					const { rev, height } = await now(ctx), all = (await store.elements.of.page({ board }, MOST.elements, ctx)).items;
					const rest = all.filter((one) => (after === undefined || one.z > after) && (region === undefined || inRegion(one, region))), items = first === undefined ? rest : rest.slice(0, first);
					return { items, more: rest.length - items.length, rev, height, problems: problemsOf(all) };
				},
				seen: async (picture, ctx) => {
					// Whoever looks at it may say how it looks; of another state than this, or no picture at all, it is of no use.
					if (caller.kind !== "person" || !picture.png.startsWith("iVBORw0KGgo") || (await now(ctx)).rev !== picture.rev) return false;
					pictures.set(board, picture);
					return true;
				},
				picture: async (ctx) => {
					const last = pictures.get(board);
					return last !== undefined && last.rev === (await now(ctx)).rev ? last : null;
				},
			};
		},
		deleted: async (board, ctx) => {
			pictures.delete(board);
			await (await ctx.get(Boards, {})).drop({ board }, ctx);
		},
	});
});

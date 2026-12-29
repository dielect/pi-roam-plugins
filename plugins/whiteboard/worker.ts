// The agents' tools. What they say of a whiteboard is what `docs/whiteboard-trial.md` of the app had models try.
import { agentTool, arr, defineFacet, forbidden, int, type JsonObject, lit, obj, opt, str, unknown, until, WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { chord, type ToolOutcome } from "@earendil-works/pi-roam/v1/worker";
import { againWhen, answered, defineTool, getThingWith, MAKER_NOTE, makeAsAgents, managedPart, switchesTools, thingHarness, WORKSPACE_FROM } from "@earendil-works/pi-roam/v1/worker/harness";
import { thingMention } from "@earendil-works/pi-roam/v1/worker/mentions";
import { BoardId, Change, type Element, FlowOn, Item, MOST, Problem, Region, Whiteboard } from "./contract.ts";
import { itemOf } from "./layout.ts";
import { BoardsKind, NAMESPACE, SWITCHES } from "./switches.ts";

const DESCRIPTION =
	"Whiteboard: a native board on the person's iPhone for diagrams, flows, annotated pictures and freehand sketches. Use it to explain " +
	"something with a drawing; use the canvas when they ask for one, or to draw together on the web page.";
const INSTRUCTIONS = [
	"People look at the board on a phone, in the conversation, while you draw: few words, large, one idea per board. After make and the first drawing it shows by itself, so don't open it, and draw in a few calls rather than one.",
	"Board: 400 units wide, x to the right, y down, growing downwards as needed. Keep everything within x 12 to 388. Text is at least 14 high. A Chinese character is about as wide as `size`, a Latin letter about half of it. Leave at least 16 between things.",
	'flow places the nodes for you, so give no positions. Use it for anything made of boxes and arrows. "right" has room for 3 short nodes. To add, remove or reconnect steps later, call flow again with the same `id` and all its nodes and edges: it is laid out anew, and what refers to its nodes follows. Keep the ids of nodes that stay.',
	[
		"draw puts items on the board, later ones on top. Give each a short `id` of your choice.",
		'- {kind:"shape", shape:"rounded"|"rect"|"ellipse"|"diamond"|"polygon"|"star"|"bubble"|"arrow", x, y, w, h, text?, size?, color?, fill?, sides?, points?, hand?}',
		'- {kind:"line", from:[x,y], to:[x,y], bend?:[x,y], arrow?:"none"|"end"|"both", color?, width?, dashed?, hand?}',
		'- {kind:"connect", from:id, to:id, text?, arrow?, color?, dashed?, hand?} joins two things in one line, and follows them.',
		'- {kind:"text", text, x, y, w?, size?, color?, bold?, hand?}: (x, y) is its top left. Instead of x and y: near:id with side:"left"|"right"|"above"|"below".',
		'- {kind:"stroke", points:[[x,y],…], ink?:"pen"|"pencil"|"marker"|"monoline"|"fountain"|"watercolor"|"crayon", color?, width?}: freehand. Give 3 to 20 points; it is smoothed, and gets a hand\'s wobble and pressure. Write a point twice for a sharp corner.',
		'- {kind:"shape", shape:"ellipse", around:[id,…]} circles things, without a position.',
		'- {kind:"image", path, x, y, w, h}: a picture from the session\'s folder. {kind:"link", url, x, y}: an https address to tap. {kind:"loupe", x, y, w, zoom?}: enlarges what is under it.',
	].join("\n"),
	"change alters items by id, only the fields given: words, colours, places, sizes. erase removes them, with the arrows to and from them.",
	'`color`: "ink" (default), "gray", "red", "orange", "yellow", "green", "blue", "violet"; the app has them readable by day and night. `fill`: "none" (default), "tint", "solid". Everything is drawn by hand, lines and words alike, charts of flow as well. Only when they ask for a neat or formal drawing, give `hand`: false, and then on every item, node and edge of the board.',
	"Good boards: flow for structure, draw for the rest. One accent colour that means something. After flow you don't know where the nodes are, so refer to them by id (`near`, `around`, `connect`), never by guessed positions. Things you sketch are built from several simple strokes, large ones first.",
	"Each answer lists `problems` it sees by the places alone (things on each other, words cut off, arrows through shapes): fix them before you go on. look gives all items, and the board as the person's phone shows it, where that is there.",
].join("\n\n");

/** All that is said of them where agents may not draw. */
const LOOKS = "Whiteboard: native boards on the person's iPhone. Drawing on them is switched off here: you can look at those that are there, and nothing else.";

/** A script's list of its calls keeps this of each, which is how the app finds the board. */
const onBoard = ({ board }: { readonly board: BoardId }): JsonObject => ({ board });
const madeBoard = (_args: object, outcome: ToolOutcome | undefined): JsonObject => {
	const answer = outcome?.structuredOutput;
	return answer !== null && typeof answer === "object" && !Array.isArray(answer) && typeof answer.board === "string" ? { board: answer.board } : {};
};
const DONE = obj({ ids: arr(str()), problems: arr(Problem) });
const drawing = async <T>(board: BoardId, work: (ref: any, ctx: any) => Promise<T>, context: any): Promise<T> => chord(async (ctx: any) => work(await getThingWith(Whiteboard, board, "draw", ctx), ctx), context);

/** As much of a board as one answer has room for. */
const BYTES = 50 * 1024;
const tenth = (value: unknown): unknown => (typeof value === "number" ? Math.round(value * 10) / 10 : Array.isArray(value) ? value.map(tenth) : value);
function shown(element: Element): JsonObject {
	const { x, y, w, h, author, body } = element, item = itemOf(element) as Record<string, unknown>;
	// A stroke is told by where it is; whoever would draw it anew has no need of the old one's points.
	const { points, ...rest } = item;
	return { ...Object.fromEntries(Object.entries({ ...(body.kind === "stroke" ? { ...rest, points: (points as unknown[]).length } : item), x, y, w, h }).map(([key, value]) => [key, ["opacity", "rotation"].includes(key) ? value : tenth(value)])), by: author.kind === "person" ? "a person" : "you" } as JsonObject;
}
function page(items: readonly Element[], most: number) {
	const kept: JsonObject[] = [];
	let bytes = 0;
	for (const one of items) {
		const its = shown(one);
		bytes += Buffer.byteLength(JSON.stringify(its)) + 1;
		if (bytes > most && kept.length > 0) break;
		kept.push(its);
	}
	return kept;
}

export default defineFacet((_host, self) => {
	switchesTools(self, BoardsKind, { description: "Whether agents here draw on whiteboards.", names: SWITCHES, seed: "Whiteboards" });
	const toolsOf = (here: any) => [
		defineTool({
			name: "make",
			description: `Makes an empty whiteboard in your session, or in a place (${WORKSPACE_FROM}). Answers \`{ board }\`. It shows in the conversation once you draw on it; don't open it. ${MAKER_NOTE}`,
			parameters: obj({ workspace: opt(WorkspaceId), name: str({ min: 1, max: 200 }) }),
			structuredOutputSchema: obj({ board: BoardId }),
			subject: madeBoard,
			execute: async ({ workspace, name }, _api, context) => answered({ board: await chord((ctx) => makeAsAgents(here, workspace, Whiteboard, { name, input: {} }, ctx), context) }),
		}),
		defineTool({
			name: "flow",
			subject: onBoard,
			description: "Draws a flow chart or an architecture on a board: which nodes there are and which leads to which; the places are worked out. The same `id` again replaces that chart. Answers `{ ids, problems }`.",
			parameters: FlowOn,
			structuredOutputSchema: DONE,
			execute: async ({ board, ...chart }, _api, context) => answered(await drawing(board, (ref, ctx) => ref.flow(chart, ctx), context)),
		}),
		defineTool({
			name: "draw",
			subject: onBoard,
			description: "Puts items on a board, in order, above what is there: shapes, lines, arrows between things, text, freehand strokes, pictures, links, loupes (see the instructions). Answers `{ ids, problems }`.",
			parameters: obj({ board: BoardId, items: arr(Item, { min: 1, max: MOST.perCall }) }),
			structuredOutputSchema: DONE,
			execute: async ({ board, items }, _api, context) => answered(await drawing(board, (ref, ctx) => ref.put({ items }, ctx), context)),
		}),
		defineTool({
			name: "change",
			subject: onBoard,
			description: "Changes items of a board by id: only the fields given, all of them or, where one is wrong, none. Answers `{ ids, problems }`.",
			parameters: obj({ board: BoardId, items: arr(Change, { min: 1, max: MOST.perCall }) }),
			structuredOutputSchema: DONE,
			execute: async ({ board, items }, _api, context) => answered(await drawing(board, (ref, ctx) => ref.change({ items }, ctx), context)),
		}),
		defineTool({
			name: "erase",
			subject: onBoard,
			description: "Erases items of a board by id, with the arrows to and from them. Answers `{ ids }`: those that were there.",
			parameters: obj({ board: BoardId, ids: arr(str({ min: 1, max: 200 }), { min: 1, max: MOST.perCall }) }),
			structuredOutputSchema: obj({ ids: arr(str()) }),
			execute: async ({ board, ids }, _api, context) => answered(await drawing(board, (ref, ctx) => ref.erase({ ids }, ctx), context)),
		}),
		defineTool({
			name: "look",
			subject: onBoard,
			description: "What is on a board now: `{ height, items, more, next?, problems, picture }`, the lowest first, 50 KiB at most; `next` goes into `after` for the rest, `region` keeps what touches it. With the board as the person's phone shows it, where the app sent that for exactly this state; `picture` says whether it did.",
			parameters: obj({ board: BoardId, region: opt(Region), after: opt(int()) }),
			structuredOutputSchema: obj({ image: opt(obj({ type: lit("image"), data: str(), mimeType: str() })), height: int(), items: arr(unknown()), more: int(), next: opt(int()), problems: arr(Problem), picture: str() }),
			replay: "safe",
			execute: async ({ board, region, after }, _api, context) => {
				const [read, seen]: any = await chord(async (ctx: any) => {
					const ref: any = await getThingWith(Whiteboard, board, "read", ctx);
					return [await ref.readItems({ ...(region === undefined ? {} : { region }), ...(after === undefined ? {} : { after }) }, ctx), await ref.picture(ctx)];
				}, context);
				const items = page(read.items, BYTES), more = read.items.length - items.length + read.more;
				const json = { height: read.height, items, more, ...(more > 0 ? { next: read.items[items.length - 1].z } : {}), problems: read.problems, picture: seen === null ? "none: nobody looks at it in the app right now" : "as the person's phone shows it now" };
				const image = seen === null ? undefined : { type: "image" as const, data: seen.png as string, mimeType: "image/png" };
				return { output: [...(image === undefined ? [] : [image]), { type: "text" as const, text: JSON.stringify(json) }], structuredOutput: { ...(image === undefined ? {} : { image }), ...json } } as never;
			},
		}),
	];
	// As with the mini apps: one switch for all of the tools. Off, one that changes a board is neither heard of nor carried
	// out, not even where a turn that began before still knows of it; what is there can be looked at all the same.
	let inEffect: unknown;
	thingHarness(self, BoardsKind, (things, { here }) => {
		const held = things.at(-1), disabled = held?.ref.granted.has("use") === true ? (held.ref as any).disabled.value as readonly string[] : undefined;
		inEffect = held?.thing;
		if (held === undefined || disabled === undefined) return {};
		const ref = held.ref as any, off = disabled.includes(SWITCHES[0]);
		const namespace = { name: NAMESPACE, description: off ? LOOKS : DESCRIPTION, ...(off ? {} : { instructions: INSTRUCTIONS }) };
		const guarded = (tool: any) => ({
			...tool,
			name: `${NAMESPACE}__${tool.name}`,
			namespace,
			execute: async (args: any, api: any, context: any) => {
				if (tool.name !== "look") {
					if (ref.state.value.kind === "loading") await until(ref.state, (now: any) => now.kind !== "loading", context).catch(() => context.abortSignal?.throwIfAborted());
					if (inEffect !== held.thing || ref.state.value.kind !== "live" || !ref.granted.has("use") || ref.disabled.value.includes(SWITCHES[0])) throw forbidden("drawing on whiteboards is switched off here");
				}
				return tool.execute(args, api, context);
			},
		});
		return {
			tools: toolsOf(here).filter(({ name }: any) => !off || name === "look").map(guarded),
			ownNamespace: NAMESPACE,
			...managedPart(disabled as never),
			again: againWhen([ref.disabled], (now: any) => now.join(",")),
		};
	});
	thingMention(self, Whiteboard, {
		expand: async (board, budget, ctx) => {
			const reader: any = withTicks(board, "read");
			if (reader === undefined) return { kind: "unavailable" } as const;
			const { items, height } = await reader.readItems({}, ctx), seen = budget.images > 0 ? await reader.picture(ctx) : null;
			const kept = page(items, Math.max(0, budget.bytes - 100));
			const content = [...(seen === null ? [] : [{ type: "image" as const, data: seen.png as string, mimeType: "image/png" }]), { type: "text" as const, text: JSON.stringify({ height, items: kept }) }];
			return kept.length === items.length ? ({ kind: "expanded", content } as const) : ({ kind: "expanded", content, cut: `${items.length - kept.length} more items; ${agentTool(Whiteboard.name, "look")} pages through them` } as const);
		},
	});
});

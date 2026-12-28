// A whiteboard: what agents draw on it, as data the app turns into native drawings. Places are worked out here, looks there.
// The app has the very same file in `bridge/whiteboard/`, or Pi Roam would not let them talk: copy it there.
import { arr, bool, Caller, editor, type IdOf, int, listOf, lit, method, nullable, num, obj, oneOf, opt, participant, Server, type Static, str, union, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { whiteboard } from "./plugin.ts";

export { messages } from "./messages.ts";

export const VERSION = "0.2.0";

/** What a board and a call hold at most. */
export const MOST = { elements: 2_000, points: 100_000, letters: 100_000, perCall: 200, perStroke: 500, perText: 2_000, picture: 400 * 1024 };
/** A board is as wide as this, and grows downwards. */
export const WIDTH = 400;

/** What an agent calls something on a board. An arrow of a flow chart has a longer one, of its own making. */
export const Id = str({ min: 1, max: 64 });
const ElementId = str({ min: 1, max: 200 });
const Across = num({ min: -2_000, max: 2_400 }), Down = num({ min: -2_000, max: 20_000 });
const Long = num({ min: 0, max: 4_000 }), High = num({ min: 0, max: 20_000 });
const Turn = num({ min: -2 * Math.PI, max: 2 * Math.PI });
/** `[x, y]`: on the board, or as parts of a box, from 0 to 1. */
const At = arr(num({ min: -2_000, max: 20_000 }), { min: 2, max: 2 }), Within = arr(num({ min: 0, max: 1 }), { min: 2, max: 2 });

export const Shape = oneOf("rect", "rounded", "ellipse", "diamond", "polygon", "star", "bubble", "arrow");
export const Color = str({ min: 3, max: 7, pattern: "^(ink|gray|red|orange|yellow|green|blue|violet|#[0-9A-Fa-f]{6})$" });
export const Fill = oneOf("none", "tint", "solid");
export const Arrow = oneOf("none", "end", "both");
export const Ink = oneOf("pen", "pencil", "marker", "monoline", "fountain", "watercolor", "crayon");
export const Side = oneOf("left", "right", "above", "below");
const Width = num({ min: 0.5, max: 24 }), Size = num({ min: 8, max: 96 }), Sides = int({ min: 3, max: 12 }), Zoom = num({ min: 1.2, max: 5 }), Corner = num({ min: 0, max: 200 });
const Words = str({ min: 1, max: MOST.perText }), Path = str({ min: 1, max: 4_096 }), About = str({ max: 500 });
/** Only the web, and only over a line nobody reads along. */
const Address = str({ min: 9, max: 2_000, pattern: "^https://[^\\s]+$" });

export const Look = obj({ color: Color, fill: Fill, width: Width, opacity: num({ min: 0, max: 1 }), dashed: bool(), hand: bool() });
export type Look = Static<typeof Look>;

/** What an element is, within its box. */
export const Body = union([
	/** `around`: it goes around these. `tail`: where a bubble's points, as parts of the box and beyond it. */
	obj({ kind: lit("shape"), shape: Shape, text: opt(Words), size: Size, bold: opt(bool()), corner: opt(Corner), sides: opt(Sides), points: opt(Sides), tail: opt(arr(num({ min: -5, max: 6 }), { min: 2, max: 2 })), around: opt(arr(ElementId, { min: 1, max: 50 })) }),
	obj({ kind: lit("line"), from: Within, to: Within, bend: opt(Within), arrow: Arrow }),
	/** `route` is on the board itself. `label`: where its words stand, `[x, y, w, h]`. */
	obj({ kind: lit("connect"), from: ElementId, to: ElementId, text: opt(Words), arrow: Arrow, route: arr(At, { min: 2, max: 40 }), label: opt(arr(num(), { min: 4, max: 4 })) }),
	/** `wrap`: the width it was given; without it, it is as wide as its words. */
	obj({ kind: lit("text"), text: Words, size: Size, bold: opt(bool()), wrap: opt(Long), near: opt(ElementId), side: opt(Side) }),
	/** The same point twice is a sharp corner. */
	obj({ kind: lit("stroke"), ink: Ink, points: arr(Within, { min: 2, max: MOST.perStroke }) }),
	obj({ kind: lit("image"), path: Path, machine: opt(str({ max: 200 })), about: opt(About) }),
	obj({ kind: lit("link"), url: Address }),
	obj({ kind: lit("loupe"), zoom: Zoom }),
]);
export type Body = Static<typeof Body>;

/** Something on a board. `z`: higher lies above. Its box is as it is before it is turned about its middle. `flow`: the chart it belongs to. */
export const Element = obj({ id: ElementId, z: int(), author: Caller, x: num(), y: num(), w: num(), h: num(), rotation: num(), look: Look, body: Body, flow: opt(Id) });
export type Element = Static<typeof Element>;

const LOOK = { color: opt(Color), width: opt(Width), opacity: opt(num({ min: 0, max: 1 })) }, INK = { ...LOOK, dashed: opt(bool()) };
const BOX = { x: Across, y: Down, w: Long, h: High }, FREE = { x: opt(Across), y: opt(Down), w: opt(Long), h: opt(High) };
const SHAPED = { shape: opt(Shape), text: opt(Words), size: opt(Size), bold: opt(bool()), corner: opt(Corner), sides: opt(Sides), points: opt(Sides), tail: opt(At), around: opt(arr(Id, { min: 1, max: 50 })) };
/** What an agent draws, by its kind, in places on the board. */
export const ITEMS = {
	shape: obj({ kind: lit("shape"), id: opt(Id), ...FREE, ...SHAPED, ...INK, fill: opt(Fill), hand: opt(bool()), rotation: opt(Turn) }),
	line: obj({ kind: lit("line"), id: opt(Id), from: At, to: At, bend: opt(At), arrow: opt(Arrow), ...INK, hand: opt(bool()) }),
	connect: obj({ kind: lit("connect"), id: opt(Id), from: ElementId, to: ElementId, text: opt(Words), arrow: opt(Arrow), ...INK, hand: opt(bool()) }),
	text: obj({ kind: lit("text"), id: opt(Id), text: Words, x: opt(Across), y: opt(Down), w: opt(Long), near: opt(ElementId), side: opt(Side), size: opt(Size), bold: opt(bool()), color: opt(Color), opacity: opt(num({ min: 0, max: 1 })), hand: opt(bool()), rotation: opt(Turn) }),
	stroke: obj({ kind: lit("stroke"), id: opt(Id), points: arr(At, { min: 2, max: MOST.perStroke }), ink: opt(Ink), ...LOOK }),
	image: obj({ kind: lit("image"), id: opt(Id), ...BOX, path: Path, machine: opt(str({ max: 200 })), about: opt(About), opacity: opt(num({ min: 0, max: 1 })), rotation: opt(Turn) }),
	link: obj({ kind: lit("link"), id: opt(Id), url: Address, x: Across, y: Down, w: opt(Long), h: opt(High) }),
	loupe: obj({ kind: lit("loupe"), id: opt(Id), x: Across, y: Down, w: Long, h: opt(High), zoom: opt(Zoom), color: opt(Color) }),
};
export const Item = union([ITEMS.shape, ITEMS.line, ITEMS.connect, ITEMS.text, ITEMS.stroke, ITEMS.image, ITEMS.link, ITEMS.loupe]);
export type Item = Static<typeof Item>;

/** Only the fields given change. */
export const Change = obj({
	id: ElementId, ...FREE, shape: opt(Shape), text: opt(Words), size: opt(Size), bold: opt(bool()), corner: opt(Corner), sides: opt(Sides), points: opt(union([Sides, arr(At, { min: 2, max: MOST.perStroke })])), tail: opt(At),
	around: opt(arr(ElementId, { min: 1, max: 50 })), from: opt(union([At, ElementId])), to: opt(union([At, ElementId])), bend: opt(At), arrow: opt(Arrow), near: opt(ElementId), side: opt(Side), ink: opt(Ink),
	path: opt(Path), machine: opt(str({ max: 200 })), about: opt(About), url: opt(Address), zoom: opt(Zoom), ...INK, fill: opt(Fill), hand: opt(bool()), rotation: opt(Turn),
});
export type Change = Static<typeof Change>;

const FLOW = {
	id: str({ min: 1, max: 40 }),
	direction: opt(oneOf("down", "right")),
	y: opt(Down),
	nodes: arr(obj({ id: Id, text: Words, shape: opt(Shape), color: opt(Color), fill: opt(Fill), hand: opt(bool()) }), { min: 1, max: 60 }),
	edges: opt(arr(obj({ from: Id, to: Id, text: opt(str({ min: 1, max: 200 })), color: opt(Color), dashed: opt(bool()), arrow: opt(Arrow), hand: opt(bool()) }), { max: 120 })),
};
export const Flow = obj(FLOW);
/** The same as an agent's tool takes it. */
export const FlowOn = obj({ board: str<BoardId>(), ...FLOW });
export type Flow = Static<typeof Flow>;

/** What looks wrong, by the places alone: it is said, and never in the way. */
export const Problem = obj({ kind: oneOf("overlap", "clipped", "outside", "crosses", "small", "there"), ids: arr(ElementId), text: str() });
export type Problem = Static<typeof Problem>;
export const Region = obj({ x: num(), y: num(), w: num({ min: 0 }), h: num({ min: 0 }) });
export type Region = Static<typeof Region>;

const Done = obj({ ids: arr(ElementId), problems: arr(Problem) });
export type Done = Static<typeof Done>;
export const Picture = obj({ rev: int(), png: str({ max: Math.ceil(MOST.picture / 3) * 4 }), dark: bool() });
export type Picture = Static<typeof Picture>;

/** Which version runs, so the app knows what it can ask of it. For people alone. */
export const AboutBoards = whiteboard.remote("about", { version: 1, params: {}, hostAddress: () => Server(), state: {}, methods: { version: method(obj({}), str()) } });

/**
 * A whiteboard. Agents draw on it with their tools (`worker.ts`), all of a call or nothing of it; `seen` is the app's
 * picture of it, kept in memory for as long as the board stays as it was then.
 */
export const Whiteboard = whiteboard.thing("whiteboard", {
	version: 1,
	make: { atLeast: editor },
	state: {
		/** The lowest first. */
		elements: listOf(Element),
		/** `rev` goes up with every change; `height` is how far down the board goes. */
		sheet: obj({ rev: int(), height: num() }),
	},
	methods: {
		put: method(obj({ items: arr(Item, { min: 1, max: MOST.perCall }) }), Done),
		flow: method(Flow, Done),
		change: method(obj({ items: arr(Change, { min: 1, max: MOST.perCall }) }), Done),
		erase: method(obj({ ids: arr(ElementId, { min: 1, max: MOST.perCall }) }), obj({ ids: arr(ElementId) })),
		readItems: method(
			obj({ region: opt(Region), after: opt(int()), first: opt(int({ min: 1, max: MOST.elements })) }),
			obj({ items: arr(Element), more: int(), rev: int(), height: num(), problems: arr(Problem) }),
		),
		seen: method(Picture, bool()),
		picture: method(undefined, nullable(Picture)),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["elements", "sheet", "readItems", "picture"], atLeast: viewer },
		draw: { label: messages.message("tickDraw"), gives: ["read", "put", "flow", "change", "erase", "seen"], atLeast: participant },
	},
	input: obj({}),
});
export const WhiteboardView = whiteboard.view("whiteboard");
export type BoardId = IdOf<typeof Whiteboard>;
export const BoardId = str<BoardId>();

// Where everything on a whiteboard is. Pure: what stands there and what is asked for in, what stands there then out, or a
// refusal in words the agent can act on. The app draws by these places and works out none itself.
import type { Change, Element, Flow, Item, Look, Problem } from "./contract.ts";
import { WIDTH } from "./contract.ts";

/** An element, before the store gives it its place in the order and its author. */
export type Placed = Omit<Element, "z" | "author">;
export type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
type Point = readonly [number, number];
export class Refusal extends Error {}
const no = (text: string) => new Refusal(text);

const EDGE = 12, RIGHT = WIDTH - EDGE;
const round = (value: number) => Math.round(value * 100) / 100;
const boxed = ({ x, y, w, h }: Box) => ({ x: round(x), y: round(y), w: round(w), h: round(h) });
const middle = ({ x, y, w, h }: Box): Point => [x + w / 2, y + h / 2];
const meet = (a: Box, b: Box, by = 0) => a.x + by < b.x + b.w && b.x + by < a.x + a.w && a.y + by < b.y + b.h && b.y + by < a.y + a.h;
const holds = (a: Box, b: Box) => b.x >= a.x - 2 && b.y >= a.y - 2 && b.x + b.w <= a.x + a.w + 2 && b.y + b.h <= a.y + a.h + 2;
const around = (boxes: readonly Box[], room = 0): Box => {
	const x = Math.min(...boxes.map((one) => one.x)) - room, y = Math.min(...boxes.map((one) => one.y)) - room;
	return { x, y, w: Math.max(...boxes.map((one) => one.x + one.w)) + room - x, h: Math.max(...boxes.map((one) => one.y + one.h)) + room - y };
};
const spanned = (points: readonly Point[]): Box => around(points.map(([x, y]) => ({ x, y, w: 0, h: 0 })));
const within = (box: Box, points: readonly (readonly number[])[]) => points.map(([x, y]) => [part(x! - box.x, box.w), part(y! - box.y, box.h)]);
const part = (at: number, all: number) => (all === 0 ? 0 : Math.min(1, Math.max(0, Math.round((at / all) * 10_000) / 10_000)));
const outOf = (box: Box, [x, y]: readonly number[]): [number, number] => [box.x + x! * box.w, box.y + y! * box.h];

// MARK: Words

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u;
/** How wide a letter is at size 1, a little more than it is on the phone: better some room too much than a word cut off. */
const letter = (one: string) => (WIDE.test(one) ? 1 : /[ilj.,:;'|!]/.test(one) ? 0.29 : /[mwMW@%]/.test(one) ? 0.92 : /[A-Z0-9#&+=<>~]/.test(one) ? 0.68 : one === " " ? 0.29 : 0.56) * 1.05;
const long = (text: string) => [...text].reduce((sum, one) => sum + letter(one), 0);

/** The words in lines no longer than `most`: Chinese breaks anywhere, a word of letters only where it is longer than a line. */
export function linesOf(text: string, size: number, most: number): number[] {
	return text.split("\n").flatMap((paragraph) => {
		const lines: number[] = [];
		let line = 0;
		for (const word of paragraph.match(new RegExp(`${WIDE.source}|\\s+|(?:(?!${WIDE.source})\\S)+`, "gu")) ?? []) {
			const w = long(word) * size;
			if (/^\s/.test(word)) line += line === 0 ? 0 : w;
			else if (line === 0 || line + w <= most) line += w;
			else {
				lines.push(line);
				line = w;
			}
			while (line > most && most > size) {
				lines.push(most);
				line -= most;
			}
		}
		return [...lines, line];
	});
}
const LINE = 1.3, HANDS = 1.5;
export function sizeOf(text: string, size: number, most: number, look?: { readonly hand?: boolean; readonly bold?: boolean }) {
	const lines = linesOf(text, size * (look?.bold === true || look?.hand === true ? 1.06 : 1), most);
	return { w: Math.ceil(Math.min(most, Math.max(size, ...lines))), h: Math.ceil(lines.length * size * (look?.hand === true ? HANDS : LINE)) };
}
/** Room left free on each side of a shape's words, as PaperKit leaves it, and how much of a round one is theirs. */
const SET_IN = 6;
const roomIn = (shape: string, w: number) => Math.max(1, w * (["ellipse", "diamond", "star"].includes(shape) ? 0.7 : 1) - 2 * SET_IN);

// MARK: What an agent draws, and back

/** Boards are drawn by hand, unless an agent asks for a neat one. */
const HAND = true;
const lookOf = (item: { color?: string; fill?: Look["fill"]; width?: number; opacity?: number; dashed?: boolean; hand?: boolean }, width = 1.6): Look => ({
	color: item.color ?? "ink", fill: item.fill ?? "none", width: item.width ?? width, opacity: item.opacity ?? 1, dashed: item.dashed ?? false, hand: item.hand ?? HAND,
});
const given = <T extends object>(fields: T): T => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;
const NOWHERE: Box = { x: 0, y: 0, w: 0, h: 0 };

/** The element an item asks for. What goes by others has no place yet: `settled` gives it. */
function elementOf(item: Item, id: string): Placed {
	const plain = { id, rotation: "rotation" in item ? (item.rotation ?? 0) : 0 };
	switch (item.kind) {
		case "shape": {
			const { x, y, w, h, shape = "rounded", text, size = 15, bold, corner, sides, points, tail, around } = item;
			if (around === undefined && (x === undefined || y === undefined || w === undefined || h === undefined)) throw no(`shape "${id}" needs x, y, w and h, or \`around\` with the ids it goes around`);
			const box = around === undefined ? { x: x!, y: y!, w: w!, h: h! } : NOWHERE;
			return { ...plain, ...box, look: lookOf(item), body: given({ kind: "shape", shape, text, size, bold, corner, sides, points, tail, around }) };
		}
		case "line": {
			const { from, to, bend, arrow = "none" } = item, box = spanned([from, to, ...(bend === undefined ? [] : [bend])] as unknown as Point[]);
			const [a, b, c] = within(box, [from, to, ...(bend === undefined ? [] : [bend])]);
			return { ...plain, ...box, look: lookOf(item), body: given({ kind: "line", from: a!, to: b!, bend: c, arrow }) };
		}
		case "connect":
			return { ...plain, ...NOWHERE, look: lookOf(item), body: given({ kind: "connect", from: item.from, to: item.to, text: item.text, arrow: item.arrow ?? "end", route: [[0, 0], [0, 0]] }) };
		case "text": {
			const { x, y, w, text, size = 16, bold, near, side } = item;
			if (near === undefined && (x === undefined || y === undefined)) throw no(`text "${id}" needs x and y, or \`near\` with the id it stands beside`);
			const most = w ?? Math.max(60, RIGHT - (x ?? EDGE)), its = sizeOf(text, size, most, { hand: item.hand ?? HAND, bold });
			return { ...plain, x: x ?? 0, y: y ?? 0, w: w ?? its.w, h: its.h, look: lookOf(item), body: given({ kind: "text", text, size, bold, wrap: w, near, side: near === undefined ? undefined : side }) };
		}
		case "stroke": {
			const box = spanned(item.points as unknown as Point[]);
			return { ...plain, ...box, look: lookOf(item, 2.6), body: { kind: "stroke", ink: item.ink ?? "pen", points: within(box, item.points) } };
		}
		case "image":
			return { ...plain, x: item.x, y: item.y, w: item.w, h: item.h, look: lookOf(item), body: given({ kind: "image", path: item.path, machine: item.machine, about: item.about }) };
		case "link": {
			const its = sizeOf(shownAddress(item.url), 14, 240);
			return { ...plain, x: item.x, y: item.y, w: item.w ?? its.w + 44, h: item.h ?? 40, look: lookOf({ color: "blue" }), body: { kind: "link", url: item.url } };
		}
		case "loupe":
			return { ...plain, x: item.x, y: item.y, w: item.w, h: item.h ?? item.w, look: lookOf(item, 2), body: { kind: "loupe", zoom: item.zoom ?? 2 } };
	}
}
/** An address as it stands on the board. */
export const shownAddress = (url: string) => url.replace(/^https:\/\/(www\.)?/, "").replace(/\/$/, "").slice(0, 60);

/** An element as an agent would draw it: what it reads, and what a change is laid over. */
export function itemOf({ id, x, y, w, h, rotation, look, body }: Placed): Item {
	const box = { x, y, w, h }, { color, width, opacity, dashed, fill, hand } = look;
	const at = (point: readonly number[]) => outOf(box, point).map(round);
	const drawn = given({ id, color: color === "ink" ? undefined : color, opacity: opacity === 1 ? undefined : opacity, hand: hand === HAND ? undefined : hand, dashed: dashed || undefined, rotation: rotation === 0 ? undefined : rotation });
	const { hand: _hand, dashed: _dashed, ...plain } = drawn, { rotation: _rotation, ...straight } = drawn, thick = (usual: number) => (width === usual ? {} : { width });
	switch (body.kind) {
		case "shape": return given({ ...drawn, ...thick(1.6), fill: fill === "none" ? undefined : fill, ...(body.around === undefined ? box : {}), ...body });
		case "line": return given({ ...straight, ...thick(1.6), kind: "line", from: at(body.from), to: at(body.to), bend: body.bend && at(body.bend), arrow: body.arrow });
		case "connect": return given({ ...straight, ...thick(1.6), kind: "connect", from: body.from, to: body.to, text: body.text, arrow: body.arrow });
		case "text": {
			const { dashed: _no, ...words } = drawn;
			return given({ ...words, kind: "text", text: body.text, size: body.size, bold: body.bold, w: body.wrap, ...(body.near === undefined ? { x, y } : { near: body.near, side: body.side }) });
		}
		case "stroke": {
			const { rotation: _no, ...ink } = plain;
			return given({ ...ink, ...thick(2.6), kind: "stroke", ink: body.ink, points: body.points.map(at) });
		}
		case "image": {
			const { color: _no, ...picture } = plain;
			return given({ ...picture, ...box, ...body });
		}
		case "link": return { id, ...box, ...body };
		case "loupe": return given({ id, color: plain.color, ...box, ...body });
	}
}

// MARK: Changing a board

export type Outcome = { readonly elements: Placed[]; readonly ids: string[]; readonly problems: Problem[] };
type Board = readonly Placed[];
/** Everything an element goes by. */
const leads = ({ body }: Placed): readonly string[] => (body.kind === "connect" ? [body.from, body.to] : body.kind === "shape" ? (body.around ?? []) : body.kind === "text" && body.near !== undefined ? [body.near] : []);
const nameless = (ids: Iterable<string>, from: number) => {
	const taken = new Set(ids);
	let next = from;
	return () => {
		while (taken.has(`e${next}`)) next += 1;
		taken.add(`e${next}`);
		return `e${next++}`;
	};
};

/** Puts items above all that is there. One whose id is taken stays as it is: a call that is made again draws nothing twice. */
export function put(board: Board, items: readonly Item[]): Outcome {
	const there = new Set(board.map(({ id }) => id)), name = nameless([...there, ...items.flatMap(({ id }) => id ?? [])], board.length + 1);
	const fresh: Placed[] = [], ids: string[] = [], seen = new Set<string>();
	for (const item of items) {
		const id = item.id ?? name();
		if (seen.has(id)) throw no(`the id "${id}" is given twice in one call`);
		seen.add(id);
		ids.push(id);
		if (!there.has(id)) fresh.push(elementOf(item, id));
	}
	const kept = ids.filter((id) => there.has(id));
	const elements = settled([...board, ...fresh], new Set(fresh.map(({ id }) => id)));
	return { elements, ids, problems: [...(kept.length === 0 ? [] : [{ kind: "there" as const, ids: kept, text: `${named(kept)} was on the board already and stays as it is: use change, or another id` }]), ...problemsOf(elements, new Set(ids))].slice(0, 20) };
}

export function change(board: Board, changes: readonly Change[]): Outcome {
	const elements = [...board], touched = new Set<string>();
	for (const { id, ...fields } of changes) {
		const index = elements.findIndex((one) => one.id === id);
		if (index < 0) throw missing([id], elements);
		const before = elements[index]!, was: any = itemOf(before), kind = before.body.kind, now: any = { ...was };
		for (const [field, value] of Object.entries(fields)) {
			if (value === undefined) continue;
			if (!FIELDS[kind].includes(field)) throw no(`"${id}" is ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind}, which has no \`${field}\`; it has ${FIELDS[kind].join(", ")}`);
			now[field] = value;
		}
		if (kind === "stroke" && typeof fields.points === "number") throw no(`"${id}" is a stroke: its points are a list of [x, y]`);
		if (kind === "shape" && Array.isArray(fields.points)) throw no(`"${id}" is a shape: its points are a star's, a number`);
		for (const end of ["from", "to"] as const) if (fields[end] !== undefined && (kind === "connect") !== (typeof fields[end] === "string")) throw no(`"${id}" is a ${kind}: its \`${end}\` is ${kind === "connect" ? "an id" : "a point [x, y]"}`);
		// Given a place of its own, it goes by the others no more.
		const place = fields.x !== undefined || fields.y !== undefined;
		if (kind === "shape" && was.around !== undefined && fields.around === undefined && (place || fields.w !== undefined || fields.h !== undefined)) Object.assign(now, boxed({ ...before, ...given({ x: fields.x, y: fields.y, w: fields.w, h: fields.h }) } as Box), { around: undefined });
		if (kind === "text" && was.near !== undefined && fields.near === undefined && place) Object.assign(now, { x: fields.x ?? before.x, y: fields.y ?? before.y, near: undefined, side: undefined });
		let after = elementOf(given(now), id);
		if (kind === "line" || kind === "stroke") after = { ...after, x: fields.x ?? after.x, y: fields.y ?? after.y, w: fields.w ?? after.w, h: fields.h ?? after.h };
		elements[index] = given({ ...after, flow: before.flow });
		touched.add(id);
	}
	const after = settled(elements, touched);
	return { elements: after, ids: [...touched], problems: problemsOf(after, touched) };
}
const PLACE = ["x", "y", "w", "h"], INK = ["color", "width", "opacity", "dashed", "hand"];
const FIELDS: Record<Item["kind"], readonly string[]> = {
	shape: [...PLACE, ...INK, "fill", "rotation", "shape", "text", "size", "bold", "corner", "sides", "points", "tail", "around"],
	line: [...PLACE, ...INK, "from", "to", "bend", "arrow"],
	connect: [...INK, "from", "to", "text", "arrow"],
	text: ["x", "y", "w", "color", "opacity", "hand", "rotation", "text", "size", "bold", "near", "side"],
	stroke: [...PLACE, "color", "width", "opacity", "ink", "points"],
	image: [...PLACE, "opacity", "rotation", "path", "machine", "about"],
	link: [...PLACE, "url"],
	loupe: [...PLACE, "color", "zoom"],
};

/** Takes elements off, with the arrows to and from them. What stood beside one stays where it is. */
export function erase(board: Board, ids: readonly string[]): Outcome {
	const gone = new Set(ids);
	return { elements: settled(without(board, gone), new Set()), ids: board.flatMap(({ id }) => (gone.has(id) ? [id] : [])), problems: [] };
}
function without(board: Board, gone: ReadonlySet<string>): Placed[] {
	return board.flatMap((one) => {
		const { id, body } = one;
		if (gone.has(id) || (body.kind === "connect" && (gone.has(body.from) || gone.has(body.to)))) return [];
		if (body.kind === "text" && body.near !== undefined && gone.has(body.near)) return [{ ...one, body: given({ ...body, near: undefined, side: undefined }) }];
		if (body.kind === "shape" && body.around?.some((other) => gone.has(other))) {
			const left = body.around.filter((other) => !gone.has(other));
			return left.length === 0 ? [] : [{ ...one, body: { ...body, around: left } }];
		}
		return [one];
	});
}

/** Lays a chart out. One with the same id goes, and the new one takes its place in the order; what goes by its nodes follows. */
export function flow(board: Board, chart: Flow): Outcome {
	const nodes = new Set<string>();
	for (const { id } of chart.nodes) {
		if (nodes.has(id)) throw no(`the node id "${id}" is given twice`);
		if (board.some((one) => one.id === id && one.flow !== chart.id)) throw no(`the id "${id}" is taken by something else on the board`);
		nodes.add(id);
	}
	const edges = chart.edges ?? [];
	for (const [at, { from, to }] of edges.entries()) {
		const lost = [from, to].find((id) => !nodes.has(id));
		if (lost !== undefined) throw no(`edges[${at}] names "${lost}", which is not in nodes; nodes has ${named([...nodes])}`);
	}
	const before = board.filter((one) => one.flow === chart.id), first = board.findIndex((one) => one.flow === chart.id);
	const old = new Set(before.map(({ id }) => id));
	const rest = board.filter(({ id }) => !old.has(id)), at = first < 0 ? rest.length : board.slice(0, first).filter(({ id }) => !old.has(id)).length;
	const top = chart.y ?? (before.length > 0 ? Math.min(...before.map(({ y }) => y)) : rest.length === 0 ? 20 : Math.max(...rest.map(({ y, h }) => y + h)) + 28);
	const laid = chartOf(chart, edges, top);
	const kept = without([...rest.slice(0, at), ...laid, ...rest.slice(at)], new Set([...old].filter((id) => !laid.some((one) => one.id === id))));
	const elements = settled(kept, new Set(laid.map(({ id }) => id)), new Set(laid.flatMap(({ id, body }) => (body.kind === "connect" ? [id] : []))));
	return { elements, ids: [...nodes], problems: problemsOf(elements, new Set(laid.map(({ id }) => id))) };
}

const missing = (ids: readonly string[], board: Board) => no(`${named(ids)} ${ids.length === 1 ? "is" : "are"} not on the board; it has ${board.length === 0 ? "nothing" : named(board.filter(({ body }) => body.kind !== "connect").map(({ id }) => id))}`);
const named = (ids: readonly string[]) => `${ids.slice(0, 20).map((id) => `"${id}"`).join(", ")}${ids.length > 20 ? " and more" : ""}`;

/** Gives what goes by others its place. `touched`: new or changed; `routed`: arrows that have their way already. */
function settled(board: Placed[], touched: ReadonlySet<string>, routed: ReadonlySet<string> = new Set()): Placed[] {
	const all = new Map(board.map((one) => [one.id, one])), moved = new Set(touched), going = new Set<string>(), done = new Set<string>();
	const place = (id: string) => {
		if (done.has(id)) return;
		const one = all.get(id)!, by = leads(one);
		if (going.has(id)) throw no(`"${id}" goes by something that goes by it`);
		going.add(id);
		const lost = by.filter((other) => !all.has(other));
		if (lost.length > 0) throw missing(lost, board);
		by.forEach(place);
		done.add(id);
		if (routed.has(id) || !(moved.has(id) || by.some((other) => moved.has(other)))) return;
		const { body } = one, box = (other: string): Box => all.get(other)!;
		let now = one;
		if (body.kind === "shape" && body.around !== undefined) now = { ...one, ...boxed(around(body.around.map(box), 12)) };
		else if (body.kind === "text" && body.near !== undefined) now = { ...one, ...beside(one, box(body.near), board.flatMap(({ id: other }) => (other === id || other === body.near || !(done.has(other) || leads(all.get(other)!).length === 0) ? [] : stands(all.get(other)!)))) };
		else if (body.kind === "connect") {
			const [a, b] = [all.get(body.from)!, all.get(body.to)!];
			now = wired(one, [edgeOf(a, middle(b)), edgeOf(b, middle(a))]);
		}
		all.set(id, now);
		if (now !== one && (now.x !== one.x || now.y !== one.y || now.w !== one.w || now.h !== one.h)) moved.add(id);
	};
	// Those that go by others last: a note finds its room among all that has a place.
	const free = board.filter((one) => leads(one).length === 0), bound = board.filter((one) => leads(one).length > 0), late = ({ body }: Placed) => (body.kind === "shape" ? 0 : body.kind === "text" ? 1 : 2);
	for (const { id } of [...free, ...bound.sort((a, b) => late(a) - late(b))]) place(id);
	return board.map(({ id }) => all.get(id)!);
}
/** What of an element others should not lie on. */
const stands = (one: Placed): Box[] => (one.body.kind === "connect" ? (one.body.label === undefined ? [] : [labelOf(one.body.label)]) : one.body.kind === "stroke" || one.body.kind === "line" || (one.body.kind === "shape" && one.body.around !== undefined) ? [] : [one]);
const labelOf = ([x, y, w, h]: readonly number[]): Box => ({ x: x!, y: y!, w: w!, h: h! });

/** Beside `by`, on the side asked for, or the first other one that has room. */
function beside(one: Placed, by: Box, others: readonly Box[]): Box {
	const { text, size, bold, wrap, side = "right" } = one.body as Extract<Placed["body"], { kind: "text" }>;
	const at = (where: string): Box => {
		const room = where === "right" ? RIGHT - (by.x + by.w) - 10 : where === "left" ? by.x - 10 - EDGE : WIDTH - 2 * EDGE;
		const its = sizeOf(text, size, wrap ?? Math.max(60, room), { hand: one.look.hand, bold }), w = wrap ?? its.w, x = Math.min(Math.max(EDGE, by.x + by.w / 2 - w / 2), RIGHT - w);
		return { w, h: its.h, ...(where === "left" ? { x: by.x - 10 - w, y: by.y + by.h / 2 - its.h / 2 } : where === "right" ? { x: by.x + by.w + 10, y: by.y + by.h / 2 - its.h / 2 } : where === "above" ? { x, y: by.y - 6 - its.h } : { x, y: by.y + by.h + 6 }) };
	};
	const fits = (box: Box) => box.x >= 0 && box.x + box.w <= WIDTH && box.y >= 0 && !others.some((other) => meet(box, other));
	return boxed([side, "right", "left", "below", "above"].map(at).find(fits) ?? at(side));
}

/** Where a line from its middle to `to` leaves a shape, and a little further. */
function edgeOf(one: Placed, to: Point): Point {
	const [x, y] = middle(one), [dx, dy] = [to[0] - x, to[1] - y], w = one.w / 2 + 4, h = one.h / 2 + 4;
	if (dx === 0 && dy === 0) return [x, y];
	const shape = one.body.kind === "shape" ? one.body.shape : "rect";
	const k = shape === "diamond" ? 1 / (Math.abs(dx) / w + Math.abs(dy) / h) : shape === "ellipse" ? 1 / Math.hypot(dx / w, dy / h) : Math.min(dx === 0 ? Infinity : w / Math.abs(dx), dy === 0 ? Infinity : h / Math.abs(dy));
	return [x + dx * k, y + dy * k];
}

const LABEL = 13;
/** An arrow along `route`, its words over the middle of its longest stretch. */
function wired(one: Placed, route: readonly Point[]): Placed {
	const body = one.body as Extract<Placed["body"], { kind: "connect" }>, points = route.map(([x, y]) => [round(x), round(y)]);
	if (body.text === undefined) return { ...one, ...boxed(spanned(route)), body: { ...given({ ...body, label: undefined }), route: points } };
	const stretch = route.slice(1).map((to, at) => [route[at]!, to] as const).reduce((a, b) => (length(...b) > length(...a) + 1 ? b : a));
	const its = sizeOf(body.text, LABEL, 120, one.look), w = its.w + 8, h = its.h + 2;
	const x = Math.max(2, Math.min(WIDTH - 2 - w, (stretch[0][0] + stretch[1][0]) / 2 - w / 2)), label = boxed({ x, y: (stretch[0][1] + stretch[1][1]) / 2 - h / 2, w, h });
	return { ...one, ...boxed(around([spanned(route), label])), body: { ...body, route: points, label: [label.x, label.y, label.w, label.h] } };
}
const length = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// MARK: A flow chart

type Edges = NonNullable<Flow["edges"]>;
/** Something in a row of a chart: a node, or an arrow passing by on its way to a later row. */
type Spot = { readonly id: string; readonly node?: Flow["nodes"][number]; at: number; w: number; h: number };

/** Row by row, by who leads to whom. An arrow that leads back counts for none of that, and goes around them all. */
function chartOf(chart: Flow, edges: Edges, top: number): Placed[] {
	const down = chart.direction !== "right", ids = chart.nodes.map(({ id }) => id), next = new Map(ids.map((id) => [id, [] as string[]]));
	for (const { from, to } of edges) next.get(from)!.push(to);
	const state = new Map<string, 1 | 2>(), backs = new Set<string>(), key = (from: string, to: string) => JSON.stringify([from, to]);
	const walk = (id: string) => {
		state.set(id, 1);
		for (const to of next.get(id)!) {
			if (state.get(to) === 1) backs.add(key(id, to));
			else if (!state.has(to)) walk(to);
		}
		state.set(id, 2);
	};
	for (const id of ids) if (!state.has(id)) walk(id);
	const row = new Map(ids.map((id) => [id, 0]));
	for (let moved = true; moved; ) {
		moved = false;
		for (const { from, to } of edges) if (!backs.has(key(from, to)) && row.get(to)! <= row.get(from)!) {
			row.set(to, row.get(from)! + 1);
			moved = true;
		}
	}
	const rows: Spot[][] = Array.from({ length: Math.max(...row.values()) + 1 }, () => []);
	for (const node of chart.nodes) rows[row.get(node.id)!]!.push({ id: node.id, node, at: 0, w: 0, h: 0 });
	// An arrow over several rows holds a place in each it passes, so that nothing stands in its way.
	const before = new Map<string, string[]>(), after = new Map<string, string[]>(), ways = new Map<number, string[]>();
	const join = (a: string, b: string) => {
		after.set(a, [...(after.get(a) ?? []), b]);
		before.set(b, [...(before.get(b) ?? []), a]);
	};
	edges.forEach(({ from, to }, index) => {
		if (backs.has(key(from, to)) || from === to) return;
		const way: string[] = [];
		for (let at = row.get(from)! + 1; at < row.get(to)!; at += 1) {
			way.push(`${index} ${at}`);
			rows[at]!.push({ id: `${index} ${at}`, at: 0, w: 0, h: 0 });
		}
		ways.set(index, way);
		[from, ...way, to].reduce((a, b) => (join(a, b), b));
	});
	// Whoever has an arrow back stands outermost, where that one goes.
	const outer = new Set(edges.flatMap(({ from, to }) => (backs.has(key(from, to)) ? [from, to] : [])));
	const order = new Map<string, number>(), number = (line: Spot[]) => line.forEach(({ id }, at) => order.set(id, line.length === 1 ? 0.5 : at / (line.length - 1)));
	rows.forEach(number);
	for (let sweep = 0; sweep < 6; sweep += 1) {
		const by = sweep % 2 === 0 ? before : after;
		for (const line of sweep % 2 === 0 ? rows : [...rows].reverse()) {
			const pull = new Map(line.map(({ id }) => {
				const near = by.get(id) ?? [];
				return [id, near.length === 0 ? order.get(id)! : near.reduce((sum, one) => sum + order.get(one)!, 0) / near.length] as const;
			}));
			line.sort((a, b) => Number(outer.has(a.id)) - Number(outer.has(b.id)) || pull.get(a.id)! - pull.get(b.id)!);
			number(line);
		}
	}

	const loops = edges.filter(({ from, to }) => backs.has(key(from, to)) || from === to), labels = loops.map(({ text, hand = HAND }) => (text === undefined ? 0 : down ? sizeOf(text, LABEL, 120, { hand }).w + 8 : LABEL * (hand ? HANDS : LINE) + 2));
	const lane = (at: number) => 14 + labels.slice(0, at).reduce((sum, w) => sum + Math.max(12, w / 2 + 6), 0) + labels[at]! / 2;
	const aside = loops.length === 0 || !down ? 0 : lane(loops.length - 1) + labels.at(-1)! / 2;
	const room = WIDTH - 2 * EDGE - aside, centre = EDGE + room / 2;
	const GAP = 20, PASS = 14, tall = (node: Flow["nodes"][number], w: number) => {
		const shape = node.shape ?? "rounded", its = sizeOf(node.text, 15, roomIn(shape, w), { hand: node.hand ?? HAND });
		return Math.max(46, shape === "diamond" ? its.h * 1.5 + 26 : shape === "ellipse" ? its.h * 1.35 + 14 : its.h + 22);
	};
	const boxes = new Map<string, Box>();
	if (down) {
		let y = top;
		for (const line of rows) {
			const nodes = line.filter(({ node }) => node !== undefined).length, passing = line.length - nodes;
			const w = Math.min(170, (room - GAP * (line.length - 1) - PASS * passing) / Math.max(1, nodes)), wide = nodes * w + passing * PASS + GAP * (line.length - 1);
			const h = Math.max(...line.map(({ node }) => (node === undefined ? 0 : tall(node, w))));
			let x = centre - wide / 2;
			for (const { id, node } of line) {
				const own = node === undefined ? PASS : w, high = node === undefined ? h : tall(node, w);
				boxes.set(id, { x, y: y + (h - high) / 2, w: own, h: high });
				x += own + GAP;
			}
			y += h + 46;
		}
	} else {
		const w = (room - 44 * (rows.length - 1)) / rows.length;
		const highs = rows.map((line) => line.reduce((sum, { node }) => sum + (node === undefined ? PASS : tall(node, w)), GAP * (line.length - 1))), most = Math.max(...highs);
		rows.forEach((line, at) => {
			let y = top + (most - highs[at]!) / 2;
			for (const { id, node } of line) {
				const h = node === undefined ? PASS : tall(node, w);
				boxes.set(id, { x: EDGE + at * (w + 44), y, w, h });
				y += h + GAP;
			}
		});
	}
	const nodes = chart.nodes.map((node): Placed => ({
		id: node.id, ...boxed(boxes.get(node.id)!), rotation: 0, look: lookOf(node), body: { kind: "shape", shape: node.shape ?? "rounded", text: node.text, size: 15 }, flow: chart.id,
	}));
	const node = new Map(nodes.map((one) => [one.id, one])), whole = around(nodes), taken = new Set<string>();
	const arrows = edges.map((edge, index): Placed => {
		const { from, to, text, arrow = "end" } = edge, a = node.get(from)!, b = node.get(to)!;
		let id = `${chart.id}:${from}>${to}`;
		for (let again = 2; taken.has(id); again += 1) id = `${chart.id}:${from}>${to}#${again}`;
		taken.add(id);
		const plain: Placed = { id, ...NOWHERE, rotation: 0, look: lookOf(edge), body: given({ kind: "connect", from, to, text, arrow, route: [[0, 0], [0, 0]] }), flow: chart.id };
		const back = loops.indexOf(edge);
		if (back >= 0) {
			// Beside itself it leaves lower than it comes back.
			const apart = from === to ? Math.min(a.w, a.h) / 4 : 0;
			if (down) {
				const x = whole.x + whole.w + lane(back), [ya, yb] = [a.y + a.h / 2 + apart, b.y + b.h / 2 - apart];
				return wired(plain, [[a.x + a.w + 3, ya], [x, ya], [x, yb], [b.x + b.w + 4, yb]]);
			}
			const y = whole.y + whole.h + lane(back), [xa, xb] = [a.x + a.w / 2 + apart, b.x + b.w / 2 - apart];
			return wired(plain, [[xa, a.y + a.h + 3], [xa, y], [xb, y], [xb, b.y + b.h + 4]]);
		}
		const way = (ways.get(index) ?? []).flatMap((id): Point[] => {
			const { x, y, w, h } = boxes.get(id)!;
			return down ? [[x + w / 2, y], [x + w / 2, y + h]] : [[x, y + h / 2], [x + w, y + h / 2]];
		});
		return wired(plain, [edgeOf(a, way[0] ?? middle(b)), ...way, edgeOf(b, way.at(-1) ?? middle(a))]);
	});
	return [...nodes, ...arrows];
}

// MARK: What looks wrong

/** Of all that has to do with `of`; without it, of everything. */
export function problemsOf(board: Board, of?: ReadonlySet<string>): Problem[] {
	const found: Problem[] = [], says = (kind: Problem["kind"], ids: string[], text: string) => {
		if (of === undefined || ids.some((id) => of.has(id))) found.push({ kind, ids, text });
	};
	const all = new Map(board.map((one) => [one.id, one]));
	for (const one of board) {
		const { id, body } = one;
		if (one.x < 0 || one.y < 0 || one.x + one.w > WIDTH) says("outside", [id], `"${id}" leaves the board: x ${Math.round(one.x)} to ${Math.round(one.x + one.w)}, y from ${Math.round(one.y)}; keep x within 12 to 388`);
		if ("size" in body && body.size < 14 && (body.kind === "text" || body.text !== undefined)) says("small", [id], `the words of "${id}" are ${body.size} high, too small for a phone: at least 14`);
		if (body.kind === "shape" && body.text !== undefined) {
			const its = sizeOf(body.text, body.size, roomIn(body.shape, one.w), { hand: one.look.hand, bold: body.bold }), room = one.h * (body.shape === "diamond" ? 0.67 : body.shape === "ellipse" ? 0.8 : 1);
			if (its.h > room) says("clipped", [id], `the words of "${id}" need ${its.h} of height at this width and have ${Math.floor(room)}`);
		}
		if (body.kind !== "connect") continue;
		const ends = [all.get(body.from), all.get(body.to)];
		for (const other of board) {
			if (other.body.kind !== "shape" || other.body.around !== undefined || other.id === body.from || other.id === body.to || ends.some((end) => end !== undefined && holds(other, end))) continue;
			if (body.route.slice(1).some((to, at) => passes(body.route[at]!, to, other))) says("crosses", [id, other.id], `the arrow from "${body.from}" to "${body.to}" runs through "${other.id}"`);
		}
	}
	/** A box or a picture may well have something within it; words may not. */
	const frames = (a: { one: Placed; box: Box }, b: { box: Box }) => (a.one.body.kind === "shape" || a.one.body.kind === "image") && holds(a.box, b.box);
	const solid = board.flatMap((one) => stands(one).map((box) => ({ one, box: one.body.kind === "text" && one.body.wrap !== undefined ? { ...box, w: Math.min(box.w, sizeOf(one.body.text, one.body.size, one.body.wrap, one.look).w) } : box })));
	for (const [at, a] of solid.entries()) for (const b of solid.slice(at + 1)) {
		if (a.one.id === b.one.id || a.one.body.kind === "loupe" || b.one.body.kind === "loupe" || !meet(a.box, b.box, 2) || frames(a, b) || frames(b, a)) continue;
		const told = ({ id, body }: Placed) => (body.kind === "connect" ? `the words "${body.text}" of the arrow from "${body.from}" to "${body.to}"` : `"${id}"`);
		says("overlap", [a.one.id, b.one.id], `${told(a.one)} and ${told(b.one)} lie on each other`);
	}
	return found.slice(0, 20);
}
/** Whether the line from `a` to `b` goes through the inside of a box. */
function passes(a: readonly number[], b: readonly number[], { x, y, w, h }: Box): boolean {
	let [from, to] = [0, 1];
	for (const [start, step, low, high] of [[a[0]!, b[0]! - a[0]!, x + 4, x + w - 4], [a[1]!, b[1]! - a[1]!, y + 4, y + h - 4]] as const) {
		if (step === 0) {
			if (start <= low || start >= high) return false;
			continue;
		}
		const [s, t] = [(low - start) / step, (high - start) / step];
		[from, to] = [Math.max(from, Math.min(s, t)), Math.min(to, Math.max(s, t))];
	}
	return from < to;
}

/** How far down the board goes. */
export const heightOf = (board: readonly Box[]) => Math.max(200, Math.ceil(Math.max(0, ...board.map(({ y, h }) => y + h)) + 24));
/** Whether something may be in a region, however it is turned. */
export function inRegion(one: Box & { readonly rotation: number }, region: Box): boolean {
	const [x, y] = middle(one), reach = one.rotation === 0 ? undefined : Math.hypot(one.w, one.h) / 2;
	const box = reach === undefined ? one : { x: x - reach, y: y - reach, w: 2 * reach, h: 2 * reach };
	return box.x <= region.x + region.w && region.x <= box.x + box.w && box.y <= region.y + region.h && region.y <= box.y + box.h;
}

// Every whiteboard's elements, a row each. A call is one transaction: all of it, or nothing.
import { type Caller, Caller as CallerOf, eq, type FacetHost, int, invalid, json, method, num, obj, type PiRoamPrincipal, queries, query, str, type Tx, arr } from "@earendil-works/pi-roam/v1";
import { BoardId, Body, Change, Element, Flow, Item, Look, MOST, Problem } from "./contract.ts";
import { change, erase, flow, heightOf, type Outcome, type Placed, put, Refusal } from "./layout.ts";
import { whiteboard } from "./plugin.ts";

const Done = obj({ ids: arr(str()), problems: arr(Problem) }), Sheet = obj({ rev: int(), height: num() });
const By = { board: BoardId, author: CallerOf };
export const Boards = whiteboard.local("store", {
	version: 1,
	params: {},
	members: {
		elements: queries(Element, { of: obj({ board: BoardId }) }),
		sheets: queries(Sheet, { of: obj({ board: BoardId }) }),
		put: method(obj({ ...By, items: arr(Item) }), Done),
		flow: method(obj({ ...By, chart: Flow }), Done),
		change: method(obj({ ...By, items: arr(Change) }), Done),
		erase: method(obj({ ...By, ids: arr(str()) }), Done),
		/** Safe to do again. */
		drop: method(obj({ board: BoardId })),
	},
});

const Elements = whiteboard.table("elements", {
	version: 1,
	columns: {
		board: BoardId, element: str(), z: int(), author: json(CallerOf, { version: 1 }),
		x: num(), y: num(), w: num(), h: num(), rotation: num(),
		look: json(Look, { version: 1 }), body: json(Body, { version: 1 }), flow: str(),
	},
	key: ["board", "element"],
	indexes: { by_z: ["board", "z"] },
});
/** `letters` and `points` are all of the board's together; `nextZ` lies above all there is. */
const Rows = whiteboard.table("boards", {
	version: 1,
	columns: { board: BoardId, rev: int(), nextZ: int(), elements: int(), points: int(), letters: int(), height: num() },
	key: ["board"],
});

const pointsIn = ({ body }: Placed) => (body.kind === "stroke" ? body.points.length : 0);
const lettersIn = ({ body }: Placed) => ("text" in body && body.text !== undefined ? [...body.text].length : 0);
const sum = (all: readonly Placed[], of: (one: Placed) => number) => all.reduce((total, one) => total + of(one), 0);

export function serveBoards(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Boards, (_params, self) => {
		const elements = self.table(Elements), rows = self.table(Rows);
		const of = (board: BoardId) => query(Elements).where((row) => eq(row.board, board)).orderBy((row) => row.z, "asc");
		/** Has `change` work on all of a board, and writes down only what it changed. */
		const altered = (board: BoardId, author: Caller, ctx: any, alter: (now: Placed[]) => Outcome) => self.tx(async (tx: Tx) => {
			const before: { placed: Placed; z: number; author: Caller }[] = [];
			for await (const { element, z, author, x, y, w, h, rotation, look, body, flow } of tx.rows(elements, of(board))) before.push({ placed: { id: element, x, y, w, h, rotation, look, body, ...(flow === "" ? {} : { flow }) }, z, author });
			let outcome: Outcome;
			try {
				outcome = alter(before.map(({ placed }) => placed));
			} catch (error) {
				throw error instanceof Refusal ? invalid("args", error.message) : error;
			}
			const now = outcome.elements, old = new Map(before.map((one) => [one.placed.id, one])), left = new Set(old.keys());
			for (const [what, has, most] of [["elements", now.length, MOST.elements], ["points of strokes", sum(now, pointsIn), MOST.points], ["letters", sum(now, lettersIn), MOST.letters]] as const) if (has > most) throw invalid("args", `a whiteboard holds ${most} ${what} at most, and this would make ${has}: erase some, or make another board`);
			let z = -1, changed = 0;
			for (const placed of now) {
				const was = old.get(placed.id);
				left.delete(placed.id);
				// Whoever stays above what is under it keeps its place in the order.
				z = was !== undefined && was.z > z ? was.z : z + 1;
				if (was !== undefined && was.z === z && JSON.stringify(sorted(was.placed)) === JSON.stringify(sorted(placed))) continue;
				changed += 1;
				const { id, flow = "", ...rest } = placed;
				tx.put(elements, { board, element: id, z, author: was?.author ?? author, flow, ...rest });
			}
			for (const element of left) tx.delete(elements, { board, element });
			if (changed > 0 || left.size > 0) tx.put(rows, { board, rev: ((await tx.get(rows, { board }))?.rev ?? 0) + 1, nextZ: z + 1, elements: now.length, points: sum(now, pointsIn), letters: sum(now, lettersIn), height: heightOf(now) });
			return { ids: outcome.ids, problems: outcome.problems };
		}, ctx);
		return {
			elements: self.queries(elements, {
				map: ({ element, z, author, x, y, w, h, rotation, look, body, flow }) => ({ id: element, z, author, x, y, w, h, rotation, look, body, ...(flow === "" ? {} : { flow }) }),
				reads: ["element", "z", "author", "x", "y", "w", "h", "rotation", "look", "body", "flow"],
			}, { of: ({ board }: { board: BoardId }) => of(board) }),
			sheets: self.queries(rows, { map: ({ rev, height }) => ({ rev, height }), reads: ["rev", "height"] }, { of: ({ board }: { board: BoardId }) => query(Rows).where((row) => eq(row.board, board)) }),
			put: ({ board, author, items }, ctx) => altered(board, author, ctx, (now) => put(now, items)),
			flow: ({ board, author, chart }, ctx) => altered(board, author, ctx, (now) => flow(now, chart)),
			change: ({ board, author, items }, ctx) => altered(board, author, ctx, (now) => change(now, items)),
			erase: ({ board, author, ids }, ctx) => altered(board, author, ctx, (now) => erase(now, ids)),
			drop: ({ board }, ctx) => self.tx(async (tx) => {
				tx.deleteWhere(elements, (row) => eq(row.board, board));
				tx.delete(rows, { board });
				return null;
			}, ctx),
		};
	});
}
/** The same whatever order the fields came in. */
const sorted = (value: unknown): unknown => (Array.isArray(value) ? value.map(sorted) : typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, sorted(one)])) : value);

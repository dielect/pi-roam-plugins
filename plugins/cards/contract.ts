import { agentTool, arr, lit, num, obj, oneOf, opt, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { cards } from "./plugin.ts";

export { messages } from "./messages.ts";

export const SWITCHES = ["show"] as const;

/** Whether agents draw cards: one in Pi for every session, which a project or a session may override. */
export const CardsKind = cards.thing("tools", toolSwitches(SWITCHES, "Answer cards"));

/** The tool as the app finds it in an answer. */
export const SHOW = agentTool(CardsKind.name, "show");

const Id = str({ min: 1, max: 40 });
const Tone = oneOf("plain", "good", "warn", "bad", "quiet");

/**
 * What a card is made of: A2UI's flat list, each part with an `id` and its `component`, the outermost one called `root`. The
 * app draws the ones it knows and leaves out the rest, so a new one here breaks no older app.
 */
export const PARTS = {
	Card: obj({ id: lit("root"), component: lit("Card"), title: str({ min: 1, max: 60 }), note: opt(str({ max: 80 })), children: arr(Id, { min: 1, max: 12 }) }),
	Text: obj({ id: Id, component: lit("Text"), text: str({ min: 1, max: 600 }), tone: opt(Tone) }),
	Stats: obj({
		id: Id, component: lit("Stats"),
		items: arr(obj({ label: str({ min: 1, max: 24 }), value: str({ min: 1, max: 20 }), change: opt(str({ max: 20 })), tone: opt(Tone) }), { min: 1, max: 4 }),
	}),
	Chart: obj({
		id: Id, component: lit("Chart"), label: str({ min: 1, max: 60 }), kind: opt(oneOf("line", "bar")),
		points: arr(obj({ x: str({ max: 20 }), y: num() }), { min: 2, max: 60 }), limit: opt(num()),
	}),
	Table: obj({ id: Id, component: lit("Table"), columns: arr(str({ max: 40 }), { min: 2, max: 6 }), rows: arr(arr(str({ max: 160 }), { min: 2, max: 6 }), { min: 1, max: 30 }) }),
};

export const Card = obj({ components: arr(union([PARTS.Card, PARTS.Text, PARTS.Stats, PARTS.Chart, PARTS.Table]), { min: 2, max: 13 }) });
export type Card = Static<typeof Card>;

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { type CodeModeTool, defineTool, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { asCard } from "./card.ts";
import { Card, CardsKind, SHOW, SWITCHES } from "./contract.ts";
import { liveTools } from "./livetools.ts";

/** Direct, so its arguments reach the app as the model writes them: a script's would come at once, at its end. */
const show = defineTool({
	name: SHOW,
	direct: true,
	callers: ["model"],
	scope: "main",
	description:
		"Draws a card in your answer: key figures (Stats, 1-4), a trend or comparison (Chart), rows with columns (Table), " +
		"a short remark (Text). Use it when the answer is mostly numbers or comparisons that are easier to see than to read, " +
		"at most one per answer; for prose, code, steps or a single number, just write. Only real data. " +
		"components: first { id: \"root\", component: \"Card\", title, children: [ids in order] }, then each child, written in " +
		"the order shown, what matters most first: the chat shows about half a screen of it, the rest once it is opened. " +
		"Numbers in Stats are text with their unit (\"1.24 s\"); put a Chart's unit in its label; limit is a threshold line; " +
		"tone colors a change (good, warn, bad). It fits a phone: short labels, 2-4 table columns. " +
		"The card may not show on other clients: state the conclusion in your text as well, without repeating the figures.",
	parameters: Card,
	prepareArguments: asCard,
	replay: "safe",
	execute: async () => ({ output: [{ type: "text", text: "The card is shown." }] }),
});

export default defineFacet((host, self) => {
	// The switches are typed for tools behind code mode alone, though the harness gives a direct one the same way.
	switchedTools(self, CardsKind, [show as unknown as CodeModeTool]);
	switchesTools(self, CardsKind, { description: "Whether agents here draw answer cards.", names: SWITCHES, seed: "Answer cards" });
	liveTools(host);
});

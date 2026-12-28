import { cards } from "./plugin.ts";

export const messages = cards.messages({
	en: {
		kindTitle: "Answer cards",
		toolsNote: "Agents can draw figures, charts and tables in their answers. The iPhone app shows them; this page shows a tool step.",
		toolsHidden: "Disabled here: agents here and below draw no cards.",
		toolShow: "Draw cards",
		cardTitle: "Card",
		cardOnPhone: "This card is used in the Pi Roam app for iPhone. Here is what is kept in it:",
		tickRead: "Look",
		tickUse: "Use",
		tickWrite: "Write",
	},
});

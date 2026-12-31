import { questions } from "./plugin.ts";

export const messages = questions.messages({
	en: {
		kindTitle: "More questions",
		toolsNote: "Agents can ask people to pick several of a list, and to write an answer with suggestions to begin from.",
		toolsHidden: "Disabled here: agents here and below ask only Pi Roam's own questions.",
		toolSeveral: "Ask to pick several",
		toolWrite: "Ask for words, with suggestions",
		severalTitle: "Pick some",
		wordsTitle: "Write an answer",
		pick: (least: number, most: number) => (least === most ? `Pick ${least}.` : `Pick ${least} to ${most}.`),
		answer: "Answer",
		decline: "Decline",
		failed: "That didn't arrive. Try again.",
	},
});

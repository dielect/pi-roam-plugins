// Two requests beside Pi Roam's own `Question`, which has one text for an answer: several of a list, and words with
// suggestions. Neither ever comes in place of the other or of `Question`: an answer keeps the shape it was asked for in.
import { arr, described, int, invalid, method, obj, opt, participant, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { questions } from "./plugin.ts";

export const VERSION = "0.1.0";

/** Which version of the plugin answers. For whoever is signed in. */
export const About = questions.remote("about", { version: 1, params: {}, hostAddress: () => Server(), state: {}, methods: { version: method(obj({}), str()) } });

/** Whether agents have the two. One in Pi for every session, which a project or a session may override. */
export const SWITCHES = ["several", "write"] as const;
export const FormsKind = questions.thing("forms", toolSwitches(SWITCHES, "More questions"));

/** As long as in Pi Roam's own. */
const Words = described(str({ min: 1, max: 4000 }), "The question the person sees.");
const Id = str({ min: 1, max: 100 });

export const SeveralInput = obj({
	question: Words,
	options: arr(obj({ id: Id, label: str({ min: 1, max: 400 }) }), { min: 2, max: 20 }),
	minSelections: int({ min: 1 }),
	maxSelections: int({ min: 1 }),
});
export const SeveralAnswer = obj({ selectedIds: arr(Id, { min: 1, max: 20 }) });
type Several = Static<typeof SeveralInput>;

const twice = (all: readonly string[]) => new Set(all).size < all.length;
/** What no schema tells of an ask: its ids are its own, and as many can be picked as it says. */
export function checkAsk({ options, minSelections, maxSelections }: Several): void {
	if (twice(options.map(({ id }) => id))) throw invalid("args", "Each option needs an id of its own.");
	if (minSelections > maxSelections || maxSelections > options.length) throw invalid("args", `minSelections must be at most maxSelections, and that at most the number of options (${options.length}).`);
}
export function checkPicks({ options, minSelections, maxSelections }: Several, { selectedIds }: Static<typeof SeveralAnswer>): void {
	if (twice(selectedIds) || !selectedIds.every((id) => options.some((option) => option.id === id))) throw invalid("args", "Pick among the options, each at most once.");
	if (selectedIds.length < minSelections || selectedIds.length > maxSelections) throw invalid("args", `Pick ${minSelections} to ${maxSelections} of them.`);
}
/** In the order they were asked in, whatever order they were picked in. */
export const picked = ({ options }: Several, ids: readonly string[]) => options.filter(({ id }) => ids.includes(id));

/** Settling one wakes the call that asked, with the answer (`notice`): it starts no turn of its own. */
const asked = { version: 1, raisedBy: "agents", workerRaise: true, notice: false, answeredBy: { atLeast: participant }, waiting: "Waiting for an answer" } as const;

export const AskSeveral = questions.request("several", {
	...asked,
	input: SeveralInput,
	answer: SeveralAnswer,
	title: messages.message("severalTitle"),
	describe: ({ question }) => question,
	validateAnswer: checkPicks,
});

export const AskWords = questions.request("words", {
	...asked,
	input: obj({ question: Words, suggestions: opt(arr(str({ min: 1, max: 400 }), { max: 4 })) }),
	answer: obj({ text: str({ min: 1, max: 4000 }) }),
	title: messages.message("wordsTitle"),
	describe: ({ question }) => question,
	validateAnswer: (_input, { text }) => {
		if (text.trim() === "") throw invalid("args", "Write an answer.");
	},
});

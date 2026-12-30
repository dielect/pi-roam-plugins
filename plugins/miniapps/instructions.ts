// What agents are told of mini apps at all times, whether one is made or not: what they are for, and where it says how. All of
// that is in `guides.ts`, which is read once one is to be made.
import { LAYOUTS } from "./guides.ts";

export const DESCRIPTION =
	"Mini apps (小应用, which people may also call cards): small native interfaces on the person's iPhone, to look at (key figures, a trend, a comparison, pictures) or to use (a to-do list, " +
	"a calculator, a tracker, a form). Make one when something is easier to see than to read, or when the person wants something to use, " +
	"change or come back to. They live in the conversation, and are no project with code of its own; for an answer in prose, code, how something is done or a single number, just write.";

const READ = "tools.shanhai__miniapps__miniapp__guide";

/** What the tools that go on with one are listed as: the rest stands with the one that makes them. */
export const NAMED = "Mini apps (小应用, cards) on the person's iPhone: how one is written, and reading, looking at and changing those that are there.";

/** With the tool that makes them, as the model has that before it at all times. */
export const MAKING = [
	`**Read first how one is written**, in code mode: \`${READ}({ about })\`, with a layout's name or "components", or with several as an array. Once in a conversation is enough for each; what is guessed does not run.`,
	"A layout is a whole page the phone draws, and looks better than what is put together from components: where what you have is of its kind, take it.",
	[...Object.entries(LAYOUTS).map(([name, what]) => `- ${name}: ${what}`), "- components: everything else: figures, charts, tables, lists, forms, controls, pictures among them.", "- network, beside one of these: it reads something from the web by itself (weather, prices, a sensor), or switches something real (a light, a scene, music)."].join("\n"),
].join("\n\n");

/** Of the tools that go on with one, behind code mode. */
export const INSTRUCTIONS =
	"`guide` says how a mini app is written: read it before `shanhai__miniapps__miniapp__make`, which you call yourself, and before edit and rewrite. " +
	"What is wrong with a change comes back in words, and the mini app stays as it was. After a change that shows, look at it once.";
/** Goes with what is wrong with a script. */
export const HELP = `How one is written: \`${READ}({ about: "components" })\`, or a layout's name.`;

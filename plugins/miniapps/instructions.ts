// What agents are told of mini apps at all times, whether one is made or not: what they are for, and where it says how. All of
// that is in `guides.ts`, which is read once one is to be made.

export const DESCRIPTION =
	"Mini apps (小应用, which people may also call cards): small native interfaces on the person's iPhone, to look at (key figures, a trend, a comparison, pictures) or to use (a to-do list, " +
	"a calculator, a tracker, a form). Make one when something is easier to see than to read, or when the person wants something to use, " +
	"change or come back to. They live in the conversation, and are no project with code of its own; for an answer in prose, code, how something is done or a single number, just write.";

const READ = "tools.shanhai__miniapps__miniapp__guide";

/** What the tools that go on with one are listed as: the rest stands with the one that makes them. */
export const NAMED = "Mini apps (小应用, cards) on the person's iPhone: how one is written, and reading, looking at and changing those that are there.";

/** With the tool that makes them, as the model has that before it at all times. */
export const MAKING = [
	`**Read first how one is written**, in code mode: \`${READ}({ about: "components" })\`. Once in a conversation is enough; what is guessed does not run. With \`about: ["components", "network"]\` also how it reads something from the web by itself (weather, prices, a sensor) or switches something real (a light, a scene, music).`,
	"Each one is designed for what it is about and for when the person will open it: there is no page to fill in. Settle first what they should see first and what they will do with it. A few things the phone draws whole, such as a breathing exercise, a sound machine, a flight on a map or a bill to split; that guide says which, and when.",
].join("\n\n");

/** Of the tools that go on with one, behind code mode. */
export const INSTRUCTIONS =
	"`guide` says how a mini app is written: read it before `shanhai__miniapps__miniapp__make`, which you call yourself, and before edit and rewrite. " +
	"What is wrong with a change comes back in words, and the mini app stays as it was. After a change that shows, look at it once. A change keeps what the person knows of the page, unless they want it otherwise.";
/** Goes with what is wrong with a script. */
export const HELP = `How one is written: \`${READ}({ about: "components" })\`, or the name of what the phone draws whole.`;

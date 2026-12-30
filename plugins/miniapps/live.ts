// A mini app: its definition, which an agent writes, and its data and pictures, which people and agents share. One that is only
// looked at is one without any actions.
import {
	type Address, arr, bool, editor, EpochMs, type IdOf, int, lit, listOf, map, method, nul, nullable, num, obj, oneOf, opt, participant, Server, type Static, str, union, unknown, viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { miniapps } from "./plugin.ts";

export type { Address };
export const MOST = { source: 256 * 1024, rows: 5000, bytes: 1024 * 1024, perCall: 500, answers: 300, components: 3000, versions: 50, text: 4000, pictures: 40, picture: 400 * 1024 };

/** Names an action, with what it is given; a control adds what the person chose. */
const Tap = arr(unknown(), { min: 1, max: 6 });
const Words = str({ max: 4000 }), Short = str({ max: 200 }), Tone = oneOf("plain", "good", "warn", "bad", "quiet"), Name = str({ min: 1, max: 60 });
const Symbol = str({ min: 1, max: 60 }), Children = opt(arr(unknown(), { max: 2000 })), Key = opt(union([str({ max: 200 }), num()])), Id = union([str({ min: 1, max: 200 }), num()]);
const part = <F extends object>(name: string, fields: F) => obj({ component: lit(name), key: Key, ...fields } as never) as any;
/** Moves on by itself for as long as it is said; what comes, goes and changes moves anyway. */
const Motion = opt(oneOf("pulse", "bounce", "spin", "breathe"));
/** With where it is from its own time zone: "2026-01-31T08:45+09:00". */
const Moment = str({ min: 16, max: 40 });
const Point = obj({ lat: num({ min: -90, max: 90 }), lon: num({ min: -180, max: 180 }) });
/** `code`: a few letters that stand for it, large. Without `lat` and `lon` the way is drawn without a map. */
const Place = obj({ code: str({ min: 1, max: 12 }), title: opt(Short), lat: opt(num({ min: -90, max: 90 })), lon: opt(num({ min: -180, max: 180 })), note: opt(Short) });
/** Either `tap`, an action that gets the new value last, or `set`, the name of something `local` that becomes it. */
const BOUND = { tap: opt(Tap), set: opt(Name) };

/** All a mini app is built of. The app draws each with the system's own; how it looks by day and night is the app's alone. */
export const COMPONENTS: Readonly<Record<string, any>> = {
	/** `look`: what all of it stands on, in what letters, and the one colour of what is pressed. "night" and "film" are dark by day, too. */
	App: part("App", { look: opt(obj({ ground: opt(oneOf("plain", "paper", "mist", "dawn", "meadow", "night", "film")), letters: opt(oneOf("plain", "serif", "round")), accent: opt(oneOf("blue", "teal", "green", "gold", "orange", "red", "pink", "violet")) })), children: Children }),
	/** A large picture, or a coloured ground, with words on it. First in the App it goes up to the edges. `over`: small, above the title. */
	Cover: part("Cover", { picture: opt(nullable(Name)), about: opt(Short), over: opt(nullable(Short)), title: opt(nullable(Short)), note: opt(nullable(Short)), high: opt(oneOf("short", "medium", "tall")), at: opt(oneOf("top", "center", "foot")), children: Children }),
	/** What belongs together, on a ground of its own. */
	Panel: part("Panel", { fill: opt(oneOf("soft", "tint", "outline")), children: Children }),
	/** Pictures with a few words each: in two columns as high as they are, in a row to swipe, or one under the other. */
	Photos: part("Photos", { style: opt(oneOf("columns", "row", "large")), children: Children }),
	Photo: part("Photo", { key: Id, picture: opt(nullable(Name)), title: opt(nullable(Short)), note: opt(nullable(Short)), text: opt(nullable(Words)), tap: opt(Tap) }),
	/** One after the other in time. `at`: when it really is; the phone then shows by its own clock what is over and what is on. */
	Timeline: part("Timeline", { empty: opt(Short), children: Children }),
	Moment: part("Moment", { key: Id, time: str({ min: 1, max: 24 }), title: Short, note: opt(nullable(Short)), text: opt(nullable(Words)), icon: opt(Symbol), picture: opt(nullable(Name)), at: opt(nullable(Moment)), done: opt(bool()), tap: opt(Tap) }),
	/** Counts by the phone's clock. `after`: what it says once that is reached. */
	Countdown: part("Countdown", { to: Moment, label: opt(Short), after: opt(Short), style: opt(oneOf("large", "tiles", "line")) }),
	/** One beside the other, to swipe through. */
	Pages: part("Pages", { children: Children }),
	/** Real places on a map with streets. `route`: joined in their order. */
	Places: part("Places", { places: arr(obj({ title: Short, lat: num({ min: -90, max: 90 }), lon: num({ min: -180, max: 180 }), icon: opt(Symbol) }), { min: 1, max: 30 }), route: opt(bool()), high: opt(oneOf("short", "medium", "tall")) }),
	Stack: part("Stack", { across: opt(bool()), align: opt(oneOf("leading", "center", "trailing")), children: Children }),
	Grid: part("Grid", { columns: int({ min: 1, max: 6 }), children: Children }),
	Section: part("Section", { title: opt(Short), note: opt(Short), children: Children }),
	Bar: part("Bar", { children: Children }),
	Divider: part("Divider", {}),
	/** One of the mini app's own pictures, by its id. `own`: as it is; `round`: a face, or a sign. */
	Image: part("Image", { picture: Name, about: opt(Short), shape: opt(oneOf("own", "wide", "square", "round")) }),
	/** A layout: it has the App to itself. `like`: an action that is given a note's key; `liked`: the keys of those that are. */
	Notes: part("Notes", { style: opt(oneOf("stroll", "compact", "airy")), like: opt(Name), liked: opt(arr(Id, { max: 2000 })), empty: opt(Short), children: Children }),
	/** The first of its pictures is its cover. */
	Note: part("Note", { key: Id, title: Short, note: opt(nullable(Short)), icon: opt(Symbol), pictures: opt(arr(Name, { max: 9 })), text: opt(nullable(Words)) }),
	/** A layout. `check`: an action that is given several keys, and whether they are done now; `done`: the keys of those that are, the latest last. */
	Checklist: part("Checklist", { style: opt(oneOf("bag", "autumn", "list")), note: opt(Short), check: Name, done: opt(arr(Id, { max: 2000 })), add: opt(Name), remove: opt(Name), move: opt(Name), empty: opt(Short), children: Children }),
	/** `gear`: which of the phone's drawings it is; one it has none of gets a luggage tag. */
	Item: part("Item", { key: Id, title: Short, gear: opt(nullable(Short)), icon: opt(nullable(Symbol)) }),
	/** A layout: one result, and the few things it follows from. */
	Slip: part("Slip", { style: opt(oneOf("persimmon", "lemon", "mint")), label: Short, value: Short, unit: opt(str({ max: 6 })), note: opt(nullable(Short)), lines: opt(arr(obj({ label: Short, value: Short }), { max: 4 })), copy: opt(Words), reset: opt(Tap), children: Children }),
	Amount: part("Amount", { title: Short, value: num({ min: 0 }), unit: opt(str({ max: 6 })), digits: opt(int({ min: 0, max: 4 })), max: opt(num({ min: 1, max: 999_999_999 })), ...BOUND }),
	/** A layout. `wish`: an action that is given a poster's key; `word`: what that is called. The same key may stand on several shelves. */
	Posters: part("Posters", { style: opt(oneOf("wide", "tall", "short")), featured: opt(arr(Id, { max: 8 })), wish: opt(Name), wished: opt(arr(Id, { max: 2000 })), word: opt(str({ min: 1, max: 6 })), empty: opt(Short), children: Children }),
	Shelf: part("Shelf", { title: Short, children: Children }),
	/** `lettered`: its picture has its title in it already. */
	Poster: part("Poster", { key: Id, title: Short, second: opt(nullable(Short)), note: opt(nullable(Short)), picture: opt(nullable(Name)), lettered: opt(bool()), text: opt(nullable(Words)) }),
	/** A layout: something to read from beginning to end. `name`: its masthead, short and in Latin letters where that is possible. */
	Journal: part("Journal", { style: opt(oneOf("masthead", "wide", "light")), name: str({ min: 1, max: 24 }), series: opt(Short), issue: opt(Short), title: Short, note: opt(nullable(Short)), cover: opt(nullable(Name)), about: opt(Short), empty: opt(Short), children: Children }),
	Chapter: part("Chapter", { key: Id, title: Short, text: Words, picture: opt(nullable(Name)), about: opt(nullable(Short)), quote: opt(nullable(Short)) }),
	/** A layout: one picture after the other, each with a few words. */
	Story: part("Story", { style: opt(oneOf("open", "plain", "close")), empty: opt(Short), children: Children }),
	/** `word`: a name in large letters over the picture. `label`: which one it is, "DAY 01". */
	Scene: part("Scene", { key: Id, title: Short, word: opt(nullable(str({ max: 14 }))), label: opt(nullable(str({ max: 14 }))), place: opt(nullable(Short)), text: opt(nullable(Short)), picture: opt(nullable(Name)), about: opt(nullable(Short)) }),
	/** A layout: cards to turn over and to collect. `collect`: an action that is given a card's key. */
	Album: part("Album", { style: opt(oneOf("sage", "linen", "mist")), name: opt(str({ max: 24 })), collect: opt(Name), collected: opt(arr(Id, { max: 2000 })), empty: opt(Short), children: Children }),
	Specimen: part("Specimen", { key: Id, title: Short, latin: opt(nullable(Short)), kind: opt(nullable(str({ max: 20 }))), picture: opt(nullable(Name)), fact: opt(nullable(Short)), text: opt(nullable(Words)), hint: opt(nullable(Short)) }),
	/** A layout: one exercise that goes by the clock, on the phone alone. `done`: an action that is given how many minutes it was. */
	Breath: part("Breath", { style: opt(oneOf("tide", "dawn", "dusk")), minutes: arr(num({ min: 0.25, max: 180 }), { min: 1, max: 5 }), rhythms: arr(obj({ title: Short, phases: arr(obj({ word: str({ min: 1, max: 6 }), seconds: num({ min: 1, max: 10800 }), to: oneOf("open", "closed", "still") }), { min: 1, max: 6 }) }), { min: 1, max: 5 }), done: opt(Name) }),
	/**
	 * A layout: a machine with a dial, a display and up to four faders, each 0 to 100. With `sound` in its channels the phone plays
	 * them itself, and its switch is the phone's; without, `power` is an action that is given whether it is on.
	 */
	Console: part("Console", { style: opt(oneOf("dots", "scope", "needle")), dial: Short, value: num({ min: 0, max: 100 }), turn: Name, on: opt(bool()), power: opt(Name), preset: opt(nullable(Short)), presets: opt(arr(Short, { min: 1, max: 12 })), choose: opt(Name), level: Name, mute: opt(Name), empty: opt(Short), children: Children }),
	Channel: part("Channel", { key: Id, title: Short, icon: opt(Symbol), sound: opt(oneOf("rain", "wind", "waves", "fire")), value: num({ min: 0, max: 100 }), on: opt(bool()) }),
	/** A layout: something on its way from one place to another, on a map the phone draws. By the clock, unless `done` says how far it is. */
	Track: part("Track", {
		style: opt(oneOf("even", "map", "compact")), name: Short, icon: opt(oneOf("plane", "train", "car", "ship", "parcel", "walk")), from: Place, to: Place, via: opt(arr(Point, { max: 60 })), starts: opt(nullable(Moment)), ends: opt(nullable(Moment)),
		done: opt(nullable(num({ min: 0, max: 1 }))), seen: opt(nullable(Moment)), state: opt(nullable(str({ max: 20 }))), replay: opt(bool()), details: opt(arr(obj({ label: Short, value: Short }), { max: 6 })), note: opt(nullable(Short)),
	}),
	Text: part("Text", { text: Words, style: opt(oneOf("body", "title", "note", "display", "code", "huge", "heading", "lead", "quote")), tone: opt(Tone), align: opt(oneOf("leading", "center", "trailing")) }),
	Icon: part("Icon", { name: Symbol, size: opt(oneOf("small", "medium", "large")), tone: opt(Tone), motion: Motion }),
	Badge: part("Badge", { text: Short, tone: opt(Tone), motion: Motion }),
	Stats: part("Stats", { items: arr(obj({ label: Short, value: Short, change: opt(Short), tone: opt(Tone) }), { min: 1, max: 4 }) }),
	Chart: part("Chart", { label: opt(Short), kind: opt(oneOf("line", "bar")), points: arr(obj({ x: str({ max: 20 }), y: num() }), { max: 200 }), limit: opt(num()) }),
	Table: part("Table", { columns: arr(Short, { min: 1, max: 6 }), rows: arr(arr(Short, { min: 1, max: 6 }), { max: 200 }) }),
	Gauge: part("Gauge", { value: num(), min: opt(num()), max: opt(num()), label: opt(Short), tone: opt(Tone) }),
	Progress: part("Progress", { value: opt(num({ min: 0, max: 1 })), label: opt(Short) }),
	Button: part("Button", { title: Short, icon: opt(Symbol), style: opt(oneOf("plain", "glass", "prominent")), tone: opt(oneOf("plain", "bad")), on: opt(bool()), disabled: opt(bool()), tap: Tap }),
	Toggle: part("Toggle", { title: Short, note: opt(Short), icon: opt(Symbol), value: bool(), disabled: opt(bool()), ...BOUND }),
	Slider: part("Slider", { title: opt(Short), value: num(), min: num(), max: num(), step: opt(num()), unit: opt(str({ max: 20 })), ...BOUND }),
	Stepper: part("Stepper", { title: Short, value: num(), min: opt(num()), max: opt(num()), step: opt(num()), unit: opt(str({ max: 20 })), ...BOUND }),
	Segments: part("Segments", { value: Short, options: arr(Short, { min: 2, max: 5 }), ...BOUND }),
	Menu: part("Menu", { title: Short, value: opt(Short), options: arr(Short, { min: 1, max: 50 }), ...BOUND }),
	Field: part("Field", { title: opt(Short), value: Words, hint: opt(Short), kind: opt(oneOf("text", "number", "long")), set: Name, submit: opt(Tap) }),
	DatePicker: part("DatePicker", { title: Short, value: str({ max: 40 }), time: opt(bool()), ...BOUND }),
	List: part("List", { empty: opt(Short), move: opt(Name), children: Children }),
	Row: part("Row", { key: Id, title: Words, note: opt(nullable(Short)), detail: opt(nullable(Short)), icon: opt(Symbol), picture: opt(nullable(Name)), tone: opt(Tone), check: opt(bool()), tap: opt(Tap), remove: opt(Tap) }),
};

// MARK: Its data

export const Type = oneOf("text", "number", "bool", "date");
export type Type = Static<typeof Type>;
/** `lists`: the fields of a row, by name. `values`: single ones, and what they are at first. */
export const Data = obj({ lists: opt(map(map(Type))), values: opt(map(obj({ type: Type, start: unknown() }))) });
export type Data = Static<typeof Data>;
const RowId = str({ min: 1, max: 80 }), Fields = map(unknown());
export const Op = union([
	obj({ op: lit("add"), list: Name, id: RowId, fields: Fields }),
	obj({ op: lit("set"), list: Name, id: RowId, fields: Fields }),
	obj({ op: lit("delete"), list: Name, id: RowId }),
	/** `before`: the row it comes to stand above; null: the end. */
	obj({ op: lit("move"), list: Name, id: RowId, before: nullable(RowId) }),
	obj({ op: lit("value"), name: Name, value: unknown() }),
]);
export type Op = Static<typeof Op>;
/** What a new one can begin with: there is nothing yet to change. */
export const FirstOp = union([obj({ op: lit("add"), list: Name, id: RowId, fields: Fields }), obj({ op: lit("value"), name: Name, value: unknown() })]);
export const Row = obj({ list: Name, id: RowId, at: int(), fields: Fields });
export type Row = Static<typeof Row>;
export const Value = obj({ name: Name, value: unknown() });
export type Value = Static<typeof Value>;

/** How a request is signed: with a secret the person types in the app, by its name. A bearer token, or in this header or query. */
const Secret = union([str({ min: 1, max: 40 }), obj({ name: str({ min: 1, max: 40 }), header: opt(str({ min: 1, max: 60 })), prefix: opt(str({ max: 20 })), query: opt(str({ min: 1, max: 60 })) })]);
const Url = str({ min: 8, max: 2000 }), Headers = opt(map(str({ max: 300 }))), Seconds = int({ min: 2, max: 86400 });
/** Read again every so many seconds while somebody looks at the mini app; `always`: also while nobody does, every 5 minutes at most. */
export const Source = obj({ url: Url, title: opt(str({ max: 40 })), every: opt(Seconds), always: opt(bool()), secret: opt(Secret), headers: Headers, as: opt(oneOf("json", "text")) });
export type Source = Static<typeof Source>;
/** What a person's tap may send. Only `params` differ from one time to the next, and only as they say. */
const Param = union([lit("text"), lit("number"), lit("bool"), arr(union([str({ max: 200 }), num(), bool()]), { min: 1, max: 50 }), obj({ min: num(), max: num() })]);
export const Command = obj({ title: str({ min: 1, max: 40 }), method: oneOf("GET", "POST", "PUT", "PATCH", "DELETE"), url: Url, params: opt(map(Param)), body: opt(oneOf("json", "form", "none")), secret: opt(Secret), headers: Headers, then: opt(Name), careful: opt(bool()) });
export type Command = Static<typeof Command>;
export const Net = obj({ sources: opt(map(Source)), commands: opt(map(Command)) });
export type Net = Static<typeof Net>;
/** What one address is asked for, as a person is to allow it. `print`: another as soon as anything of it is. */
export const Asked = obj({
	origin: str(), print: str(), near: bool(), allowed: bool(),
	reads: arr(obj({ name: str(), title: str(), url: str(), every: int(), always: bool() })),
	sends: arr(obj({ name: str(), title: str(), method: str(), url: str(), params: str(), careful: bool() })),
	/** By name; `had`: it was typed before. */
	secrets: arr(obj({ name: str(), had: bool() })),
});
export type Asked = Static<typeof Asked>;
/** `at`: when it was last read, 0: never; `fault`: why the last try gave nothing, "" where it did. `waits`: how many answers nobody made anything of yet. */
export const Reading = obj({ name: str(), at: int(), fault: str(), waits: int() });
export type Reading = Static<typeof Reading>;
export const Links = obj({ asks: arr(Asked), reads: arr(Reading) });
export type Links = Static<typeof Links>;
export const Call = obj({ name: Name, params: map(unknown()) });
export type Call = Static<typeof Call>;

export const About = obj({ version: int(), rev: int(), title: str(), icon: str(), source: str(), data: Data });
export type About = Static<typeof About>;
export const Definition = obj({ source: str({ min: 1, max: MOST.source }), title: str({ min: 1, max: 60 }), icon: str({ max: 60 }), data: Data, net: opt(Net) });
export type Definition = Static<typeof Definition>;
/** What went wrong with a version where somebody used it. */
export const Fault = obj({ version: int(), text: str({ max: 1000 }) });
export type Fault = Static<typeof Fault>;
const Base64 = str({ max: Math.ceil(MOST.picture / 3) * 4 });
/** How it looks on a phone: at which state of its data, and whether only a part of it was in sight. */
export const Screen = obj({ rev: int(), type: oneOf("image/png", "image/jpeg"), data: Base64, dark: bool(), part: bool() });
export type Screen = Static<typeof Screen>;

/** A picture as its mini app names it. It is the mini app's own, as its file may go with the session. `stamp`: another once it is replaced. */
export const PictureAbout = obj({ id: Name, stamp: int(), width: int(), height: int() });
export type PictureAbout = Static<typeof PictureAbout>;
export const Picture = obj({ id: Name, type: str({ max: 40 }), width: int(), height: int(), data: Base64 });
export type Picture = Static<typeof Picture>;

const First = miniapps.thing("miniapp", {
	version: 1,
	make: { atLeast: editor },
	state: {
		/** Version 0: not written yet. */
		about: About,
		/** In their order within each list. */
		rows: listOf(Row),
		values: listOf(Value),
		/** Without what they show, which is read one at a time. */
		pictures: listOf(PictureAbout),
	},
	methods: {
		/** The next version. What is there of the data stays. */
		writeVersion: method(Definition, obj({ version: int() })),
		/** All of them, or none. Again is not twice. */
		apply: method(obj({ ops: arr(Op, { min: 1, max: MOST.perCall }) }), obj({ rev: int() })),
		readAll: method(undefined, obj({ about: About, rows: arr(Row), values: arr(Value), pictures: arr(PictureAbout) })),
		versions: method(undefined, arr(obj({ version: int(), title: str(), at: EpochMs }))),
		/** Back to how it was written then, as a version of its own; the data stays. */
		restore: method(obj({ version: int() }), obj({ version: int() })),
		report: method(Fault, bool()),
		faults: method(undefined, arr(Fault)),
		putPicture: method(Picture),
		removePicture: method(obj({ id: Name })),
		readPicture: method(obj({ id: Name, stamp: int() }), obj({ type: str(), data: str() })),
		seen: method(Screen, bool()),
		screen: method(undefined, nullable(Screen)),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["about", "rows", "values", "pictures", "readAll", "readPicture", "versions", "faults", "screen"], atLeast: viewer },
		use: { label: messages.message("tickUse"), gives: ["read", "apply", "putPicture", "removePicture", "report", "seen"], atLeast: participant },
		write: { label: messages.message("tickWrite"), gives: ["use", "writeVersion", "restore"], atLeast: participant },
	},
	input: obj({}),
});
/** The second version came with the network. Whoever only knows the first goes on with that. */
export const LiveApp = First.evolve((e) => e
	/** What it asks of addresses, and how what it reads there came in. */
	.addState("links", Links)
	/** Somebody looks at it: `names`, or all, are read again at once where that is due. */
	.addMethod("watch", obj({ again: bool() }), nul())
	/** What a person tapped, sent as it is approved. `ops`, what it means for the data, are kept only once all of it arrived. */
	.addMethod("send", obj({ calls: arr(Call, { min: 1, max: 10 }), ops: arr(Op, { max: MOST.perCall }) }), obj({ rev: int() }))
	/** What came in and nobody made anything of yet, the oldest first, as text. */
	.addMethod("answers", obj({ name: Name }), arr(obj({ at: int(), text: str() })))
	/** What the answer of then means for the data, by the mini app's own script on a phone. Of two phones the first one counts. */
	.addMethod("took", obj({ name: Name, at: int(), ops: arr(Op, { max: MOST.perCall }) }), obj({ rev: int() }))
	/** A person allows one address all that `print` stands for. `secrets`: by name; what was typed before may be left out. */
	.addMethod("allow", obj({ origin: str(), print: str(), near: bool(), secrets: map(str({ max: 4000 })), careful: arr(Name, { max: 100 }) }), nul())
	.addMethod("disallow", obj({ origin: str() }), nul())
	.changeTick("read", { gives: ["about", "rows", "values", "pictures", "readAll", "readPicture", "versions", "faults", "screen", "links", "answers"] })
	.changeTick("use", { gives: ["read", "apply", "putPicture", "removePicture", "report", "seen", "watch", "send", "took"] })
	.changeTick("write", { gives: ["use", "writeVersion", "restore", "allow", "disallow"] }));
export const LiveAppView = miniapps.view("miniapp");
export type AppId = IdOf<typeof LiveApp>;
export const AppId = str<AppId>();

/** Which version runs, so the app knows what it can ask of it. For people alone. */
export const VERSION = "0.8.0";
export const AboutApps = miniapps.remote("about", { version: 1, params: {}, hostAddress: () => Server(), state: {}, methods: { version: method(obj({}), str()) } });

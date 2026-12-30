// A mini app: its definition, which an agent writes, and its data and pictures, which people and agents share. One that is only
// looked at is one without any actions.
import {
	type Address, arr, bool, editor, EpochMs, type IdOf, int, lit, listOf, map, method, nullable, num, obj, oneOf, opt, participant, Server, type Static, str, union, unknown, viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { miniapps } from "./plugin.ts";

export type { Address };
export const MOST = { source: 256 * 1024, rows: 5000, bytes: 1024 * 1024, perCall: 500, components: 3000, versions: 50, text: 4000, pictures: 40, picture: 400 * 1024 };

/** Names an action, with what it is given; a control adds what the person chose. */
const Tap = arr(unknown(), { min: 1, max: 6 });
const Words = str({ max: 4000 }), Short = str({ max: 200 }), Tone = oneOf("plain", "good", "warn", "bad", "quiet"), Name = str({ min: 1, max: 60 });
const Symbol = str({ min: 1, max: 60 }), Children = opt(arr(unknown(), { max: 2000 })), Key = opt(union([str({ max: 200 }), num()])), Id = union([str({ min: 1, max: 200 }), num()]);
const part = <F extends object>(name: string, fields: F) => obj({ component: lit(name), key: Key, ...fields } as never) as any;
/** Moves on by itself for as long as it is said; what comes, goes and changes moves anyway. */
const Motion = opt(oneOf("pulse", "bounce", "spin", "breathe"));
/** Either `tap`, an action that gets the new value last, or `set`, the name of something `local` that becomes it. */
const BOUND = { tap: opt(Tap), set: opt(Name) };

/** All a mini app is built of. The app draws each with the system's own; how it looks by day and night is the app's alone. */
export const COMPONENTS: Readonly<Record<string, any>> = {
	App: part("App", { children: Children }),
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
	Text: part("Text", { text: Words, style: opt(oneOf("body", "title", "note", "display", "code")), tone: opt(Tone), align: opt(oneOf("leading", "center", "trailing")) }),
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
export const Row = obj({ list: Name, id: RowId, at: int(), fields: Fields });
export type Row = Static<typeof Row>;
export const Value = obj({ name: Name, value: unknown() });
export type Value = Static<typeof Value>;

export const About = obj({ version: int(), rev: int(), title: str(), icon: str(), source: str(), data: Data });
export type About = Static<typeof About>;
export const Definition = obj({ source: str({ min: 1, max: MOST.source }), title: str({ min: 1, max: 60 }), icon: str({ max: 60 }), data: Data });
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

export const LiveApp = miniapps.thing("miniapp", {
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
export const LiveAppView = miniapps.view("miniapp");
export type AppId = IdOf<typeof LiveApp>;
export const AppId = str<AppId>();

/** Which version runs, so the app knows what it can ask of it. For people alone. */
export const VERSION = "0.6.0";
export const AboutApps = miniapps.remote("about", { version: 1, params: {}, hostAddress: () => Server(), state: {}, methods: { version: method(obj({}), str()) } });

// A mini app: SwiftUI an agent writes, which the iPhone app runs, with its data and pictures, which people and agents share.
import {
	type Address, arr, bool, editor, EpochMs, type IdOf, int, listOf, lit, map, method, nul, nullable, num, obj, oneOf, opt, participant, Server, type Static, str, union, unknown, viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { miniapps } from "./plugin.ts";

export type { Address };
export const MOST = { source: 256 * 1024, rows: 5000, bytes: 1024 * 1024, perCall: 500, versions: 50, text: 20_000, pictures: 40, picture: 400 * 1024 };
const Name = str({ min: 1, max: 60 });

// MARK: Its data

/** Where something is: a name, a field, a key; or the row with that `id`. */
export const Step = union([str({ min: 1, max: 200 }), obj({ id: unknown() })]);
export type Step = Static<typeof Step>;
const At = arr(Step, { min: 1, max: 12 });
/** One thing that is another now, as small as it can be said, so that what two people do at once is both there. The interpreter's own `Edit`. */
export const Edit = union([
	obj({ op: lit("set"), at: At, value: unknown() }),
	/** A number by so much more. */
	obj({ op: lit("add"), at: At, value: num() }),
	/** An entry of a dictionary. */
	obj({ op: lit("drop"), at: At }),
	/** `after`: the id of the row above it; null: before all others; left out: at the end. */
	obj({ op: lit("insert"), at: At, value: unknown(), after: opt(unknown()) }),
	obj({ op: lit("remove"), at: At, id: unknown() }),
	obj({ op: lit("move"), at: At, id: unknown(), after: opt(unknown()) }),
	/** What only a phone knows to begin with: nothing, once there is something. */
	obj({ op: lit("begin"), at: At, value: unknown() }),
]);
export type Edit = Static<typeof Edit>;

/** One value it keeps or reads: `shape` as the interpreter says it (`Shape` in `data.ts`), `about` the same for who has to write it. */
const Held = obj({ name: str(), shape: unknown(), about: unknown(), start: opt(unknown()), line: int() });
export type Held = Static<typeof Held>;
/** What the code says of its data. The phone reads that from the code itself. */
export const Survey = obj({ shared: arr(Held), sources: arr(Held), types: map(unknown()) });
export type Survey = Static<typeof Survey>;

// MARK: The network. The phone asks for all of it itself, and keeps the secrets; nothing of either comes by here.

const Signed = { name: str({ min: 1, max: 40 }), header: opt(str({ min: 1, max: 60 })), prefix: opt(str({ max: 20 })), query: opt(str({ min: 1, max: 60 })) };
/**
 * How a request is signed: with a secret the person types in the app, by its name. A bearer token, or in this header or
 * query; where a text that is sent has `{secret}`, there alone. For MQTT it is the password of `user`.
 */
const Secret = union([str({ min: 1, max: 40 }), obj({ ...Signed, user: opt(str({ min: 1, max: 100 })) })]);
const Url = str({ min: 8, max: 2000 }), Headers = opt(map(str({ max: 300 }))), Seconds = int({ min: 2, max: 86400 }), Text = str({ min: 1, max: 4000 }), Texts = union([Text, arr(Text, { min: 1, max: 5 })]);
/**
 * Read as somebody opens the mini app, after each command, and every so many seconds while they look at it. What comes by
 * ws:// and mqtt:// is heard as it comes. `send`: said once a WebSocket is open, and what a UDP device is asked with.
 */
export const Source = obj({ url: Url, title: opt(str({ max: 40 })), every: opt(Seconds), secret: opt(Secret), headers: Headers, send: opt(Texts) });
export type Source = Static<typeof Source>;
/** What a person's tap may send. Only `params` differ from one time to the next, and only as they say. */
const Param = union([lit("text"), lit("number"), lit("bool"), arr(union([str({ max: 200 }), num(), bool()]), { min: 1, max: 50 }), obj({ min: num(), max: num() })]);
const Told = { title: str({ min: 1, max: 40 }), url: Url, params: opt(map(Param)), body: opt(oneOf("json", "form", "none")), headers: Headers, careful: opt(bool()) };
/** SEND: one message by ws://, mqtt:// or udp://, `text` with its params in it. `send`: said before it, to sign in. */
export const Command = obj({ ...Told, method: oneOf("GET", "POST", "PUT", "PATCH", "DELETE", "SEND"), secret: opt(Secret), text: opt(Text), send: opt(Texts) });
export type Command = Static<typeof Command>;
export const Net = obj({ sources: opt(map(Source)), commands: opt(map(Command)) });
export type Net = Static<typeof Net>;
/** What one address is asked for, as a person is to allow it. `print`: another as soon as anything of it is. `near`: in a network at home. */
export const Asked = obj({
	origin: str(), print: str(), near: bool(), allowed: bool(),
	/** `send`: what is said there as it is read. */
	reads: arr(obj({ name: str(), title: str(), url: str(), every: int(), send: opt(arr(str())) })),
	/** `text`: the message, of a SEND that has one. */
	sends: arr(obj({ name: str(), title: str(), method: str(), url: str(), params: str(), careful: bool(), text: opt(str()), send: opt(arr(str())) })),
	/** Their names. */
	secrets: arr(str()),
});
export type Asked = Static<typeof Asked>;
/** `at`: when it was last read, 0: never; `fault`: why the last try gave nothing, "" where it did. `value`: what a phone read last, for an agent to see. */
export const Reading = obj({ name: str(), at: int(), fault: str(), value: opt(unknown()) });
export type Reading = Static<typeof Reading>;
export const Links = obj({ net: Net, asks: arr(Asked) });
export type Links = Static<typeof Links>;

/** As it was up to 1.1, where all was HTTP. Never changed: an app of then answers to just this. */
const OldSecret = union([str({ min: 1, max: 40 }), obj(Signed)]);
const OldNet = obj({
	sources: opt(map(obj({ url: Url, title: opt(str({ max: 40 })), every: opt(Seconds), secret: opt(OldSecret), headers: Headers }))),
	commands: opt(map(obj({ ...Told, method: oneOf("GET", "POST", "PUT", "PATCH", "DELETE"), secret: opt(OldSecret) }))),
});
const OldAsked = obj({
	origin: str(), print: str(), near: bool(), allowed: bool(),
	reads: arr(obj({ name: str(), title: str(), url: str(), every: int() })),
	sends: arr(obj({ name: str(), title: str(), method: str(), url: str(), params: str(), careful: bool() })),
	secrets: arr(str()),
});

// MARK: The mini app

/**
 * All of it that changes, at one moment. Version 0: not written yet. `rev`: another with every change of whatever shows.
 * `took`: the ids of the last changes that are in `values`, for who sent them and still shows them on top.
 */
export const Now = obj({ version: int(), rev: int(), title: str(), icon: str(), source: str(), values: map(unknown()), took: arr(str()) });
export type Now = Static<typeof Now>;
const Written = { source: str({ min: 1, max: MOST.source }), title: str({ min: 1, max: 60 }), icon: str({ max: 60 }), survey: Survey };
export const Definition = obj({ ...Written, net: opt(Net) });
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

const Whole = { now: Now, survey: Survey, reads: arr(Reading), pictures: arr(PictureAbout) };
/** Versions 1 and 2 were JavaScript, and nothing of them goes on. This one is for the app and the plugin of 1.0 and 1.1. */
export const LiveApp3 = miniapps.thing("miniapp", {
	version: 3,
	make: { atLeast: editor },
	state: {
		now: Now,
		/** Without what they show, which is read one at a time. */
		pictures: listOf(PictureAbout),
		/** What it asks of addresses, and what of it is allowed. */
		links: obj({ net: OldNet, asks: arr(OldAsked) }),
	},
	methods: {
		/** The next version. What is there of the data stays. */
		writeVersion: method(obj({ ...Written, net: opt(OldNet) }), obj({ version: int() })),
		/**
		 * All of them, or none. `id`: the same again is not twice. `sure`: a row that is gone is a mistake, where for a person
		 * somebody else was just quicker. `ids`: of the rows that came, in their order.
		 */
		apply: method(obj({ edits: arr(Edit, { min: 1, max: MOST.perCall }), id: opt(str({ max: 80 })), sure: opt(bool()) }), obj({ rev: int(), ids: arr(unknown()) })),
		readAll: method(undefined, obj({ ...Whole, net: OldNet })),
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
		/** What a phone read, or why it didn't. */
		told: method(obj({ name: Name, fault: str({ max: 300 }), value: opt(unknown()) }), bool()),
		/** A person allows one address all that `print` stands for. */
		allow: method(obj({ origin: str(), print: str(), careful: arr(Name, { max: 100 }) }), nul()),
		disallow: method(obj({ origin: str() }), nul()),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["now", "pictures", "links", "readAll", "readPicture", "versions", "faults", "screen"], atLeast: viewer },
		use: { label: messages.message("tickUse"), gives: ["read", "apply", "putPicture", "removePicture", "report", "seen", "told"], atLeast: participant },
		write: { label: messages.message("tickWrite"), gives: ["use", "writeVersion", "restore", "allow", "disallow"], atLeast: participant },
	},
	input: obj({}),
});
/** Its network is more than HTTP. */
export const LiveApp = LiveApp3.evolve((e) => e.state("links", Links).args("writeVersion", Definition).result("readAll", obj({ ...Whole, net: Net })));
export const LiveAppView = miniapps.view("miniapp");
export type AppId = IdOf<typeof LiveApp>;
export const AppId = str<AppId>();

/** Which version runs, so the app knows what it can ask of it. For people alone. */
export const VERSION = "1.2.0";
export const AboutApps = miniapps.remote("about", { version: 1, params: {}, hostAddress: () => Server(), state: {}, methods: { version: method(obj({}), str()) } });

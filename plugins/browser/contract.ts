// What the app and a session's agents can ask of the shared browser, and what they are told.
// The app has the very same file in `bridge/browser/`, or Pi Roam would not let them talk: copy it there.
import { arr, bool, EpochMs, type IdOf, int, method, nul, num, obj, oneOf, opt, Server, type Static, str, union, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { browser } from "./plugin.ts";

export const VERSION = "0.2.0";
export const SWITCHES = ["tabs", "open", "read", "act", "look", "handoff", "close"] as const;

/** Whether agents may use a person's browser at all: one in Pi for every session, which a project or a session may override. */
export const WebKind = browser.thing("web", toolSwitches(SWITCHES, "Browser"));

/** Which version of the plugin answers: how the app finds out that it can offer this. For whoever is signed in. */
export const About = browser.remote("about", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: {},
	methods: { version: method(obj({}), str()) },
});

/** The plugin's one thing of its own, there by itself: what Pi Roam's vault keeps the key under. */
export const Account = browser.thing("account", { version: 1, seed: { name: "Kernel", input: {} }, input: obj({}), ticks: {} });
export type AccountId = IdOf<typeof Account>;

/** The account's key at Kernel, for owners alone. It goes in and never comes out again. */
export const Key = browser.remote("key", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	/** `from`: a person's, or the server's environment, which counts only without one; `logins`: how many people's sign-ins are kept with it. */
	state: { status: obj({ from: oneOf("none", "person", "environment"), logins: int({ min: 0 }) }) },
	methods: {
		/** Asks Kernel whether it takes the key. */
		check: method(undefined, oneOf("none", "works", "refused", "unreachable")),
		/** Keeps `key` once Kernel took it. Refused: `key-refused`, `unreachable`, and unless `anyway` `other-account`, where the sign-ins that are kept would be left behind. */
		keep: method(obj({ key: str({ min: 1, max: 500 }), anyway: opt(bool()) })),
		/** Closes all browsers first. Refused unless `anyway`: `logins-left`; with it those are deleted at Kernel. */
		remove: method(obj({ anyway: opt(bool()) })),
		/** What the browsers of this month cost everybody, in dollars and as far as Kernel can say: no invoice. */
		spent: method(undefined, obj({ month: str(), dollars: num() })),
	},
});

/**
 * Who has a tab. `agent`: the agents of its session, and nobody else touches it. `waiting`: they asked the person to do
 * something there. `person`: it is theirs now, and no agent sees anything of it.
 */
export const Who = oneOf("agent", "waiting", "person");
export type Who = Static<typeof Who>;
/**
 * One step as it is about to be done, for the app to show a hand at it. Where it is stands in the points of the picture (see
 * `width` in `now`), as far as the page as it was read tells; `width` 0: at no place. `text`: what is typed, chosen or
 * pressed. A password or a code is never there, since no agent fills those in. `view`: steps with the same number find the
 * page scrolled to the same place.
 */
export const Move = obj({ do: oneOf("fill", "click", "select", "check", "press", "scroll", "wait"), x: int(), y: int(), width: int(), height: int(), words: str(), text: str(), view: opt(int()) });
export type Move = Static<typeof Move>;
/**
 * How far an agent has come with its last `moves`, for as long as the tab is there. `id` only ever rises, and so does `done`
 * for the same `id`: whoever misses some of it knows from the next. `step`: the one it is at, by its place in `moves`; `box`:
 * where that really is, looked at just before. Told while they are done only to a person who has the picture open; else
 * there is just how it ended. `cancelled`: the person took the tab.
 */
export const Work = obj({ id: int(), step: int(), done: int(), state: oneOf("running", "done", "failed", "cancelled"), at: EpochMs, box: opt(obj({ x: int(), y: int(), width: int(), height: int() })) });
export type Work = Static<typeof Work>;
export const Tab = obj({
	tab: int(),
	/** "": the person's own, of which no agent knows. */
	session: str(),
	url: str(),
	title: str(),
	who: Who,
	/** What the agent asks the person to do there, and whether that is to sign in. */
	why: str(),
	login: bool(),
	/** What the agent does there right now, "" for nothing; `words`: where to, or what it presses. */
	doing: oneOf("", "open", "read", "act", "look"),
	words: str(),
	/** The steps of what it does right now, all at once and in order, from just before they begin until they are done. */
	moves: arr(Move),
	work: opt(Work),
	/** Rises whenever somebody else has the tab, or it is another one at Kernel: what was given out for an earlier one is void. */
	turn: opt(int()),
	/** A box of the page that waits for a yes or no, which only the person gives. */
	dialog: str(),
});
export type Tab = Static<typeof Tab>;

/**
 * What an agent wants and the person has not said yet. `site`: to go to a site. `press`: to press what `words` say;
 * `grave`: that can't be taken back or is said in their name. `logins`: the browser is about to go, with a sign-in that
 * nobody kept.
 *
 * An agent waits for the answer until `until`. After that the question is `kept`, a week at most: nobody waits, nothing is
 * done, and it can still be answered.
 */
export const Ask = obj({ ask: str(), kind: oneOf("site", "press", "logins"), session: str(), tab: int(), site: str(), words: arr(str()), why: str(), grave: bool(), until: EpochMs, kept: bool() });
export type Ask = Static<typeof Ask>;
/** `always` and `never` are kept, for a site; `free`: this session need not ask on this site again, until its tabs are closed, but for what is grave. */
export const Said = oneOf("no", "once", "always", "never", "free");
export type Said = Static<typeof Said>;
export const Rule = obj({ site: str(), rule: oneOf("always", "never") });
/** What an agent did, for the person to read. */
export const Past = obj({ at: EpochMs, session: str(), site: str(), what: oneOf("open", "press"), words: str() });

const One = obj({ tab: int() }), Size = { width: int({ min: 200, max: 3000 }), height: int({ min: 200, max: 3000 }) };
/**
 * A person's own browser, for them alone: whoever calls gets theirs. Refused with `no-key`, `key-refused`, `unreachable`,
 * `full` (the account has as many as it may), `gone` (the browser or the tab is there no more), `blocked` (nobody goes to
 * this address), `not-now` (someone else has the tab, or it is not that kind of tab), `shared` (others write in that session,
 * too), `not-kept` (the sign-ins could not be kept), `proxy-failed` (nothing comes through that proxy), `plan` (Kernel wants a larger plan for this).
 */
export const Browser = browser.remote("browser", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		/**
		 * `ready`: there is a key. `saving`: the browser starts anew to keep its sign-ins; every page loads once more.
		 * `kept`: sign-ins are kept for the next one; `unsaved`: the person did something in it since that was not. `front`:
		 * the tab that the picture shows, 0 for none. `width` and `height`: how large the picture of the last browser is, in its own points.
		 * `proxy`: the person's own proxy it goes out through, as host:port, "" for none. `bare`: the browser's own arrow is
		 * known not to be in the picture, so that the app can draw one.
		 */
		now: obj({ width: int(), height: int(), proxy: str(), ready: bool(), phase: oneOf("none", "opening", "open", "saving"), kept: bool(), unsaved: bool(), front: int(), bare: opt(bool()), tabs: arr(Tab), asks: arr(Ask) }),
		sites: arr(Rule),
		/** The newest first, 50 at most. */
		past: arr(Past),
	},
	methods: {
		/** How large the picture is on the phone, in points, for the next browser. */
		size: method(obj(Size)),
		/**
		 * The same for the browser there is now: sites lay their pages out anew, as for a computer where it is wide. `now` has the
		 * new size. Refused with `not-now` while an agent does something in it.
		 */
		resize: method(obj(Size)),
		/**
		 * The person's own proxy, so that sites see its address: for the browser there is now, and all after it. Kernel keeps the
		 * password, not this server. Kernel has to reach it, so nothing at home behind a router will do. Refused if it doesn't
		 * work: `proxy-failed`; or if the Kernel account's plan has none: `plan`. `noProxy`: straight out again.
		 */
		proxy: method(obj({ protocol: oneOf("http", "https"), host: str({ min: 1, max: 300 }), port: int({ min: 1, max: 65_535 }), username: opt(str({ max: 300 })), password: opt(str({ max: 500 })) })),
		noProxy: method(),
		/** A tab of the person's own. Opens the browser where there is none. `net`: what Chrome says if the address didn't open. */
		open: method(obj({ url: str({ min: 1, max: 4000 }) }), obj({ tab: int(), net: str() })),
		/** In a tab the person has. */
		go: method(obj({ tab: int(), url: str({ min: 1, max: 4000 }) }), obj({ net: str() })),
		back: method(One),
		forward: method(One),
		reload: method(One),
		/** Puts a tab where the picture shows it. Whose it is stays as it was. */
		show: method(One),
		/** Asks the browser where its tabs are now: what the person does in the picture itself nobody tells. */
		refresh: method(),
		/**
		 * Where the picture is, good for some minutes. `tab` and `turn`: what the person thinks is in it; refused with `not-now`
		 * if something else is. With `control` whoever has the address drives the browser, all of it, until `until` and not a moment
		 * longer: Kernel cuts it off then, and can't before. So it is good for few minutes, is given only with a `tab` and its
		 * `turn`, for one the person has in front, and is never written down. The app lets go of it as soon as `turn` is another.
		 */
		view: method(obj({ control: bool(), tab: opt(int()), turn: opt(int()) }), obj({ url: str(), until: EpochMs })),
		/**
		 * The person has the tab from now on; what the agent was doing there has ended before that is so. Refused with
		 * `unreachable` where nobody can tell that it ended: then the agent still has it, and goes on. `turn`: the tab's from now on.
		 */
		take: method(One, obj({ turn: int() })),
		/**
		 * Back to the agent, with a word to it. `keep`: keep the sign-ins first. `heard`: an agent was waiting and goes on;
		 * otherwise the app tells the session in a message.
		 */
		giveBack: method(obj({ tab: int(), note: opt(str({ max: 2000 })), keep: opt(bool()) }), obj({ heard: bool() })),
		/** A tab of the person's own for the agents of a session, and any tab back from them. */
		share: method(obj({ tab: int(), session: WorkspaceId })),
		unshare: method(One),
		close: method(One),
		/** `heard` false: it was a yes and no agent waits for it any more; the app tells the session in a message, so that it goes on. */
		answer: method(obj({ ask: str({ max: 100 }), said: Said }), obj({ heard: bool() })),
		/** Closes the browser with all its tabs. */
		quit: method(obj({ keep: opt(bool()) })),
		/** Deletes the sign-ins that are kept, and closes the browser. */
		forgetLogins: method(),
		/** Null: it is asked again. */
		rule: method(obj({ site: str({ min: 1, max: 300 }), rule: union([oneOf("always", "never"), nul()]) })),
	},
});

/**
 * Why an agent does not get what it asked for. Of the person: `off` (no key, or Kernel can't be reached), `shared`, `denied`,
 * `silent` (no answer yet; the question is kept), `person` (has the tab), `taken` (just took it), `waiting` (has not given it back yet). Of the page:
 * `stale` and `gone` (not what was read), `dialog`, `secret`, `blocked`, `network`, `left` (another site now), `late`,
 * `failed`. `full`: no more tabs or browsers. `unknown`: it may have been done.
 */
export const Why = oneOf("", "off", "shared", "denied", "silent", "person", "taken", "waiting", "stale", "gone", "dialog", "secret", "blocked", "network", "left", "late", "failed", "full", "unknown");
export type Why = Static<typeof Why>;
/** `changes`: `text` is only what is new and what went since the answer before. `said`: what the page said in boxes meanwhile; `note`: what the person said as they gave it back; `done`: how many steps. */
export const Answer = obj({ why: Why, tab: int(), rev: int(), url: str(), title: str(), text: str(), changes: bool(), part: int(), parts: int(), said: arr(str()), note: str(), done: int() });
export type Answer = Static<typeof Answer>;

/** The number of a thing, or the words on it: then an agent need not have seen its number. */
const Ref = union([int({ min: 1, max: 100_000 }), str({ min: 1, max: 300 })]);
export const StepAsked = union([
	obj({ do: oneOf("fill"), ref: Ref, text: str({ max: 20_000 }) }),
	obj({ do: oneOf("click"), ref: Ref }),
	obj({ do: oneOf("select"), ref: Ref, option: str({ max: 500 }) }),
	obj({ do: oneOf("check"), ref: Ref, on: opt(bool()) }),
	obj({ do: oneOf("press"), key: oneOf("Enter", "Tab", "Escape", "Space", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"), ref: opt(Ref) }),
	obj({ do: oneOf("scroll"), ref: opt(Ref), by: opt(num({ min: -10, max: 10 })) }),
	obj({ do: oneOf("wait"), text: opt(str({ max: 500 })), seconds: opt(num({ min: 0, max: 15 })) }),
]);
export type StepAsked = Static<typeof StepAsked>;

/** For a session's own agents, in the browser of the one person who writes there. */
export const Tabs = browser.remote("tabs", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		tabs: method(undefined, obj({ why: Why, tabs: arr(obj({ tab: int(), title: str(), url: str(), who: Who })) })),
		open: method(obj({ url: str({ min: 1, max: 4000 }), why: str({ max: 300 }), tab: opt(int()) }), Answer),
		read: method(obj({ tab: int(), part: opt(int({ min: 1 })), find: opt(str({ min: 1, max: 200 })) }), Answer),
		act: method(obj({ tab: int(), rev: int(), steps: arr(StepAsked, { min: 1, max: 12 }) }), Answer),
		look: method(obj({ tab: int() }), obj({ why: Why, data: str() })),
		/** Waits until the person gives the tab back, ten minutes at most. */
		handoff: method(obj({ tab: int(), why: str({ min: 1, max: 500 }), login: bool() }), Answer),
		close: method(obj({ tab: int() }), obj({ why: Why })),
	},
});

import { bool, EpochMs, int, method, obj, oneOf, opt, participant, Server, type Static, str, unknown, WorkspaceId, type IdOf } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { companion, messages } from "./plugin.ts";

/** Which version of the plugin answers: what runs, not what was uploaded. */
export const About = companion.remote("about", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: {},
	methods: { version: method(obj({}), str()) },
});

/** How much a sandbox has of processors and memory, chosen as it is made and never changed: see `TEMPLATES`. */
export const Size = oneOf("standard", "large");
export type Size = Static<typeof Size>;

/**
 * What keeps a sandbox from being used until a person does something about it. `gone`: E2B no longer has it, and what was in
 * it is lost. `other-key`: the key there is now doesn't find it, as one of another account doesn't; it may be deleted too.
 * `key-refused`: E2B takes the key no more. `no-key`: there is none.
 */
export const Trouble = oneOf("none", "gone", "other-key", "key-refused", "no-key");

/**
 * A sandbox at E2B as a machine of the one session it was made with, by `Starts` alone: nobody makes another in a session,
 * and the one there is never exchanged. Asleep while nothing runs there, deleted with its session.
 */
export const Sandbox = companion.thing("sandbox", {
	implements: Machine,
	version: 1,
	state: {
		/** As far as E2B was asked. All but `gone` ends by itself once the key is right. */
		trouble: Trouble,
		/** "other": made from something `TEMPLATES` no longer has. */
		size: oneOf("standard", "large", "other"),
		/**
		 * What came of its last wake, and "none" before the first and after a restart. `waking` only while E2B wakes one that did
		 * sleep; one that runs already changes nothing here. Who needs it is not said: Pi Roam itself goes there before an agent
		 * does. `turn` is another number for each wake; `at` is the server's time.
		 */
		life: obj({ phase: oneOf("none", "waking", "ready", "failed"), turn: int({ min: 0 }), at: EpochMs }),
	},
	methods: {
		/** Asks E2B whether it is still there, and wakes nothing; `trouble` has the answer. For whoever sees it. */
		look: method(),
		/** Wakes it as an agent's next command would; `trouble` and `life` tell what came of it. */
		wakeNow: method(),
	},
	// Who may write in the session may wake what works for it.
	ticks: { wake: { label: messages.message("tickWake"), for: "people", gives: ["wakeNow"], atLeast: participant } },
	input: obj({ size: Size }),
});
export type SandboxId = IdOf<typeof Sandbox>;
export const SandboxId = str<SandboxId>();

/** What lets a session's agents into the one sandbox they work in: never the account's key. */
export const Way = obj({ sandbox: str(), url: str(), token: str() });
export type Way = Static<typeof Way>;
export const Ways = companion.remote("ways", {
	version: 1,
	params: { workspace: WorkspaceId, machine: SandboxId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Answers whom it admits, and does nothing. */
		check: method(),
		/** Wakes it where it sleeps, and gives it its time anew. */
		wake: method(undefined, Way),
	},
});

/** The plugin's one thing of its own, there by itself: what Pi Roam's vault keeps the key under. */
export const Account = companion.thing("account", { version: 1, seed: { name: "E2B", input: {} }, input: obj({}), ticks: {} });

/** The account's key at E2B, for owners alone. It goes in and never comes out again. */
export const Key = companion.remote("key", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	/** `from`: a person's, or the server's environment, which counts only without one; `sandboxes`: how many need it. */
	state: { status: obj({ from: oneOf("none", "person", "environment"), sandboxes: int({ min: 0 }) }) },
	methods: {
		/** Asks E2B whether it takes the key. */
		check: method(undefined, oneOf("none", "works", "refused", "unreachable")),
		/**
		 * Keeps `key` once E2B took it. Refused: `key-refused`, `unreachable`, and, unless `anyway`, `other-account`, where the
		 * sandboxes there are belong to another one and would be left behind.
		 */
		keep: method(obj({ key: str({ min: 1, max: 500 }), anyway: opt(bool()) })),
		/** Forgets a person's key. Refused with `sandboxes-left` unless `anyway`: nobody could delete those from here. */
		remove: method(obj({ anyway: opt(bool()) })),
	},
});

/** Sessions that work in a sandbox of their own from the start. */
export const Starts = companion.remote("starts", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	/** Whether there is a key. */
	state: { ready: bool() },
	methods: {
		/**
		 * Makes a session at `place` with a sandbox in it, and sends it `text` as the caller. It goes on without the caller, and
		 * through a restart; the same `requestId` again answers the same session. What fails leaves nothing behind.
		 */
		start: method(
			obj({ place: WorkspaceId, requestId: str({ min: 1, max: 100 }), name: str({ min: 1, max: 200 }), text: str({ min: 1, max: 1_000_000 }), model: opt(unknown()), size: Size }),
			obj({ session: WorkspaceId }),
		),
		/**
		 * What became of the caller's request, and nothing is done for it. "none": it is not under way and made nothing, as after
		 * a failure; or it is a day old.
		 */
		look: method(obj({ requestId: str({ min: 1, max: 100 }) }), obj({ step: oneOf("none", "making", "sending", "sent"), session: opt(WorkspaceId) })),
	},
});

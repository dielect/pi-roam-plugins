import { bool, editor, int, method, obj, oneOf, opt, Server, type Static, str, unknown, WorkspaceId, type IdOf } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { messages } from "./messages.ts";
import { companion } from "./plugin.ts";

/** Which version of the plugin answers: what runs, not what was uploaded. */
export const About = companion.remote("about", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: {},
	methods: { version: method(obj({}), str()) },
});

/** A sandbox at E2B as a machine: made at its first use, asleep while nothing runs there, deleted with its thing. */
export const Sandbox = companion.thing("sandbox", {
	implements: Machine,
	version: 1,
	make: { atLeast: editor, for: "people" },
	/** E2B no longer has it: it slept for too long, or was deleted there. What was in it is lost. */
	state: { gone: bool() },
	/** Goes on in a new, empty one, which a person has to ask for. Refused while the one there is not gone. */
	methods: { renew: method() },
	ticks: { replace: { label: messages.message("tickReplace"), atLeast: editor, for: "people", gives: ["gone", "renew"] } },
	/** `template`: what it is made from; E2B's own `base` without one. */
	input: obj({ template: opt(str({ min: 1, max: 200 })) }),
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
			obj({ place: WorkspaceId, requestId: str({ min: 1, max: 100 }), name: str({ min: 1, max: 200 }), text: str({ min: 1, max: 1_000_000 }), model: opt(unknown()) }),
			obj({ session: WorkspaceId }),
		),
	},
});

import { editor, method, obj, opt, Server, type Static, str, WorkspaceId, type IdOf } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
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
	ticks: {},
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

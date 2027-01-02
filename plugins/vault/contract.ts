// The vaults (one for each session, one for each place above it) and the agent's request for a secret.
// No value is ever in a remote's state, a request or an answer: it goes one way, from the page or the app to the server,
// which encrypts it with Pi Roam's own vault, and from there to the session's worker alone.
import { arr, bool, described, editor, type IdOf, int, invalid, method, nul, obj, oneOf, opt, Server, SessionId, type Static, str, ThingId, union, viewer, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { vaultPlugin as plugin } from "./plugin.ts";

export const VERSION = "0.1.0";

/** Which version of the plugin answers. For whoever is signed in. */
export const About = plugin.remote("about", { version: 1, params: {}, hostAddress: () => Server(), state: {}, methods: { version: method(obj({}), str()) } });

/** Whether agents have the tools. Secrets go into commands and are hidden in what comes back either way. */
export const SWITCHES = ["request", "list"] as const;
export const ToolsKind = plugin.thing("tools", toolSwitches(SWITCHES, "Secrets"));

/** How long a session keeps a secret when nothing else is chosen. Using one doesn't make it last longer. */
export const TTL = 30 * 60_000;

const Name = str({ min: 1, max: 100 });
const Purpose = str({ max: 1000 });
const Expiry = union([described(int(), "Epoch ms."), nul()]);
const Duration = union([described(int({ min: 1 }), "Duration in ms."), nul()]);

/** All that is ever shown of a secret. */
export const Kept = obj({
	name: Name,
	purpose: str(),
	/** `null`: for good. */
	expiresAt: Expiry,
	/** What it was last given, which Renew gives again. */
	ttlMs: Duration,
	/** Pi Roam's vault can't open it at the moment. */
	locked: opt(bool()),
});
export type Kept = Static<typeof Kept>;

/** `ttlMs`: `null` for good, which only a place's vault takes; left out, the vault's usual (`TTL` in a session). */
export const SecretInput = obj({ name: Name, purpose: Purpose, value: str({ min: 1 }), ttlMs: opt(Duration) });
export type SecretInput = Static<typeof SecretInput>;

/** A place's vault, as a session below it sees it. */
export const InheritedVault = obj({ thing: ThingId, workspace: WorkspaceId, place: str(), isGlobal: bool(), name: str(), canEdit: bool(), secrets: arr(Kept) });
export type InheritedVault = Static<typeof InheritedVault>;

/** What the session's agent can use: of one name, the nearest. */
export const EffectiveSecret = obj({ name: Name, purpose: str(), expiresAt: Expiry, ttlMs: Duration, scope: oneOf("session", "global", "workspace"), place: str(), locked: opt(bool()) });
export type EffectiveSecret = Static<typeof EffectiveSecret>;

/** A place above the session where this person may keep a secret for good. `thing`: null until its vault is made, by the first. */
export const VaultTarget = obj({ workspace: WorkspaceId, place: str(), isGlobal: bool(), thing: union([ThingId, nul()]) });
export type VaultTarget = Static<typeof VaultTarget>;

/** A place's vault: one in Global from the start, in any project or workspace when a person makes it. Agents at and below it use it. */
export const VaultKind = plugin.thing("secrets", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	seed: { name: "Secrets", input: {} },
	state: {
		secrets: arr(Kept),
		/** Names that expired or were deleted, newest last. */
		gone: arr(str()),
	},
	methods: {
		save: method(obj({ secrets: arr(SecretInput, { min: 1, max: 20 }) })),
		renew: method(obj({ name: Name })),
		setExpiry: method(obj({ name: Name, ttlMs: Duration })),
		remove: method(obj({ name: Name })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["secrets", "gone"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["read", "save", "renew", "setExpiry", "remove"], atLeast: editor },
	},
	input: obj({}),
});
export type VaultId = IdOf<typeof VaultKind>;

/** A session's own secrets, and those it has from above. Its agent may only look. */
export const Vault = plugin.remote("session", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		secrets: arr(Kept),
		effective: arr(EffectiveSecret),
		/** Nearest first. For people. */
		inherited: arr(InheritedVault),
		/** Nearest first. For people. */
		targets: arr(VaultTarget),
		gone: arr(str()),
	},
	methods: {
		/** Into this session, or for good into the vault of a place above it. */
		save: method(obj({ secrets: arr(SecretInput, { min: 1, max: 20 }), target: opt(obj({ workspace: WorkspaceId, thing: opt(ThingId) })) })),
		renew: method(obj({ name: Name, thing: opt(ThingId) })),
		setExpiry: method(obj({ name: Name, ttlMs: Duration, thing: opt(ThingId) })),
		/** From the session into a place above it, for good. */
		promote: method(obj({ name: Name, workspace: WorkspaceId, thing: opt(ThingId) })),
		remove: method(obj({ name: Name, thing: opt(ThingId) })),
	},
	ticks: { edit: { gives: ["save", "renew", "setExpiry", "promote", "remove"] } },
});

/** The values, for the session's own worker alone, which puts them into its tool calls. */
export const Values = plugin.remote("values", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: { take: method(obj({}), obj({ secrets: arr(obj({ name: Name, value: str() })), gone: arr(str()) })) },
	ticks: {},
});

export const Wanted = obj({ name: Name, label: opt(str({ max: 200 })), purpose: str({ min: 1, max: 1000 }) });
export type Wanted = Static<typeof Wanted>;
const Asked = obj({ secrets: arr(Wanted, { min: 1, max: 10 }) });
/** The names that went into a vault, by `Vault.save`, before this was sent. Never a value: answers are kept, and read by the agent. */
const Saved = obj({ saved: arr(Name, { min: 1, max: 10 }) });

/** Its card stands under the call, which sleeps until it is settled. */
export const Ask = plugin.request("ask", {
	version: 1,
	input: Asked,
	answer: Saved,
	// Whoever may change the session's vault.
	answeredBy: { atLeast: editor },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("askTitle"),
	describe: ({ secrets }) => secrets.map(({ label, name }) => label ?? name).join(", "),
	waiting: "Waiting for a secret",
	validateAnswer: ({ secrets }, { saved }) => {
		if (!saved.every((name) => secrets.some((each) => each.name === name))) throw invalid("args", "Only names that were asked for.");
	},
});

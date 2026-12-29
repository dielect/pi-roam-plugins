import { arr, bool, int, num, method, obj, oneOf, opt, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { tunnel } from "./plugin.ts";

export { messages } from "./messages.ts";

export const VERSION = "0.2.0";
export const SWITCHES = ["status", "scan", "ping", "connect", "proxy"] as const;

/** Whether agents may use phones' networks at all: one in Pi for every session, which a project or a session may override. */
export const LanKind = tunnel.thing("lan", toolSwitches(SWITCHES, "Phone network"));

/** Which version of the plugin answers: how the app finds out that it can offer this. For whoever is signed in. */
export const About = tunnel.remote("about", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: {},
	methods: { version: method(obj({}), str()) },
});

/**
 * Why nothing leads to a device. `off`: no phone of this session's person is there. `shared`: others can write in this
 * session, too. `elsewhere`: the agent works on another machine than this server. The rest is what the phone says of the
 * device; `dropped`: the phone left meanwhile. Of a search: the person said no (`denied`) or nothing (`silent`), another
 * one goes on (`busy`), or the app is from before there were any (`old`).
 */
export const Why = oneOf("", "off", "shared", "elsewhere", "rule", "refused", "timeout", "unreachable", "dropped", "denied", "silent", "busy", "old");
export type Why = Static<typeof Why>;

const Port = int({ min: 1, max: 65535 });
export const Target = obj({ host: str({ min: 1, max: 100 }), port: Port, protocol: oneOf("tcp", "udp") });
export type Target = Static<typeof Target>;
/** A name that a device's own pages use, and the device. */
export const Named = obj({ name: str({ min: 1, max: 253 }), host: str({ min: 1, max: 100 }) });
export const Failed = obj({ host: str(), port: int(), why: Why });

/** A device that answered: its open ports of those that were tried, and what it calls itself. */
export const Found = obj({ host: str(), ports: arr(int()), names: arr(str()), services: arr(str()), router: bool() });
export type Found = Static<typeof Found>;

/** For a session's own agents. `machine`: where the agent works, as its worker knows it. */
export const Doors = tunnel.remote("doors", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		status: method(obj({ machine: str() }), obj({ why: Why, minutes: int(), network: str(), failed: arr(Failed) })),
		/** Waits for the person, who is asked on their phone. */
		scan: method(obj({ machine: str(), range: opt(str({ max: 40 })) }), obj({ why: Why, range: str(), devices: arr(Found) })),
		/** `times`: in ms, of the answers there were. */
		ping: method(obj({ machine: str(), host: str({ min: 1, max: 100 }), count: int({ min: 1, max: 10 }) }), obj({ why: Why, sent: int(), times: arr(num()) })),
		connect: method(obj({ machine: str(), host: str({ min: 1, max: 100 }), port: Port, protocol: oneOf("tcp", "udp") }), obj({ why: Why, port: int(), alias: str() })),
		proxy: method(obj({ machine: str(), names: opt(arr(Named, { max: 20 })) }), obj({ why: Why, port: int() })),
	},
});

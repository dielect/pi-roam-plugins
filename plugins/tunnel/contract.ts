import { arr, int, method, obj, oneOf, opt, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { tunnel } from "./plugin.ts";

export { messages } from "./messages.ts";

export const VERSION = "0.1.0";
export const SWITCHES = ["status", "connect", "proxy"] as const;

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
 * device; `dropped`: the phone left meanwhile.
 */
export const Why = oneOf("", "off", "shared", "elsewhere", "rule", "refused", "timeout", "unreachable", "dropped");
export type Why = Static<typeof Why>;

const Port = int({ min: 1, max: 65535 });
export const Target = obj({ host: str({ min: 1, max: 100 }), port: Port, protocol: oneOf("tcp", "udp") });
export type Target = Static<typeof Target>;
/** A name that a device's own pages use, and the device. */
export const Named = obj({ name: str({ min: 1, max: 253 }), host: str({ min: 1, max: 100 }) });
export const Failed = obj({ host: str(), port: int(), why: Why });

/** For a session's own agents. `machine`: where the agent works, as its worker knows it. */
export const Doors = tunnel.remote("doors", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		status: method(obj({ machine: str() }), obj({ why: Why, minutes: int(), network: str(), failed: arr(Failed) })),
		connect: method(obj({ machine: str(), host: str({ min: 1, max: 100 }), port: Port, protocol: oneOf("tcp", "udp") }), obj({ why: Why, port: int(), alias: str() })),
		proxy: method(obj({ machine: str(), names: opt(arr(Named, { max: 20 })) }), obj({ why: Why, port: int() })),
	},
});

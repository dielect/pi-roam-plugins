import { agentTool } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { LiveApp } from "./live.ts";
import { miniapps } from "./plugin.ts";

export { messages } from "./messages.ts";

/** One for all of the tools: an agent that may make a mini app, and not change it, would be of no use. */
export const SWITCHES = ["miniapps"] as const;

/** Whether agents make mini apps: one in Pi for every session, which a project or a session may override. */
export const MiniAppsKind = miniapps.thing("tools", toolSwitches(SWITCHES, "Mini apps"));

/** What each of the tools' names begins with. */
export const NAMESPACE = agentTool(LiveApp.name, "make").replace(/__make$/, "");

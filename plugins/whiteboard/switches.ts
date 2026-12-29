// Whether agents draw on whiteboards. A file of its own, apart from the contract, as only the switch's page and the app ask for it.
import { agentTool } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { Whiteboard } from "./contract.ts";
import { whiteboard } from "./plugin.ts";

/** One for all that changes a board: an agent that may draw, and not erase, would be of no use. Looking at one is never off. */
export const SWITCHES = ["boards"] as const;

/** One in Pi for every session, which a project or a session may override. */
export const BoardsKind = whiteboard.thing("tools", toolSwitches(SWITCHES, "Whiteboards"));

/** What each of the tools' names begins with. */
export const NAMESPACE = agentTool(Whiteboard.name, "make").replace(/__make$/, "");

import { agentTool } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { LiveCard } from "./live.ts";
import { cards } from "./plugin.ts";

export { messages } from "./messages.ts";

/** One for all of the tools: an agent that may make a card, and not change it, would be of no use. */
export const SWITCHES = ["cards"] as const;

/** Whether agents make cards: one in Pi for every session, which a project or a session may override. */
export const CardsKind = cards.thing("tools", toolSwitches(SWITCHES, "Cards"));

/** What each of the tools' names begins with. */
export const NAMESPACE = agentTool(LiveCard.name, "make").replace(/__make$/, "");

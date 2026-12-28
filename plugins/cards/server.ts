import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { CardsKind, SWITCHES } from "./contract.ts";
import { cards } from "./plugin.ts";

const Switches = cards.thingValue(CardsKind, "switches", switchesValue(SWITCHES));

export default defineFacet((host) => serveToolSwitches(host, CardsKind, SWITCHES, Switches));

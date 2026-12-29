import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { CardsKind, SWITCHES } from "./contract.ts";
import { cardTools } from "./tools.ts";

export default defineFacet((host, self) => {
	switchesTools(self, CardsKind, { description: "Whether agents here make cards.", names: SWITCHES, seed: "Cards" });
	cardTools(host);
});

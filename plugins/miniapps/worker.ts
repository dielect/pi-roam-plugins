import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { MiniAppsKind, SWITCHES } from "./contract.ts";
import { appTools } from "./tools.ts";

export default defineFacet((host, self) => {
	switchesTools(self, MiniAppsKind, { description: "Whether agents here make mini apps.", names: SWITCHES, seed: "Mini apps" });
	appTools(host);
});

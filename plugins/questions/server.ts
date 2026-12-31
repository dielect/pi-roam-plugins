import { defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { About, AskSeveral, AskWords, FormsKind, SWITCHES, VERSION } from "./contract.ts";
import { questions } from "./plugin.ts";

const Switches = questions.thingValue(FormsKind, "switches", switchesValue(SWITCHES));

export default defineFacet((host, self) => {
	host.serve(About, (_params, principal) => {
		if (principal.kind !== "person") throw forbidden("questions: for people only");
		return { version: async () => VERSION };
	});
	serveRequestTypes(self, [AskSeveral, AskWords]);
	serveToolSwitches(host, FormsKind, SWITCHES, Switches);
});

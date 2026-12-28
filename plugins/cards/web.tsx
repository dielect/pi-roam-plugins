import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, MonitoringIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { CardsKind, messages, SWITCHES } from "./contract.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, CardsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: MonitoringIcon,
		switches: SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: { show: { label: messages.message("toolShow") } },
	});
});

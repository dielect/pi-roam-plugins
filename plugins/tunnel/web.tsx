import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, LanIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { LanKind, messages, SWITCHES } from "./contract.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, LanKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: LanIcon,
		switches: SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: { status: { label: messages.message("toolStatus") }, connect: { label: messages.message("toolConnect") }, proxy: { label: messages.message("toolProxy") } },
	});
});

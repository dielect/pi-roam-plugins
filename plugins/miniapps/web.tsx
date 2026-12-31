import { Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, MonitoringIcon, type ThingViewProps, thingPage, useMessages } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { MiniAppsKind, messages, SWITCHES } from "./contract.ts";
import { LiveApp, LiveAppView } from "./live.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, LiveApp, { title: messages.message("appTitle"), icon: MonitoringIcon, views: [{ id: LiveAppView, title: messages.message("appTitle"), area: "main", component: Kept, read: ["now"] }] });
	thingMention(self, LiveApp, { title: messages.message("appTitle"), icon: MonitoringIcon });
	switchesPage(self, MiniAppsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: MonitoringIcon,
		switches: SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: { miniapps: { label: messages.message("toolApps") } },
	});
});

/** The page can't show it, and says what is kept in it. */
function Kept({ held }: ThingViewProps<typeof LiveApp, ["now"]>) {
	const { t } = useMessages(messages);
	return (
		<Stack gap="small" data-live-app>
			<Text>{t("appOnPhone")}</Text>
			{Object.entries(held.data.now.values).map(([name, value]) => <Text key={name}>{`${name}: ${JSON.stringify(value).slice(0, 2000)}`}</Text>)}
		</Stack>
	);
}

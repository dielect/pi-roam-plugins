import { Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, MonitoringIcon, type ThingViewProps, thingPage, useMessages } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { MiniAppsKind, messages, SWITCHES } from "./contract.ts";
import { LiveApp, LiveAppView } from "./live.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, LiveApp, { title: messages.message("appTitle"), icon: MonitoringIcon, views: [{ id: LiveAppView, title: messages.message("appTitle"), area: "main", component: Kept, read: ["about", "rows", "values"] }] });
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

/** The page can't show its controls, and says what is kept in it. */
function Kept({ held }: ThingViewProps<typeof LiveApp, ["about", "rows", "values"]>) {
	const { t } = useMessages(messages);
	const words = (fields: Readonly<Record<string, unknown>>) => Object.values(fields).filter((value) => value !== null && typeof value !== "boolean").join(" · ");
	return (
		<Stack gap="small" data-live-app>
			<Text>{t("appOnPhone")}</Text>
			{held.data.values.rows.map(({ name, value }) => <Text key={name}>{`${name}: ${String(value)}`}</Text>)}
			{[...held.data.rows.rows].sort((a, b) => a.at - b.at).map(({ list, id, fields }) => <Text key={`${list} ${id}`}>{words(fields)}</Text>)}
		</Stack>
	);
}

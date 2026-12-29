import { Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, MonitoringIcon, type ThingViewProps, thingPage, useMessages } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { CardsKind, messages, SWITCHES } from "./contract.ts";
import { LiveCard, LiveCardView } from "./live.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, LiveCard, { title: messages.message("cardTitle"), icon: MonitoringIcon, views: [{ id: LiveCardView, title: messages.message("cardTitle"), area: "main", component: Kept, read: ["about", "rows", "values"] }] });
	thingMention(self, LiveCard, { title: messages.message("cardTitle"), icon: MonitoringIcon });
	switchesPage(self, CardsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: MonitoringIcon,
		switches: SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: { cards: { label: messages.message("toolCards") } },
	});
});

/** The page can't show its controls, and says what is kept in it. */
function Kept({ held }: ThingViewProps<typeof LiveCard, ["about", "rows", "values"]>) {
	const { t } = useMessages(messages);
	const words = (fields: Readonly<Record<string, unknown>>) => Object.values(fields).filter((value) => value !== null && typeof value !== "boolean").join(" · ");
	return (
		<Stack gap="small" data-live-card>
			<Text>{t("cardOnPhone")}</Text>
			{held.data.values.rows.map(({ name, value }) => <Text key={name}>{`${name}: ${String(value)}`}</Text>)}
			{[...held.data.rows.rows].sort((a, b) => a.at - b.at).map(({ list, id, fields }) => <Text key={`${list} ${id}`}>{words(fields)}</Text>)}
		</Stack>
	);
}

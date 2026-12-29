import { Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, EditIcon, type ThingViewProps, thingPage, useMessages } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { Whiteboard, WhiteboardView } from "./contract.ts";
import { messages } from "./messages.ts";
import { BoardsKind, SWITCHES } from "./switches.ts";

export default defineFacet((_host, self) => {
	thingPage(self, Whiteboard, { title: messages.message("kindTitle"), icon: EditIcon, views: [{ id: WhiteboardView, title: messages.message("view"), area: "main", component: Words, read: ["elements"] }] });
	thingMention(self, Whiteboard, { title: messages.message("kindTitle"), icon: EditIcon });
	switchesPage(self, BoardsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: EditIcon,
		switches: SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: { boards: { label: messages.message("toolBoards") } },
	});
	self.contribute(Translations, messages.translations);
});

/** The page can't draw it, and says what is written there, from the top down. */
function Words({ held }: ThingViewProps<typeof Whiteboard, ["elements"]>) {
	const { t } = useMessages(messages);
	const texts = [...held.data.elements.rows].sort((a, b) => a.y - b.y || a.x - b.x).flatMap(({ id, body }) => ("text" in body && body.text !== undefined ? [{ id, text: body.text }] : body.kind === "link" ? [{ id, text: body.url }] : []));
	return (
		<Stack gap="small" data-whiteboard-words>
			<Text>{t(held.data.elements.rows.length === 0 ? "empty" : "onPhone")}</Text>
			{texts.map(({ id, text }) => <Text key={id}>{text}</Text>)}
		</Stack>
	);
}

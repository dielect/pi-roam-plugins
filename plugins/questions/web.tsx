// The same two on Pi Roam's page, and in an app that is older than this: plain, but whole.
import { Button, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { defineFacet, type Static, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, type RequestFormProps, requestForm, TerminalIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { AskSeveral, AskWords, FormsKind, picked, SWITCHES } from "./contract.ts";
import { messages } from "./messages.ts";

type Several = RequestFormProps<Static<typeof AskSeveral.input>, Static<typeof AskSeveral.answer>>;
type Words = RequestFormProps<Static<typeof AskWords.input>, Static<typeof AskWords.answer>>;

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	requestForm(self, AskSeveral, SeveralForm);
	requestForm(self, AskWords, WordsForm, { keepDraft: true });
	switchesPage(self, FormsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: TerminalIcon,
		switches: SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: { several: { label: messages.message("toolSeveral") }, write: { label: messages.message("toolWrite") } },
	});
});

function SeveralForm(form: Several) {
	const { t } = useMessages(messages);
	const { input, draft, mine, status } = form;
	if (status !== "open") return mine ? <Text>{picked(input, mine.selectedIds).map(({ label }) => label).join(" · ")}</Text> : null;
	const ids = draft?.selectedIds ?? [], { minSelections: least, maxSelections: most } = input;
	return (
		<Stack gap="small">
			{least === 1 && most === input.options.length ? null : <Text>{t("pick", least, most)}</Text>}
			{input.options.map(({ id, label }) => {
				const on = ids.includes(id);
				return (
					<Button key={id} aria-pressed={on} disabled={!form.canAnswer || form.pending || (!on && ids.length >= most)} onClick={() => form.setDraft({ selectedIds: on ? ids.filter((one) => one !== id) : [...ids, id] })}>
						{`${on ? "✓" : "+"} ${label}`}
					</Button>
				);
			})}
			<Replies form={form} ready={ids.length >= least && ids.length <= most} answer={() => form.answer({ selectedIds: [...ids] })} />
		</Stack>
	);
}

function WordsForm(form: Words) {
	const { t } = useMessages(messages);
	const { input, draft, mine, status } = form;
	if (status !== "open") return mine ? <Text style={{ whiteSpace: "pre-wrap" }}>{mine.text}</Text> : null;
	const text = draft?.text ?? "";
	return (
		<Stack gap="small">
			<TextArea aria-label={input.question} rows={3} value={text} disabled={!form.canAnswer || form.pending} onChange={(event) => form.setDraft({ text: event.currentTarget.value })} />
			{text === "" ? (input.suggestions ?? []).map((one) => <Button key={one} onClick={() => form.setDraft({ text: one })}>{one}</Button>) : null}
			<Replies form={form} ready={text.trim() !== "" && [...text].length <= 4000} answer={() => form.answer({ text })} />
		</Stack>
	);
}

function Replies({ form, ready, answer }: { readonly form: Pick<Several, "canAnswer" | "pending" | "failed" | "decline">; readonly ready: boolean; readonly answer: () => Promise<void> }) {
	const { t } = useMessages(messages);
	const off = !form.canAnswer || form.pending;
	return (
		<Stack gap="small">
			{form.failed ? <Text>{t("failed")}</Text> : null}
			<Button disabled={off} onClick={() => void form.decline()}>{t("decline")}</Button>
			<Button disabled={off || !ready} onClick={() => void answer()}>{t("answer")}</Button>
		</Stack>
	);
}

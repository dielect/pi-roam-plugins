// Answer cards in a real Pi Roam: a model draws one, is told what is wrong with a bad one, and has no such tool once it is off.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, ThingsList, until, uuidv7, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { wrong } from "../plugins/cards/card.ts";
import { CardsKind, SHOW } from "../plugins/cards/contract.ts";

const stats = { id: "stats", component: "Stats", items: [{ label: "P95", value: "1.24 s", change: "+38%", tone: "bad" }] };
const chart = { id: "chart", component: "Chart", label: "P95 (ms)", limit: 1000, points: [{ x: "Mon", y: 880 }, { x: "Tue", y: 1240 }] };
const table = { id: "table", component: "Table", columns: ["Route", "P95"], rows: [["/pay", "1.24 s"]] };
const card = (...parts: { id: string }[]) => ({ components: [{ id: "root", component: "Card", title: "Checkout", children: parts.map(({ id }) => id) }, ...parts] });

test("a bad card is refused in words that say what to change", () => {
	assert.equal(wrong(card(stats, chart, table)), undefined);
	assert.match(wrong({})!, /components/);
	assert.match(wrong({ components: [] })!, /root/);
	assert.match(wrong({ components: [stats] })!, /first component/);
	assert.match(wrong(card(stats, stats))!, /taken/);
	assert.match(wrong({ components: [{ ...card(stats).components[0], children: ["stats", "gone"] }, stats] })!, /"gone"/);
	assert.match(wrong({ components: [{ ...card(stats).components[0], children: ["stats"] }, stats, chart] })!, /"chart" is in no children/);
	assert.match(wrong(card({ ...table, rows: [["/pay"], ["/pay", "2"]] } as any))!, /Table/);
	assert.match(wrong(card({ ...table, columns: ["a", "b", "c"] } as any))!, /2 cells for 3 columns/);
	assert.match(wrong(card({ ...chart, points: [{ x: "Mon", y: "880" }] } as any))!, /components\[1\] \(Chart\).*points/);
	assert.match(wrong(card({ id: "map", component: "Map" } as any))!, /must be one of/);
});

test("a model draws a card until it is switched off", { timeout: 60_000 }, async () => {
	const server: any = await testServer({ plugins: [fileURLToPath(new URL("../plugins/cards/", import.meta.url)), TEST_MODEL_PROVIDER] }, context);
	try {
		const me = await owner(server, context), pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const good = card(stats, chart, table);
		const script = [callAnswer(SHOW, card({ ...chart, points: [] } as any) as any), callAnswer(SHOW, good as any), "one", callAnswer(SHOW, good as any), "two"];
		const provider = await testModelProvider(server, { workspace: pi, by: me, script }, context);
		await (await server.client(me, context)).root(async (ctx: any) => {
			const make: any = withTicks(await ctx.get(Workspace, { workspace: pi }), "make" as never);
			const { workspace } = await make.makeWorkspace({ kind: SessionWorkspace.name, name: "s", input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } } }, ctx);
			const talk: any = await ctx.get(AgentConversation, { session: workspace, conversation: ROOT_MAIN } as never), { view } = withTicks(talk, "read" as never) as any;
			const say = async (text: string, answer: string) => {
				await (withTicks(talk, "send" as never) as any).submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
				const now: any = await until(view, (value: any) => JSON.stringify((value?.entries ?? []).filter(({ kind }: any) => kind === "pi.assistant").at(-1) ?? "").includes(`"${answer}"`), ctx);
				return now.entries.filter(({ kind }: any) => kind === "pi.tool-result").map((entry: any) => entry.model[0]);
			};
			const [bad, shown] = await say("go", "one");
			assert.equal(bad.isError, true);
			assert.match(JSON.stringify(bad.content), /points/, "and the model learns why");
			assert.ok(!shown.isError, JSON.stringify(shown.content));

			const { list }: any = await ctx.get(ThingsList, { workspace: pi, kind: CardsKind.name, from: "" } as never), rows: any = await until(list, (now: any) => now.rows.length > 0, ctx);
			assert.equal(rows.rows.length, 1, "one for everybody, there from the start");
			const edit: any = withTicks(await ctx.get(CardsKind.contract, { workspace: pi, thing: rows.rows[0].thing } as never), "edit" as never);
			assert.deepEqual(await edit.switchTool({ tool: "show", on: false }, ctx), ["show"]);
			const off = (await say("again", "two")).at(-1);
			assert.equal(off.isError, true, "off, there is no such tool");
			assert.doesNotMatch(JSON.stringify(off.content), /is shown/);
		}, context);
	} finally {
		await server.close(context);
	}
});

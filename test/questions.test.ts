// The two questions: their rules, and in a real Pi Roam, from an agent's call to what it is told of the answer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, Request, RequestInbox, ThingsList, until, uuidv7, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { About, AskSeveral, AskWords, checkAsk, checkPicks, picked, VERSION } from "../plugins/questions/contract.ts";

const some = { question: "去哪些地方？", options: [{ id: "a", label: "咖啡馆" }, { id: "b", label: "旧书店" }, { id: "c", label: "咖啡馆" }], minSelections: 1, maxSelections: 2 };

test("an ask that can't be answered is refused, and so is an answer that it doesn't allow", () => {
	checkAsk(some);
	assert.throws(() => checkAsk({ ...some, maxSelections: 4 }));
	assert.throws(() => checkAsk({ ...some, minSelections: 3 }));
	assert.throws(() => checkAsk({ ...some, options: [some.options[0]!, some.options[0]!] }));
	checkPicks(some, { selectedIds: ["c", "a"] });
	for (const selectedIds of [["a", "a"], ["z"], ["a", "b", "c"]]) assert.throws(() => checkPicks(some, { selectedIds }), String(selectedIds));
	assert.throws(() => checkPicks({ ...some, minSelections: 2 }, { selectedIds: ["a"] }));
	assert.deepEqual(picked(some, ["c", "a"]).map(({ id }) => id), ["a", "c"], "as asked, also where two read the same");
});

const PLUGIN = fileURLToPath(new URL("../plugins/questions/", import.meta.url)), TOOL = "tools.shanhai__questions__forms__";
const asks = (name: string, input: object) => callAnswer("codemode", { code: `return await ${TOOL}${name}(${JSON.stringify(input)})` });

test("an agent is told what was picked, written and declined", { timeout: 60_000 }, async () => {
	const server: any = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	try {
		const me = await owner(server, context), pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const provider = await testModelProvider(server, { workspace: pi, by: me, script: [
			asks("several", { question: "去哪些地方？", options: ["咖啡馆", "旧书店", "庭园"], most: 2, why: "路线照这个排。" }), "one",
			asks("write", { question: "副标题写什么？", suggestions: ["在海边，慢一点"] }), "two",
			asks("several", { question: "还有吗？", options: ["有", "没有"] }), "three",
			asks("several", { question: "不行", options: ["甲", "乙"], least: 3 }), "four",
		] }, context);
		const client = await server.client(me, context), as = (work: (ctx: any) => Promise<any>) => client.root(work, context);
		const make = async (ctx: any, workspace: string, kind: string, name: string, input: object) => (await (withTicks(await ctx.get(Workspace, { workspace } as never), "make" as never) as any).makeWorkspace({ kind, name, input }, ctx)).workspace;
		const session = await as(async (ctx) => {
			const machine = ((await until((await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" })).list, () => true, ctx)) as any).rows[0].thing;
			return make(ctx, await make(ctx, pi, Project.name, "项目", { machine, folder: process.cwd() }), SessionWorkspace.name, "会话", { model: { provider, model: ids.model("faux-1"), thinking: "off" } });
		});
		assert.equal(await as(async (ctx) => (await ctx.get(About, {})).version({}, ctx)), VERSION);
		const say = () => as(async (ctx) => (withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN } as never), "send" as never) as any).submit({ parts: ["go"], whenBusy: "steer", requestId: uuidv7() }, ctx));
		const told = (answer: string) => as(async (ctx) => {
			const { view } = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN } as never), "read" as never) as any;
			const now: any = await until(view, (value: any) => JSON.stringify((value?.entries ?? []).filter(({ kind }: any) => kind === "pi.assistant").at(-1) ?? "").includes(`"${answer}"`), ctx);
			return { results: JSON.stringify(now.entries.filter(({ kind }: any) => kind === "pi.tool-result").at(-1)), cards: now.entries.filter(({ kind }: any) => kind === "pi.things.request").length };
		});
		const open = () => as(async (ctx) => {
			for (;;) {
				const { rows } = await (await ctx.get(RequestInbox, {})).page({ closed: false, limit: 10 }, ctx);
				if (rows.length > 0) return rows[0];
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
		});
		const respond = (request: string, work: (it: any, ctx: any) => Promise<unknown>) => as(async (ctx) => work(withTicks(await ctx.get(Request, { request } as never), "respond" as never), ctx));

		await say();
		const first = await open();
		assert.equal(first.type, AskSeveral.name);
		assert.equal(first.why, "路线照这个排。");
		assert.equal(first.conversation.session, session);
		assert.deepEqual(first.input.options.map(({ id }: any) => id), ["1", "2", "3"]);
		for (const selectedIds of [["1", "2", "3"], ["9"], []]) await assert.rejects(respond(first.request, (it, ctx) => it.answer({ answer: { selectedIds } }, ctx)), String(selectedIds));
		await respond(first.request, (it, ctx) => it.answer({ answer: { selectedIds: ["3", "1"] } }, ctx));
		const one = await told("one");
		assert.match(one.results, /answered[^\[]*\[[^\]旧]*咖啡馆[^\]旧]*庭园[^\]旧]*\]/, "in the list's order, and only those");
		assert.equal(one.cards, 1, "it stands in the conversation");

		await say();
		const second = await open();
		assert.equal(second.type, AskWords.name);
		assert.deepEqual(second.input.suggestions, ["在海边，慢一点"]);
		await assert.rejects(respond(second.request, (it, ctx) => it.answer({ answer: { text: "  " } }, ctx)));
		await respond(second.request, (it, ctx) => it.answer({ answer: { text: "下一站是海" } }, ctx));
		assert.match((await told("two")).results, /下一站是海/);

		await say();
		await respond((await open()).request, (it, ctx) => it.decline({}, ctx));
		assert.match((await told("three")).results, /declined/);

		await say();
		assert.match((await told("four")).results, /minSelections/);
	} finally {
		await server.close(context);
	}
});

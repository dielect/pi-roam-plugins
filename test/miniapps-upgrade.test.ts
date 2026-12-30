// What an older version kept is still there with this one: a real server, stopped and started again with the new plugin.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, uuidv7, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { LiveApp } from "../plugins/miniapps/live.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url)), TOOL = "tools.shanhai__miniapps__miniapp__";
/** The published versions whose data has to open, by their commit. */
const PUBLISHED = { "0.5.0": "dcbe9c4", "0.6.0": "6e690a7" };
const git = (...words: string[]) => execFileSync("git", words, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const TODOS = JSON.stringify(readFileSync(new URL("miniapps/todos.js", import.meta.url), "utf8"));
const NET = JSON.stringify(`export default { title: "灯", data: { values: { on: { type: "bool", start: false } } },
	sources: { lamp: { title: "灯的状态", url: "https://lamp.example/state", example: { on: true } } }, receive: { lamp: ({ values }, answer) => { values.on = answer.on; } },
	view: ({ values }) => App([Text({ text: values.on ? "亮着" : "关着" })]) }`);

for (const [version, commit] of Object.entries(PUBLISHED)) {
	let there = true;
	try { git("cat-file", "-e", `${commit}^{commit}`); } catch { there = false; }
	test(`what ${version} kept opens`, { timeout: 60_000, skip: there ? false : `no ${commit} here` }, async () => {
		const place = mkdtempSync(join(tmpdir(), "miniapps-old-")), plugin = join(place, "miniapps");
		for (const path of git("ls-tree", "-r", "--name-only", commit, "plugins/miniapps").trim().split("\n")) {
			const to = join(place, path.replace("plugins/", ""));
			mkdirSync(dirname(to), { recursive: true });
			writeFileSync(to, git("show", `${commit}:${path}`));
		}
		const options = { plugins: [plugin, TEST_MODEL_PROVIDER] };
		let server: any = await testServer(options, context);
		try {
			const me = await owner(server, context), pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
			const runs = (code: string) => callAnswer("codemode", { code });
			const provider = await testModelProvider(server, { workspace: pi, by: me, script: [
				runs(`const made = await ${TOOL}make({ source: ${TODOS}, ops: [{ op: "add", list: "todos", id: "a", fields: { name: "甲", day: "2026-12-28", done: false } }] }); store("app", made.app); return made;`), "one",
				runs(`return await ${TOOL}edit({ app: load("app"), edits: [{ old: "这周的待办", new: "全部待办" }] });`), "two",
				runs(`return await ${TOOL}rewrite({ app: load("app"), source: ${NET} });`), "three",
			] }, context);
			const as = async (work: (ctx: any) => Promise<any>) => (await server.client(me, context)).root(work, context);
			const make = async (ctx: any, workspace: string, kind: string, name: string, input: object) => (await (withTicks(await ctx.get(Workspace, { workspace } as never), "make" as never) as any).makeWorkspace({ kind, name, input }, ctx)).workspace;
			const project = await as(async (ctx) => {
				const machine = ((await until((await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" })).list, () => true, ctx)) as any).rows[0].thing;
				return make(ctx, pi, Project.name, "项目", { machine, folder: place });
			});
			const session = await as((ctx) => make(ctx, project, SessionWorkspace.name, "会话", { model: { provider, model: ids.model("faux-1"), thinking: "off" } }));
			const say = (answer: string) => as(async (ctx) => {
				const talk: any = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN } as never), { view } = withTicks(talk, "read" as never) as any;
				await (withTicks(talk, "send" as never) as any).submit({ parts: ["go"], whenBusy: "steer", requestId: uuidv7() }, ctx);
				const now: any = await until(view, (value: any) => JSON.stringify((value?.entries ?? []).filter(({ kind }: any) => kind === "pi.assistant").at(-1) ?? "").includes(`"${answer}"`), ctx);
				return JSON.stringify(now.entries.filter(({ kind }: any) => kind === "pi.tool-result").at(-1).model[0]);
			});
			const app = (work: (read: any, write: any, ctx: any) => Promise<void>) => as(async (ctx) => {
				const { list }: any = await ctx.get(ThingsList, { workspace: session, kind: LiveApp.name, from: "" } as never), thing = idOf(LiveApp, ((await until(list, (now: any) => now.rows.length > 0, ctx)) as any).rows[0])!;
				const ref: any = await ctx.get(LiveApp.contract, { workspace: session, thing } as never);
				await until(ref.state, (state: any) => state.kind !== "loading", ctx);
				await work(withTicks(ref, "read" as never), withTicks(ref, "write" as never), ctx);
			});
			await say("one");
			assert.match(await say("two"), /version/);

			// The same server, updated.
			rmSync(plugin, { recursive: true });
			cpSync(join(ROOT, "plugins/miniapps"), plugin, { recursive: true });
			server = await server.restart(context);

			await app(async (read, write, ctx) => {
				const all = await read.readAll(ctx);
				assert.equal(all.about.title, "全部待办");
				assert.deepEqual(all.rows.map(({ id, fields }: any) => [id, fields.name]), [["a", "甲"]]);
				assert.equal((await read.versions(ctx)).length, 2);
				// What was kept in the old shape is read, too, and not only listed.
				await write.restore({ version: 1 }, ctx);
				assert.equal((await read.readAll(ctx)).about.title, "这周的待办");
			});
			// And it goes on with what only the new one knows.
			assert.match(await say("three"), /version/);
			await app(async (read, _write, ctx) => {
				const links: any = await until(read.links, (now: any) => now?.asks.length > 0, ctx);
				assert.equal(links.asks[0].origin, "https://lamp.example");
			});
		} finally {
			await server.close(context);
			rmSync(place, { recursive: true, force: true });
		}
	});
}

// A server that had the JavaScript ones starts with this version, and new mini apps are made on it. The old ones are no more.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
/** Published versions whose tables are there, by their commit. */
const PUBLISHED = { "0.6.0": "6e690a7", "0.8.0": "ea3a382" };
const git = (...words: string[]) => execFileSync("git", words, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const OLD = JSON.stringify("export default { title: '旧', view: () => App([Text({ text: '字' })]) }"), CODE = JSON.stringify("struct ContentView: View { @Shared var n = 1; var body: some View { Text(\"\\(n)\") } }");

for (const [version, commit] of Object.entries(PUBLISHED)) {
	let there = true;
	try { git("cat-file", "-e", `${commit}^{commit}`); } catch { there = false; }
	test(`a server that had ${version} goes on`, { timeout: 60_000, skip: there ? false : `no ${commit} here` }, async () => {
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
				runs(`const made = await ${TOOL}make({ source: ${OLD} }); store("app", made.app); return made;`), "one",
				runs(`return await ${TOOL}edit({ app: load("app"), source: ${CODE} });`), "two",
				runs(`return await ${TOOL}make({ title: "新的", icon: "star", source: ${CODE} });`), "three",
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
			await say("one");

			// The same server, updated.
			rmSync(plugin, { recursive: true });
			cpSync(join(ROOT, "plugins/miniapps"), plugin, { recursive: true });
			server = await server.restart(context);

			assert.match(await say("two"), /older kind/);
			assert.match(await say("three"), /version/);
			const shown = await as(async (ctx) => {
				const { list }: any = await ctx.get(ThingsList, { workspace: session, kind: LiveApp.name, from: "" } as never), { rows }: any = await until(list, (now: any) => now.rows.length === 2, ctx);
				return Promise.all(rows.map(async (row: any) => {
					const ref: any = await ctx.get(LiveApp.contract, { workspace: session, thing: idOf(LiveApp, row) } as never);
					await until(ref.state, (state: any) => state.kind !== "loading", ctx);
					return ((await (withTicks(ref, "read" as never) as any).readAll(ctx)).now.version);
				}));
			});
			assert.deepEqual(shown.sort(), [0, 1]);
		} finally {
			await server.close(context);
			rmSync(place, { recursive: true, force: true });
		}
	});
}

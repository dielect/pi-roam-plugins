// The secrets plugin on Pi Roam's own page, in a real Chromium: an agent's form, a session's secrets, a place's.
// `PI_ROAM_BROWSER_TESTS=1`; without it the rest of the plugin is tested without a page.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, ThingsList, until, uuidv7, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, callAnswer, DESKTOP, ids, openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { Values, VaultKind } from "../plugins/vault/contract.ts";

const PLUGIN = fileURLToPath(new URL("../plugins/vault/", import.meta.url)), SECRET = "Zx9-hunter2/plus+Q", SHOTS = process.env.PI_ROAM_SHOTS;

test("a person types a secret into the agent's form, and the page keeps nothing of it", { timeout: 55_000, skip: BROWSER_SKIP }, async () => {
	const page = await openPage({ plugins: [PLUGIN, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context), { server, browser } = page;
	const shot = async (name: string) => void (SHOTS && (await browser.screenshot(`${SHOTS}/${name}.png`)));
	try {
		const pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const secrets = [{ name: "SUDO_PASSWORD", label: "Computer password", purpose: "To update its packages." }, { name: "GITHUB_TOKEN", purpose: "To push the branch." }];
		const provider = await testModelProvider(server, { workspace: pi, by: page.as, script: [callAnswer("codemode", { code: `return await tools.shanhai__vault__tools__request(${JSON.stringify({ secrets })})` }), "All done"] }, context);
		const as = async <T>(who: any, work: (ctx: any) => Promise<T>) => (await server.client(who, context)).root(work, context);
		const make = async (ctx: any, workspace: string, kind: string, name: string, input: object) => (await (withTicks(await ctx.get(Workspace, { workspace } as never), "make" as never) as any).makeWorkspace({ kind, name, input }, ctx)).workspace;
		const { project, session } = await as(page.as, async (ctx) => {
			const machine = ((await until((await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" })).list, () => true, ctx)) as any).rows[0].thing;
			const project = await make(ctx, pi, Project.name, "Home", { machine, folder: process.cwd() });
			return { project, session: await make(ctx, project, SessionWorkspace.name, "Update", { model: { provider, model: ids.model("faux-1"), thinking: "off" } }) };
		});
		const at = `/w/${pi}/${project}/${session}`;
		await page.open(at);
		await as(page.as, async (ctx) => (withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN } as never), "send" as never) as any).submit({ parts: ["go"], whenBusy: "steer", requestId: uuidv7() }, ctx));
		await browser.wait(`document.querySelector('[data-ask-form] textarea[name="SUDO_PASSWORD"]') !== null`);
		// Nothing typed: it says so, and sends nothing.
		await browser.click("[data-ask-send]");
		await browser.wait(`document.querySelector("[data-ask-problem]").textContent !== ""`);
		await browser.type('textarea[name="SUDO_PASSWORD"]', SECRET);
		assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('textarea[name="SUDO_PASSWORD"]')).webkitTextSecurity`), "disc", "drawn as dots");
		await shot("form");
		await browser.click("[data-ask-send]");
		await browser.wait(`document.querySelector("[data-ask-answered]") !== null`);
		await browser.wait(`document.body.textContent.includes("All done")`);
		assert.match(await browser.text("[data-ask-answered]"), /Computer password.*SUDO_PASSWORD.*GITHUB_TOKEN/);
		await shot("answered");
		assert.ok(!(await browser.evaluate<string>("document.documentElement.outerHTML + JSON.stringify({ ...localStorage, ...sessionStorage })")).includes("hunter2"));
		const taken: any = await as({ kind: "worker", session }, async (ctx) => (await ctx.get(Values, { session } as never) as any).take({}, ctx));
		assert.deepEqual(taken.secrets, [{ name: "SUDO_PASSWORD", value: SECRET }]);

		// Beside the session: what it has, and one more, for good and for everything.
		await browser.click("[data-coding-add]");
		await browser.wait(`(() => { const one = [...document.querySelectorAll("[role=menuitem]")].find((each) => ["Secrets", "密钥"].includes(each.textContent.trim())); one?.click(); return one !== undefined; })()`);
		await browser.wait(`document.querySelector('[data-vault] [data-secret="SUDO_PASSWORD"]') !== null`);
		await browser.click("[data-vault-add]");
		await browser.type('[data-secret-form] input[name="name"]', "npm-token");
		await browser.type('[data-secret-form] textarea[name="value"]', "npm_0123456789");
		await browser.evaluate(`(() => { const all = document.querySelector("[data-secret-scope]"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(all, ${JSON.stringify(pi)}); all.dispatchEvent(new Event("change", { bubbles: true })); })()`);
		await browser.wait(`document.querySelector("[data-ttl-select]").value === "permanent"`);
		await shot("add");
		await browser.click("[data-secret-save]");
		await browser.wait(`document.querySelector('[data-vault-inherited] [data-secret="NPM_TOKEN"] [data-secret-permanent]') !== null`);
		await shot("pane");

		// In Global's settings it is, too, and can be deleted.
		const vault = await as(page.as, async (ctx) => ((await until((await ctx.get(ThingsList, { workspace: pi, kind: VaultKind.name, from: "" })).list, ({ rows }: any) => rows.length > 0, ctx)) as any).rows[0].thing);
		await page.open(`/w/${pi}/t/${vault}`);
		await browser.wait(`document.querySelector('[data-vault-settings] [data-secret="NPM_TOKEN"]') !== null`);
		await shot("settings");
		await browser.click('[data-vault-settings] [data-secret="NPM_TOKEN"] [data-secret-delete]');
		await browser.wait(`document.querySelector('[data-vault-settings] [data-secret="NPM_TOKEN"]') === null`);
		// Which of Pi Roam's and the test's own words this computer's language lacks is not meant here.
		assert.deepEqual(browser.errors.filter((each) => !each.includes("kind: messages")), []);
	} finally {
		await page.close(context);
	}
});

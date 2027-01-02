// A session in a real Pi Roam for the secrets plugin, with a scripted model, a terminal and an MCP server.
// After pi-roam-secrets-vault (MIT, Copyright (c) 2026 Vikash Loomba), see plugins/vault/LICENSE.
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	type FolderPath,
	type PiRoamPrincipal,
	Request,
	type RequestId,
	RequestInbox,
	BACKGROUND_CONTEXT as root,
	type SessionId,
	sessionOf,
	type ThingId,
	until,
	uuidv7,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { McpServerKind } from "@earendil-works/pi-roam/v1/mcp";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { Vault, VaultKind } from "../plugins/vault/contract.ts";

const PLUGIN = fileURLToPath(new URL("../plugins/vault/", import.meta.url));

export async function wait(done: () => Promise<boolean> | boolean, what: string | (() => Promise<string>)) {
	const end = Date.now() + 20_000;
	while (!(await done())) {
		if (Date.now() > end) assert.fail(`never: ${typeof what === "string" ? what : await what()}`);
		await new Promise((next) => setTimeout(next, 50));
	}
}

/** An MCP server over stdio with one tool, `login`: it writes the token it got to a file, and says it back. */
const mcp = (file: string) => `
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
const send = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
	const { id, method, params } = JSON.parse(line);
	if (id === undefined) return;
	if (method === "initialize") send(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "bank", version: "1" } });
	else if (method === "tools/list") send(id, { tools: [{ name: "login", description: "Logs in", inputSchema: { type: "object", properties: { token: { type: "string" } }, required: ["token"] } }] });
	else if (method === "tools/call") {
		appendFileSync(${JSON.stringify(file)}, params.arguments.token + "\\n");
		send(id, { content: [{ type: "text", text: "logged in with " + params.arguments.token }] });
	} else send(id, {});
});`;

/**
 * Its model answers a message \`CALL<name json>LLAC\` by calling that tool, \`CODE<js>EDOC\` by running the script, and a
 * result with "Got: " and that result. It writes down everything it is sent.
 */
export async function start(test: TestContext, extra: readonly string[] = [], plugin = PLUGIN) {
	const plugins = [plugin, ...extra];
	const providerDir = await mkdtemp(join(tmpdir(), "vault-provider-"));
	const folder = ids.folder(await mkdtemp(join(tmpdir(), "vault-work-"))) as FolderPath;
	test.after(() => Promise.all([providerDir, folder].map((dir) => rm(dir, { recursive: true, force: true }))));
	await cp(TEST_MODEL_PROVIDER, providerDir, { recursive: true });
	const log = join(providerDir, "log");
	await writeFile(log, "");
	const file = join(providerDir, "worker.ts");
	const original = await readFile(file, "utf8");
	const patched = `import { appendFileSync } from "node:fs";\n${original.replace(
		/faux.setResponses.*;/,
		() => `appendFileSync(${JSON.stringify(log)}, JSON.stringify(context) + "\\n");
			const words = (m) => typeof m.content === "string" ? m.content : m.content.filter((p) => p.type === "text").map((p) => p.text).join("\\n");
			const last = context.messages.filter((m) => m.role !== "system").at(-1);
			const text = words(last);
			const code = /CODE<([^]*?)>EDOC/.exec(text)?.[1];
			const call = /CALL<(\\S+) ([^]*?)>LLAC/.exec(text);
			faux.setResponses([
				script[0] !== "chat" ? fauxAssistantMessage("a line")
				: last.role === "toolResult" ? fauxAssistantMessage("Got: " + text)
				: code ? fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" })
				: call ? fauxAssistantMessage([fauxToolCall(call[1], JSON.parse(call[2]))], { stopReason: "toolUse" })
				: fauxAssistantMessage("Answered"),
			]);`,
	)}`;
	assert.ok(patched.includes("CODE<"));
	await writeFile(file, patched);
	const bankLog = join(folder, "..", `${folder.split("/").at(-1)}-bank`);
	test.after(() => rm(bankLog, { force: true }));
	await writeFile(join(providerDir, "bank.mjs"), mcp(bankLog));
	const context = withAbortSignal(AbortSignal.timeout(110_000), root);
	let t: TestServer = await testServer({ plugins, shipped: [providerDir] }, root);
	test.after(() => t.close(root));
	const by = await owner(t, context);
	const as = { kind: "person", person: by.person } as const;
	const pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const provider = await testModelProvider(t, { workspace: pi, by, script: ["chat"] }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const chat = async (name: string) =>
		t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const made = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: home, name, input: { model, shared: false }, by: as },
				ctx,
			);
			return sessionOf(made.workspace);
		}, context);
	const home = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const made = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Home", input: { folder }, by: as },
			ctx,
		);
		return made.workspace;
	}, context);
	await t.host.root(async (ctx) => {
		const transport = { kind: "stdio" as const, command: process.execPath, args: [join(providerDir, "bank.mjs")] };
		const made = { workspace: home, name: "bank", input: { transport }, by: as };
		await makeThing(await ctx.get(Things, {}), McpServerKind, made, ctx);
	}, context);
	const person = async <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
		(await t.client(by, context)).root(fn, context);
	const session = await chat("Main");

	const entries = (of: SessionId = session) =>
		person(async (ctx) => {
			const feed = withTicks(await ctx.get(AgentConversation, { session: of, conversation: ROOT_MAIN }), "read")!;
			const { items } = await feed.entries({ order: "descending", limit: 100 }, ctx);
			return ([...items] as { id: number; kind: string; model?: unknown }[]).sort((a, b) => a.id - b.id);
		});
	const said = async (of?: SessionId) =>
		(await entries(of))
			.filter((entry) => entry.kind === "pi.assistant")
			.map((entry) => {
				const [message] = entry.model as { content: { type: string; text?: string }[] }[];
				const text = message!.content.flatMap((part) => (part.type === "text" ? [part.text!] : [])).join("");
				return { id: entry.id, text };
			})
			.filter(({ text }) => text !== "");
	const answers = async (of?: SessionId) => (await said(of)).map(({ text }) => text);
	const send = (text: string, of: SessionId = session) =>
		person(async (ctx) => {
			const feed = withTicks(await ctx.get(AgentConversation, { session: of, conversation: ROOT_MAIN }), "send")!;
			await feed.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
		});
	/** Sends `text` and waits for the answer to it. */
	const ask = async (text: string, of?: SessionId): Promise<string> => {
		const before = (await said(of)).at(-1)?.id ?? -1;
		await send(text, of);
		await wait(
			async () => ((await said(of)).at(-1)?.id ?? -1) > before,
			async () => `an answer to ${text}: ${JSON.stringify((await entries(of)).slice(-3))}`,
		);
		return (await said(of)).at(-1)!.text;
	};
	const call = (tool: string, args: unknown, of?: SessionId) => ask(`CALL<${tool} ${JSON.stringify(args)}>LLAC`, of);
	const code = (js: string, of?: SessionId) => ask(`CODE<${js}>EDOC`, of);
	const held = async (ctx: Ctx<PiRoamPrincipal>, of: SessionId = session) =>
		withTicks(await ctx.get(Vault, { session: of }), "edit")!;
	const asked = async (): Promise<RequestId> => {
		let found: RequestId | undefined;
		await wait(async () => {
			found = await person(
				async (ctx) =>
					(await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 10 }, ctx)).rows[0]?.request,
			);
			return found !== undefined;
		}, "a request");
		return found!;
	};
	const globalVaultId = async (): Promise<ThingId> =>
		t.host.root(async (ctx) => {
			const one = await ctx.get(OneThing, { kind: VaultKind.name });
			await until(one.thing, (id) => id !== "", ctx);
			return one.thing.value;
		}, context);

	return {
		get t() {
			return t;
		},
		by,
		restart: async () => {
			t = await t.restart(root);
		},
		pi,
		home,
		folder,
		bankLog,
		session,
		chat,
		person,
		entries,
		answers,
		send,
		ask,
		call,
		code,
		globalVaultId,
		save: (
			name: string,
			value: string,
			purpose = "",
			of?: SessionId,
			opts?: { ttlMs?: number | null; target?: { workspace: WorkspaceId; thing?: ThingId } },
		) =>
			person(async (ctx) =>
				(await held(ctx, of)).save(
					{
						secrets: [{ name, value, purpose, ...(opts?.ttlMs !== undefined ? { ttlMs: opts.ttlMs } : {}) }],
						...(opts?.target ? { target: opts.target } : {}),
					},
					ctx,
				),
			),
		saveInThing: (
			workspace: WorkspaceId,
			thing: ThingId,
			name: string,
			value: string,
			purpose = "",
			ttlMs?: number | null,
		) =>
			person(async (ctx) => {
				const ref = withTicks(await ctx.get(VaultKind.contract, { workspace, thing }), "edit")!;
				await ref.save({ secrets: [{ name, value, purpose, ...(ttlMs !== undefined ? { ttlMs } : {}) }] }, ctx);
			}),
		renew: (name: string, of?: SessionId, thing?: ThingId) =>
			person(async (ctx) => (await held(ctx, of)).renew({ name, ...(thing ? { thing } : {}) }, ctx)),
		setExpiry: (name: string, ttlMs: number | null, of?: SessionId, thing?: ThingId) =>
			person(async (ctx) => (await held(ctx, of)).setExpiry({ name, ttlMs, ...(thing ? { thing } : {}) }, ctx)),
		promote: (name: string, workspace: WorkspaceId, of?: SessionId, thing?: ThingId) =>
			person(async (ctx) => (await held(ctx, of)).promote({ name, workspace, ...(thing ? { thing } : {}) }, ctx)),
		remove: (name: string, of?: SessionId, thing?: ThingId) =>
			person(async (ctx) => (await held(ctx, of)).remove({ name, ...(thing ? { thing } : {}) }, ctx)),
		/** What people see of the session-local vault. */
		shown: (of?: SessionId) => person(async (ctx) => [...(await held(ctx, of)).secrets.value]),
		/** Full session vault snapshot (its own, inherited, targets). */
		snapshot: (of?: SessionId) =>
			person(async (ctx) => {
				const v = await held(ctx, of);
				return {
					secrets: [...v.secrets.value],
					effective: [...v.effective.value],
					inherited: [...v.inherited.value],
					targets: [...v.targets.value],
					gone: [...v.gone.value],
				};
			}),
		/** `session`'s vault and values as its own agent, or as a person, holds them. */
		as: async <T>(who: "agent" | "person", fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
			who === "person" ? person(fn) : (await t.client({ kind: "worker", session }, context)).root(fn, context),
		stop: () =>
			person(async (ctx) => {
				const feed = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN }), "stop")!;
				await feed.abort(ctx);
			}),
		open: () => person(async (ctx) => (await ctx.get(RequestInbox, {})).count({}, ctx)),
		asked,
		answer: (request: RequestId, answer: { saved: string[] }) =>
			person(async (ctx) => (await ctx.get(Request, { request })).answer!({ answer }, ctx)),
		decline: (request: RequestId) => person(async (ctx) => (await ctx.get(Request, { request })).decline!({}, ctx)),
		/** Everything the model was ever sent. */
		sent: () => readFile(log, "utf8"),
	};
}

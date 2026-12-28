// The key, and sessions that begin in a sandbox, in a real Pi Roam against the stand-in for E2B.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, idOf, SelectionList, ThingsList, until, uuidv7, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Machines, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, person, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Key, Sandbox, Starts } from "../plugins/companion/contract.ts";
import { standIn } from "./e2b.ts";

const plugin = fileURLToPath(new URL("../plugins/companion/", import.meta.url)), KEY = "e2b_one", OTHER = "e2b_other";
const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const soon = async (what: string, holds: () => boolean | Promise<boolean>) => {
	for (let tries = 0; tries < 80; tries += 1) {
		if (await holds()) return;
		await after(100);
	}
	assert.fail(what);
};
const code = (name: string) => ({ code: `shanhai.companion.${name}` });

/** A Pi Roam with the plugin, a project in it, and a stand-in; `as` runs as its owner, or as an editor of the project. */
async function world(script: any[], body: (it: any) => Promise<void>) {
	const folder = await mkdtemp(join(tmpdir(), "roam-e2b-")), service = await standIn(folder, KEY, OTHER);
	delete process.env.E2B_API_KEY;
	process.env.E2B_API_URL = service.address;
	const options = { plugins: [plugin, TEST_MODEL_PROVIDER] };
	let server: any = await testServer(options, context);
	try {
		const me = await owner(server, context), pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const provider = await testModelProvider(server, { workspace: pi, by: me, script }, context), model = { provider, model: ids.model("faux-1"), thinking: "off" };
		const client = async (who: any) => server.client(who, context);
		const as = async (who: any, work: (ctx: any) => Promise<any>) => (await client(who)).root(work, context);
		const place = await as(me, async (ctx) => {
			const machine = ((await until((await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" })).list, () => true, ctx)) as any).rows[0].thing;
			return ((await (withTicks(await ctx.get(Workspace, { workspace: pi }), "make" as never) as any).makeWorkspace({ kind: Project.name, name: "项目", input: { machine, folder } }, ctx)) as any).workspace;
		});
		const editor = await person(server, { name: "同事", in: [place] }, context), reader = await person(server, { name: "访客", in: [place], role: "viewer" }, context);
		const said = async (ctx: any, session: string, answer: string) => {
			const { view }: any = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN } as never), "read" as never);
			return until<any>(view, (now: any) => JSON.stringify((now?.entries ?? []).filter(({ kind }: any) => kind === "pi.assistant").at(-1) ?? "").includes(`"${answer}"`), ctx);
		};
		/** Stopped in the middle of whatever it does, and started again; `between` has its data meanwhile. */
		const again = async (between: (data: string) => void = () => {}) => {
			const { dataDir } = server;
			await server.stop(context);
			between(dataDir);
			server = await testServer({ ...options, dataDir }, context);
		};
		await body({ again, service, me, editor, reader, place, model, as, client, said });
	} finally {
		await server.close(context);
		await service.close();
		await rm(folder, { recursive: true, force: true });
	}
}
const ask = (it: any, more: object = {}) => ({ place: it.place, requestId: uuidv7(), name: "整理", text: "go", model: it.model, size: "standard", ...more });
const machines = async (ctx: any, workspace: string) => ((await until((await ctx.get(Machines, { workspace } as never) as any).machines, () => true, ctx)) as any).rows;
/** Pi Roam's vault makes its own key only a moment after the start. */
const keep = (it: any) => it.as(it.me, async (ctx: any) => {
	const key = await ctx.get(Key, {});
	for (let tries = 0; ; tries += 1) try {
		return await key.keep({ key: KEY }, ctx);
	} catch (error: any) {
		if (error.code !== "pi.secrets.vault-failed" || tries > 20) throw error;
		await after(100);
	}
});

test("the key goes in once E2B takes it, and never comes out", { timeout: 40_000 }, () => world([], async (it) => {
	await it.as(it.me, async (ctx: any) => {
		const key = await ctx.get(Key, {}), starts = await ctx.get(Starts, {}), status = () => until<any>(key.status, () => true, ctx);
		assert.deepEqual(await status(), { from: "none", sandboxes: 0 });
		assert.equal(await key.check(ctx), "none");
		await assert.rejects(starts.start(ask(it), ctx), code("no-key"));
		for (const wrong of ["e2b_wrong", "not a key\nat all"]) await assert.rejects(key.keep({ key: wrong }, ctx), (error: any) => error.code === "shanhai.companion.key-refused" && !JSON.stringify([error.message, error.details]).includes(wrong));
		assert.equal((await status()).from, "none", "what E2B refuses is not kept");
		await key.keep({ key: ` ${KEY}\n` }, ctx);
		await until<any>(key.status, (now: any) => now.from === "person", ctx);
		await until<any>(starts.ready, (now: any) => now, ctx);
		assert.equal(await key.check(ctx), "works");
		await key.keep({ key: OTHER }, ctx);
		assert.equal(await key.check(ctx), "works", "another in its place");
		await key.remove({}, ctx);
		await until<any>(key.status, (now: any) => now.from === "none", ctx);
	});
	await assert.rejects(Promise.race([it.as(it.editor, async (ctx: any) => (await ctx.get(Key, {})).check(ctx)), after(5000).then(() => "answered")]), "for owners alone");
}));

test("a session begins in its sandbox, for an editor too, and once for one request", { timeout: 40_000 }, () => world([callAnswer("bash", { command: "pwd; echo hi > a.txt" }), "one"], async (it) => {
	await keep(it);
	const asked = ask(it);
	await it.as(it.editor, async (ctx: any) => {
		const starts = await ctx.get(Starts, {});
		const [first, second] = await Promise.all([starts.start(asked, ctx), starts.start(asked, ctx)]);
		assert.equal(first.session, second.session);
		assert.deepEqual(await starts.start(asked, ctx), first, "and later");
		const now = await it.said(ctx, first.session, "one"), result = now.entries.filter(({ kind }: any) => kind === "pi.tool-result")[0].model[0].content[0].text;
		assert.match(result, /box1/, "it works in there");
		assert.equal(now.entries.filter(({ kind }: any) => kind === "pi.harness.input").length, 1, "said once");
		assert.equal(now.entries[0].data.author.person, it.editor.person, "by who sent it");
		assert.deepEqual((await machines(ctx, first.session)).map(({ name }: any) => name), ["E2B"], "nothing else to work on");
		assert.ok(!(await machines(ctx, it.place)).some(({ name }: any) => name === "E2B"), "and nobody else sees it");
		assert.equal(it.service.boxes.size, 1);
		assert.equal([...it.service.boxes.values()][0].kept, 30 * 24 * 60 * 60);
		await (withTicks(await ctx.get(Workspace, { workspace: it.place }), "move" as never) as any).removeWorkspace({ workspace: first.session }, ctx);
	});
	await soon("the sandbox goes with it", () => it.service.boxes.size === 0);
	await it.as(it.reader, async (ctx: any) => assert.rejects((await ctx.get(Starts, {})).start(ask(it), ctx), /no sessions of yours here/));
	assert.equal(it.service.boxes.size, 0);
}));

test("it is as large as was asked for, and says so", { timeout: 40_000 }, () => world(["one", "two"], async (it) => {
	await keep(it);
	await it.as(it.editor, async (ctx: any) => {
		for (const [size, template] of [["large", "mcp-gateway"], ["standard", "opencode"]] as const) {
			const { session } = await (await ctx.get(Starts, {})).start(ask(it, { size }), ctx), [one] = await machines(ctx, session);
			assert.equal([...it.service.boxes.values()].at(-1)!.template, template);
			const sandbox = await ctx.get(Sandbox.contract, { workspace: session, thing: idOf(Sandbox, { kind: Sandbox.name, thing: one.machine } as never) } as never);
			assert.equal(await until<any>(sandbox.size, () => true, ctx), size);
		}
		await assert.rejects((await ctx.get(Starts, {})).start(ask(it, { size: "huge" }), ctx));
	});
	assert.equal(it.service.boxes.size, 2);
}));

test("it goes on when its phone is gone, and leaves nothing where E2B refuses", { timeout: 40_000 }, () => world(["one"], async (it) => {
	await keep(it);
	let go = () => {};
	it.service.next.waits = new Promise<void>((resolve) => void (go = resolve));
	const asked = ask(it), phone = await it.client(it.editor);
	const cut = assert.rejects(phone.root(async (ctx: any) => (await ctx.get(Starts, {})).start(asked, ctx), context));
	await soon("E2B is asked", () => it.service.asked.includes("POST /v2/sandboxes"));
	await phone.close(context);
	await cut;
	go();
	await soon("the sandbox is made", () => it.service.boxes.size === 1);
	await it.as(it.editor, async (ctx: any) => {
		const starts = await ctx.get(Starts, {}), step = (requestId: string) => starts.look({ requestId }, ctx);
		assert.deepEqual(await step(uuidv7()), { step: "none" }, "asking does nothing");
		assert.notEqual((await step(asked.requestId)).step, "none");
		const { session } = await starts.start(asked, ctx), now = await it.said(ctx, session, "one");
		assert.deepEqual(await step(asked.requestId), { step: "sent", session });
		assert.deepEqual(await it.as(it.me, async (ctx: any) => (await ctx.get(Starts, {})).look({ requestId: asked.requestId }, ctx)), { step: "none" }, "nobody else's");
		assert.equal(now.entries.filter(({ kind }: any) => kind === "pi.harness.input").length, 1);
		assert.equal(it.service.boxes.size, 1);
		it.service.next.refuses = true;
		const before = (await until<any>((await ctx.get(ThingsList, { workspace: it.place, kind: Sandbox.name, from: "" } as never) as any).list, () => true, ctx)).rows.length;
		await assert.rejects((await ctx.get(Starts, {})).start(ask(it), ctx), /maximum number of concurrent sandboxes/);
		assert.equal((await until<any>((await ctx.get(ThingsList, { workspace: it.place, kind: Sandbox.name, from: "" } as never) as any).list, () => true, ctx)).rows.length, before);
		assert.equal(it.service.boxes.size, 1);
	});
}));

/** Its machine there, and what sends to its agent: `done` holds what the last command gave. */
const inside = async (it: any, ctx: any, session: string) => {
	const [{ machine }] = await machines(ctx, session), sandbox: any = await ctx.get(Sandbox.contract, { workspace: session, thing: idOf(Sandbox, { kind: Sandbox.name, thing: machine } as never) } as never);
	const send = async (text: string, answer: string) => {
		await (withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN } as never), "send" as never) as any).submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
		return (await it.said(ctx, session, answer)).entries.filter(({ kind }: any) => kind === "pi.tool-result").at(-1).model[0].content.map(({ text }: any) => text ?? "").join("");
	};
	return { sandbox, send, life: () => until<any>(sandbox.life, () => true, ctx) };
};

test("one that E2B deleted says so, and the session gets no other", { timeout: 40_000 }, () => world(["one", callAnswer("bash", { command: "echo back" }), "two", callAnswer("bash", { command: "echo back" }), "three"], async (it) => {
	await keep(it);
	await it.as(it.me, async (ctx: any) => {
		const { session } = await (await ctx.get(Starts, {})).start(ask(it), ctx), key = await ctx.get(Key, {});
		await it.said(ctx, session, "one");
		await until<any>(key.status, (now: any) => now.sandboxes === 1, ctx);
		await assert.rejects(key.remove({}, ctx), (error: any) => error.code === "shanhai.companion.sandboxes-left" && error.details.count === 1);
		await assert.rejects(key.keep({ key: OTHER }, ctx), code("other-account"));
		const { sandbox, send } = await inside(it, ctx, session);
		await fetch(`${it.service.address}/sandboxes/box1`, { method: "DELETE", headers: { "x-api-key": KEY } });
		assert.match(await send("again", "two"), /gone from E2B with all that was in it/);
		await until<any>(sandbox.trouble, (now: any) => now === "gone", ctx);
		assert.match(await send("once more", "three"), /gone from E2B/);
		assert.equal(it.service.boxes.size, 0, "no other in its place");
		await assert.rejects((withTicks(await ctx.get(Workspace, { workspace: session } as never), "make" as never) as any).makeThing({ kind: Sandbox.name, name: "另一个", input: {} }, ctx), "nor by hand");
		await key.remove({ anyway: true }, ctx);
	});
}));

test("what keeps a sandbox from use is told without anybody working there, and ends with the right key", { timeout: 50_000 }, () => world(["one", callAnswer("bash", { command: "echo back" }), "two"], async (it) => {
	await keep(it);
	const session = await it.as(it.editor, async (ctx: any) => {
		const { session } = await (await ctx.get(Starts, {})).start(ask(it), ctx);
		await it.said(ctx, session, "one");
		return session;
	});
	const { asked, keys } = it.service, OTHERS = [KEY, OTHER, `${KEY}-newer`];
	await it.as(it.me, async (ctx: any) => {
		const key = await ctx.get(Key, {}), { sandbox, send } = await inside(it, ctx, session), wakes = () => asked.filter((one: string) => one.endsWith("/connect")).length;
		const is = (what: string) => until<any>(sandbox.trouble, (now: any) => now === what, ctx), look = async () => { await after(3100); await sandbox.look(ctx); };
		await sandbox.look(ctx);
		await is("none");
		let before = wakes();
		// E2B takes it no more, and then does.
		keys.length = 0;
		await look();
		await is("key-refused");
		keys.push(...OTHERS);
		await look();
		await is("none");
		// Another account's finds nothing, which is not to say that it is deleted. The right one is enough to end that.
		await key.keep({ key: OTHER, anyway: true }, ctx);
		await look();
		await is("other-key");
		assert.equal(wakes(), before, "nothing was woken");
		assert.match(await send("again", "two"), /another account, or was deleted there/);
		before = wakes();
		await key.keep({ key: KEY }, ctx);
		await is("none");
		await key.remove({ anyway: true }, ctx);
		await is("no-key");
		// Another key of the same account knows it, and so knows when it is deleted.
		await key.keep({ key: `${KEY}-newer` }, ctx);
		await is("none");
		assert.equal(wakes(), before, "nor by a key that is right");
		await fetch(`${it.service.address}/sandboxes/box1`, { method: "DELETE", headers: { "x-api-key": KEY } });
		await look();
		await is("gone");
	});
}));

const back = callAnswer("bash", { command: "echo back" });
test("it tells of a wake where E2B does wake it, and of nothing else", { timeout: 50_000 }, () => world(["one", back, "two", back, "three", back, "four", back, "five"], async (it) => {
	await keep(it);
	const session = await it.as(it.me, async (ctx: any) => {
		const { session } = await (await ctx.get(Starts, {})).start(ask(it), ctx);
		await it.said(ctx, session, "one");
		const { send, life } = await inside(it, ctx, session);
		assert.equal((await life()).phase, "none", "one just made was not woken");
		await send("on", "two");
		assert.deepEqual(await life(), { phase: "none", turn: 0, at: 0 }, "nor one that runs");
		return session;
	});
	// It slept, and nothing here remembers when it was last used.
	const sleeps = () => fetch(`${it.service.address}/sandboxes/box1/pause`, { method: "POST", headers: { "x-api-key": KEY }, body: "{}" });
	await it.again();
	await sleeps();
	await it.as(it.me, async (ctx: any) => {
		let go = () => {};
		it.service.next.waits = new Promise<void>((resolve) => void (go = resolve));
		const { sandbox, send, life } = await inside(it, ctx, session);
		assert.deepEqual([(await life()).phase, (await until<any>(sandbox.trouble, () => true, ctx))], ["none", "none"], "being asked wakes nothing");
		const answer = send("again", "three"), waking = await until<any>(sandbox.life, (now: any) => now.phase === "waking", ctx);
		assert.equal(waking.turn, 1);
		assert.ok(Math.abs(waking.at - Date.now()) < 5000);
		go();
		assert.equal((await answer).trim(), "back");
		assert.deepEqual(await life().then(({ phase, turn }: any) => [phase, turn]), ["ready", 1]);
	});
	// Running, after a restart.
	await it.again();
	await it.as(it.me, async (ctx: any) => {
		const { send, life } = await inside(it, ctx, session);
		await send("more", "four");
		assert.equal((await life()).turn, 1, "it ran: no wake");
	});
	await it.again();
	await sleeps();
	it.service.next.refuses = true;
	await it.as(it.me, async (ctx: any) => {
		const { send, life } = await inside(it, ctx, session);
		assert.match(await send("last", "five"), /no room to wake it/);
		assert.equal((await life()).phase, "failed");
	});
	// Nobody needs to write anything to have it back: who may write there wakes it, and nobody else.
	await it.as(it.reader, async (ctx: any) => assert.equal(withTicks((await inside(it, ctx, session)).sandbox, "wake" as never), undefined));
	await it.as(it.editor, async (ctx: any) => {
		const { sandbox, life } = await inside(it, ctx, session), wake = withTicks(sandbox, "wake" as never) as any;
		await assert.rejects(wake.wakeNow(ctx), /no room to wake it/);
		assert.equal((await life()).phase, "failed");
		it.service.next.refuses = false;
		await wake.wakeNow(ctx);
		assert.equal((await until<any>(sandbox.life, (now: any) => now.phase !== "failed", ctx)).phase, "ready");
	});
}));

/** Asks for a session, and is cut off while E2B still makes the sandbox. Answers what was asked, and what lets E2B go on. */
async function halfway(it: any) {
	await keep(it);
	let go = () => {};
	it.service.next.waits = new Promise<void>((resolve) => void (go = resolve));
	const asked = ask(it);
	void it.as(it.editor, async (ctx: any) => (await ctx.get(Starts, {})).start(asked, ctx)).catch(() => {});
	await soon("E2B is asked", () => it.service.asked.includes("POST /v2/sandboxes"));
	return { asked, go };
}
const below = (it: any) => it.as(it.me, async (ctx: any) => ((await until<any>((await ctx.get(SelectionList, { screen: uuidv7(), selection: "pi.agent-to-agent.network-sessions", workspace: it.place } as never) as any).list, () => true, ctx)).rows.length));

test("a restart in the middle is gone on from, by itself", { timeout: 50_000 }, () => world(["one"], async (it) => {
	const { asked, go } = await halfway(it);
	const from = Date.now();
	await it.again(() => go());
	assert.ok(Date.now() - from < 10_000, "Pi Roam does not wait for E2B to stop");
	await it.as(it.editor, async (ctx: any) => {
		const { session } = await (await ctx.get(Starts, {})).start(asked, ctx), now = await it.said(ctx, session, "one");
		assert.equal(now.entries.filter(({ kind }: any) => kind === "pi.harness.input").length, 1);
	});
	assert.equal(await below(it), 1, "one session");
	assert.equal(it.service.boxes.size, 1, "the sandbox that was made while nobody listened, and no second");
}));

test("after a long time off, what was not finished is cleared away", { timeout: 50_000 }, () => world([], async (it) => {
	const { go } = await halfway(it);
	assert.equal(await below(it), 1);
	await it.again((data: string) => {
		const files = readdirSync(data, { recursive: true }).map(String).filter((name) => /\.(db|sqlite)$/.test(name));
		let changed = 0;
		for (const file of files) {
			const db = new DatabaseSync(join(data, file));
			for (const { name } of db.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[])
				if (/begun/.test(name)) changed += Number(db.prepare(`update "${name}" set at = at - 3600000`).run().changes);
			db.close();
		}
		assert.equal(changed, 1);
	});
	const { length } = it.service.asked;
	it.service.next.waits = Promise.resolve();
	go();
	await soon("the session goes", async () => (await below(it)) === 0);
	assert.ok(!it.service.asked.slice(length).includes("POST /v2/sandboxes"), "and no sandbox is made");
}));

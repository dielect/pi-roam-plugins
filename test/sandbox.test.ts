// The plugin's sandboxes in a real Pi Roam: `npm test`, against the stand-in; with `E2B_REAL=1` and a key
// against E2B itself, which costs a little of its credit. Everything it makes there is deleted.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, uuidv7, Workspace, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { Connection, piEnvDaemons, RemoteExecutionEnv, Things } from "@earendil-works/pi-roam/v1/server";
import { machineHome } from "@earendil-works/pi-roam/v1/server/environments";
import { AgentConversation, AgentKind, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Sandbox, Ways } from "../plugins/companion/contract.ts";
import { daemonOf } from "../plugins/companion/daemon.ts";
import { restingConnection } from "../plugins/companion/resting.ts";
import { E2B, E2BError, inSandbox, PACE, unanswered } from "../plugins/companion/e2b.ts";
import { standIn } from "./e2b.ts";

const real = process.env.E2B_REAL === "1", KEY = "test-key";
const plugin = fileURLToPath(new URL("../plugins/companion/", import.meta.url));
const asleep = async (e2b: E2B, sandbox: string) => {
	for (let tries = 0; tries < 160; tries += 1) {
		if ((await e2b.state(sandbox)) === "paused") return;
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	assert.fail("it does not sleep");
};

/** E2B's sandboxes for one machine of a test, and no others of the account. */
const listed = async (machine: string): Promise<string[]> => {
	const answer = await fetch(`https://api.e2b.app/v2/sandboxes?state=running,paused&metadata=${encodeURIComponent(new URLSearchParams({ machine }).toString())}`, { headers: { "X-API-KEY": process.env.E2B_API_KEY! } });
	return ((await answer.json()) as { sandboxID: string }[]).map(({ sandboxID }) => sandboxID);
};

test("a session's agent works in a sandbox, through a sleep, until it is deleted", { timeout: 55_000 }, async () => {
	const folder = await mkdtemp(join(tmpdir(), "roam-e2b-")), service = real ? undefined : await standIn(folder, KEY);
	if (service !== undefined) Object.assign(process.env, { E2B_API_KEY: KEY, E2B_API_URL: service.address });
	const e2b = new E2B(process.env.E2B_API_KEY!, process.env.E2B_API_URL);
	let last = Date.now(), machine = "";
	const took = (what: string) => {
		console.log(`${what}: ${Date.now() - last} ms`);
		last = Date.now();
	};
	const server = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	try {
		const me = await owner(server, context), pi = (await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context)) as WorkspaceId;
		const provider = await testModelProvider(server, { workspace: pi, by: me, script: [
			callAnswer("bash", { command: "uname -s; pwd; echo kept > note.txt; (sleep 600 & echo $! > pid) >/dev/null 2>&1" }), "one",
			callAnswer("bash", { command: "cat note.txt; kill -0 $(cat pid) && echo alive" }), "two",
			callAnswer("bash", { command: "echo cut-off >> cut; sleep 2; echo finished >> cut" }), "three",
			callAnswer("bash", { command: "sleep 3; cat cut" }), "four",
		] }, context);
		took("server");
		await (await server.client(me, context)).root(async (ctx) => {
			const make: any = withTicks(await ctx.get(Workspace, { workspace: pi }), "make");
			const { workspace } = await make.makeWorkspace({ kind: SessionWorkspace.name, name: "s", input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } } }, ctx);
			const inside: any = withTicks(await ctx.get(Workspace, { workspace }), "make");
			await assert.rejects(inside.makeThing({ kind: Sandbox.name, name: "沙盒", input: { size: "standard" } }, ctx), "nobody makes one by hand");
			// As a start does it.
			const thing: any = await server.host.root(async (root) => {
				const { thing } = await (await root.get(Things, {})).make({ kind: Sandbox.name, workspace, name: "沙盒", input: { size: "standard" }, by: { kind: "person", person: me.person } } as never, root);
				machine = thing as never;
				const agents = await root.get(ThingsList, { workspace, kind: AgentKind.name, from: "here" } as never) as any, agent = idOf(AgentKind, ((await until(agents.list, ({ rows }: any) => rows.length > 0, root)) as any).rows[0])!;
				await (withTicks(await root.get(AgentKind.contract, { workspace, thing: agent } as never), "configure") as any).moveLocation({ location: { machine: thing, folder: await machineHome(workspace, thing as never, root) } }, root);
				return thing;
			}, context);
			took("sandbox and session");
			const talk = await ctx.get(AgentConversation, { session: workspace, conversation: ROOT_MAIN }), { view }: any = withTicks(talk, "read");
			const ask = async (text: string, answer: string) => {
				await (withTicks(talk, "send") as any).submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
				const now: any = await until(view, (now: any) => JSON.stringify((now?.entries ?? []).filter(({ kind }: any) => kind === "pi.assistant").at(-1) ?? "").includes(`"${answer}"`), ctx);
				took(`answer ${answer}`);
				// What the last command gave alone: its own text says the words looked for too.
				return now.entries.filter(({ kind }: any) => kind === "pi.tool-result").at(-1).model[0].content.map(({ text }: any) => text ?? "").join("") as string;
			};
			const first = await ask("go", "one");
			assert.match(first, real ? /^Linux\n\// : /^(Darwin|Linux)\n\//);
			// Which one it is: E2B lists it with the machine's id.
			const all = service === undefined ? await listed(machine) : [...service.boxes.keys()];
			assert.equal(all.length, 1, "one machine is one sandbox");
			const sandbox = all[0]!;
			await assert.rejects(async () => (await ctx.get(Ways, { workspace, machine: thing })).wake(ctx), /not an agent working in this sandbox/, "a person gets no way in, nor does another's agent");
			await e2b.pause(sandbox);
			await asleep(e2b, sandbox);
			took("asleep");
			const second = await ask("again", "two");
			assert.equal(second.trim(), "kept\nalive", "its files are there, and what ran goes on");
			assert.equal(await e2b.state(sandbox), "running");
			if (service !== undefined) {
				service.cut.at = "cut-off";
				const third = await ask("cut", "three");
				console.log(third);
				for (const part of [/RESULT UNKNOWN/, /STILL BE RUNNING/, /pgrep/, /ask the person/]) assert.match(third, part);
				assert.equal((await ask("look", "four")).trim(), "cut-off\nfinished", "it did go on, and once");
			}
			await (withTicks(await ctx.get(Workspace, { workspace }), "move") as any).removeThing({ thing }, ctx);
			for (let tries = 0; tries < 40 && (await e2b.state(sandbox).catch((error) => error.status)) !== 404; tries += 1) await new Promise((resolve) => setTimeout(resolve, 250));
			await assert.rejects(e2b.state(sandbox), { status: 404 });
			took("deleted");
		}, context);
	} finally {
		if (real && machine !== "") for (const left of await listed(machine)) await e2b.remove(left);
		await server.close(context);
		await service?.close();
		await rm(folder, { recursive: true, force: true });
	}
});

test("it stays awake while a command runs, sleeps with nothing to do, and wakes for the next", { timeout: real ? 100_000 : 40_000 }, async () => {
	const folder = await mkdtemp(join(tmpdir(), "roam-e2b-")), service = real ? undefined : await standIn(folder, KEY), before = { ...PACE };
	Object.assign(PACE, real ? { idle: 20, letsGo: 10, again: 5, checks: 1 } : { idle: 4, letsGo: 2, again: 1, checks: 0.2 });
	const e2b = service === undefined ? new E2B(process.env.E2B_API_KEY!) : new E2B(KEY, service.address), { sandbox } = await e2b.create("base", { by: "pi-roam-companion" });
	const daemon = await daemonOf(piEnvDaemons().for({ platform: "linux", arch: "x64" })), wake = () => e2b.wake(sandbox);
	// The server's own connection, where folders are watched, and a session's, where its agent works.
	const { connection, stir } = restingConnection(Connection, wake, async () => daemon);
	const { connection: session } = restingConnection(Connection, async () => {
		const target = await wake();
		stir();
		return target;
	}, async () => daemon);
	try {
		const { home } = await connection.info(), env = new RemoteExecutionEnv({ connection, id: "t", cwd: home }), works = new RemoteExecutionEnv({ connection: session, id: "s", cwd: home });
		const run = async (command: string) => {
			let out = "";
			const done: any = await works.exec(command, { onOutput: (text: string) => void (out += text) } as never, context);
			assert.ok(done.ok, done.error?.message);
			return out.trim();
		};
		assert.equal(await run(`sleep ${real ? 28 : 7}; echo through`), "through", "longer than the sandbox would run by itself, without a word");
		// Somebody has a folder open all the while.
		let changes = 0;
		const watch: any = await env.watch([{ path: home }] as never, () => void (changes += 1), context);
		assert.ok(watch.ok, watch.error?.message);
		await asleep(e2b, sandbox);
		await new Promise((resolve) => setTimeout(resolve, 4000));
		assert.equal(await e2b.state(sandbox), "paused", "nothing wakes it by itself");
		assert.equal(await run("echo back"), "back");
		// It watches again, and hears of what happens there.
		for (let tries = 0; changes === 0 && tries < 40; tries += 1) await new Promise((resolve) => setTimeout(resolve, 100));
		const before = changes;
		await run("echo new > new.txt");
		for (let tries = 0; changes === before && tries < 40; tries += 1) await new Promise((resolve) => setTimeout(resolve, 100));
		assert.ok(before > 0 && changes > before, `${before} ${changes}`);
		await watch.value.stop(context);
		if (service !== undefined) assert.equal(service.asked.filter((one) => one === "files").length, 1, "pi-env is brought once");
	} finally {
		Object.assign(PACE, before);
		await Promise.all([connection.close(), session.close()]);
		await e2b.remove(sandbox);
		await service?.close();
		await rm(folder, { recursive: true, force: true });
	}
});

test("paused from outside, it wakes for a command and not without one; none is lost or run twice", { timeout: 55_000 }, async () => {
	const folder = await mkdtemp(join(tmpdir(), "roam-e2b-")), service = real ? undefined : await standIn(folder, KEY);
	const e2b = service === undefined ? new E2B(process.env.E2B_API_KEY!) : new E2B(KEY, service.address), { sandbox } = await e2b.create("base", { by: "pi-roam-companion" });
	const daemon = await daemonOf(piEnvDaemons().for({ platform: "linux", arch: "x64" })), wake = () => e2b.wake(sandbox);
	let starts = 0;
	const connection = new Connection({ transport: async (token, events, signal) => (starts += 1, inSandbox(await wake(), daemon, token, events, signal, wake)) });
	const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
	try {
		const { home } = await connection.info(), env = new RemoteExecutionEnv({ connection, id: "t", cwd: home });
		const run = async (command: string) => {
			let out = "";
			const done: any = await env.exec(command, { onOutput: (text: string) => void (out += text) } as never, context);
			assert.ok(done.ok, done.error?.message);
			return out.trim();
		};
		assert.equal(await run("echo ready"), "ready");
		// The moment after a pause, and while the old stream has not broken yet: again and again.
		for (const [at, ms] of [0, 0, 1500].entries()) {
			await e2b.pause(sandbox);
			await after(ms);
			assert.equal(await run("echo x >> once; wc -l < once | tr -d ' '"), String(at + 1), "run, and run once");
		}
		// In the middle of one that talks all the time.
		const numbers = Array.from({ length: 100 }, (_, at) => at + 1).join("\n");
		const talking = run("echo x >> twice; i=0; while [ $i -lt 100 ]; do i=$((i+1)); echo $i; sleep 0.05; done");
		await after(1500);
		await e2b.pause(sandbox);
		assert.equal(await talking, numbers, "every line, in order, once");
		assert.equal(await run("wc -l < twice | tr -d ' '"), "1");
		assert.equal(starts, 1, "all on the same pi-env");
		// Its own signs of life wake nothing.
		await e2b.pause(sandbox);
		await after(12_000);
		assert.equal(await e2b.state(sandbox), "paused");
		assert.equal(await run("echo back"), "back");
	} finally {
		await connection.close();
		await e2b.remove(sandbox);
		await service?.close();
		await rm(folder, { recursive: true, force: true });
	}
});

test("what an agent is told of a call cut off fits what was cut off", () => {
	const told = (op: string, error: unknown = new Error("fetch failed", { cause: { code: "ECONNRESET" } })) => unanswered(error, [{ op, at: 0 }], 5000);
	assert.match(told("exec"), /fetch failed \(ECONNRESET\)[^]*Sent at 1970-01-01T00:00:00Z, lost at 1970-01-01T00:00:05Z/);
	assert.match(told("pread"), /Nothing was changed[^]*do it again/);
	assert.doesNotMatch(told("pread"), /UNKNOWN/);
	assert.match(told("commit"), /UNKNOWN[^]*Read the file/);
	assert.doesNotMatch(told("commit"), /pgrep/);
	assert.match(told("exec", new E2BError("the sandbox can't be woken", 404, "")), /no longer exists/);
});

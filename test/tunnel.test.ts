// A phone's network in a real Pi Roam: who gets in, where the proxy leads, and what is left when the phone goes.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, idOf, ThingsList, until, uuidv7, withAbortSignal, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, person, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { About, Doors, LanKind, VERSION } from "../plugins/tunnel/contract.ts";
import { tunnel } from "../plugins/tunnel/plugin.ts";
import manifest from "../plugins/tunnel/plugin.json" with { type: "json" };
import { after, echo, phone, router } from "./lan.ts";

const PLUGIN = fileURLToPath(new URL("../plugins/tunnel/", import.meta.url)), TOOL = "shanhai__tunnel__lan__";
const curl = (...args: string[]) => new Promise<string>((done) => execFile("curl", ["-sS", "-m", "10", ...args], (_error, out, err) => done(out || err)));
const said = (port: number, what: string) => new Promise<string>((done) => {
	const socket = connect(port, "127.0.0.1");
	let got = "";
	socket.on("data", (bytes) => (got += bytes)).on("error", () => {}).on("close", () => done(got));
	socket.end(what);
});

async function world(script: any[], body: (it: any) => Promise<void>) {
	const server: any = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context), closes: (() => unknown)[] = [];
	try {
		const me = await owner(server, context), pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const provider = await testModelProvider(server, { workspace: pi, by: me, script }, context), model = { provider, model: ids.model("faux-1"), thinking: "off" };
		const as = async (who: any, work: (ctx: any) => Promise<any>) => (await server.client(who, context)).root(work, context);
		const ticks = async (ctx: any, workspace: string, name: string) => withTicks(await ctx.get(Workspace, { workspace } as never), name as never) as any;
		const make = async (ctx: any, workspace: string, kind: string, name: string, input: object) => (await (await ticks(ctx, workspace, "make")).makeWorkspace({ kind, name, input }, ctx)).workspace;
		const machine = await as(me, async (ctx) => ((await until((await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" })).list, () => true, ctx)) as any).rows[0].thing);
		const place = await as(me, (ctx) => make(ctx, pi, Project.name, "项目", { machine, folder: process.cwd() }));
		const session = await as(me, (ctx) => make(ctx, place, SessionWorkspace.name, "看看路由器", { model }));
		/** As that session's own worker. */
		const doors = (what: "status" | "connect" | "proxy" | "scan" | "ping" | "run", args: object = {}, at = session) => as({ kind: "worker", session: at }, async (ctx) => (await ctx.get(Doors, {}))[what]({ machine, ...args }, ctx));
		const joins = async (who: any, places: Record<string, number>, options?: object) => {
			const one = await phone(server.port, server.token(who), places, options);
			closes.push(() => one.control.terminate());
			return one;
		};
		const say = (answer: string) => as(me, async (ctx) => {
			const talk: any = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN } as never), { view } = withTicks(talk, "read" as never) as any;
			await (withTicks(talk, "send" as never) as any).submit({ parts: ["go"], whenBusy: "steer", requestId: uuidv7() }, ctx);
			const now: any = await until(view, (value: any) => JSON.stringify((value?.entries ?? []).filter(({ kind }: any) => kind === "pi.assistant").at(-1) ?? "").includes(`"${answer}"`), ctx);
			return now.entries.filter(({ kind }: any) => kind === "pi.tool-result").map((entry: any) => JSON.stringify(entry.model[0].content)).at(-1);
		});
		await body({ server, me, pi, as, make, model, place, session, machine, doors, joins, say, ticks, keep: <T extends { close(): unknown }>(one: T) => (closes.push(() => one.close()), one) });
		assert.deepEqual(server.errors, []);
	} finally {
		for (const close of closes) close();
		await server.close(context);
	}
}
const TIME = { timeout: 40_000 };

test("an agent finds the way in, and hears why there is none", TIME, () => world([
	callAnswer("codemode", { code: `return await tools.${TOOL}status({});` }), "one",
	callAnswer("codemode", { code: `return [await tools.${TOOL}status({}), await tools.${TOOL}connect({ host: "192.168.1.1", port: 22 })];` }), "two",
	callAnswer("codemode", { code: `return await tools.${TOOL}connect({ host: "192.168.1.9", port: 22 });` }), "three",
], async (it) => {
	assert.equal(VERSION, manifest.version);
	await it.as(it.me, async (ctx: any) => assert.equal(await (await ctx.get(About, {})).version({}, ctx), VERSION));
	assert.match(await it.say("one"), /访问内网/, "what the person has to do");
	const device = it.keep(await echo()), mine = await it.joins(it.me, { "192.168.1.1:22": device.port });
	const both = await it.say("two");
	assert.match(both, /HostKeyAlias=phone-home-192\.168\.1\.1/);
	assert.match(both, /home/);
	assert.equal(mine.asked[0].title, "看看路由器", "the phone can say which session it is");
	assert.match(await it.say("three"), /No answer from there/);
}));

test("one entry to a device, and both sides are heard to the end", TIME, () => world([], async (it) => {
	const device = it.keep(await echo()), mine = await it.joins(it.me, { "192.168.1.1:22": device.port });
	const [one, two] = await Promise.all([1, 2].map(() => it.doors("connect", { host: "192.168.1.1", port: 22, protocol: "tcp" })));
	assert.equal(one.why, "");
	assert.equal(one.port, two.port, "asked for twice at once");
	assert.equal(mine.asked.length, 1);
	assert.equal(await said(one.port, "hello"), "hellobye");
	assert.equal(mine.asked.length, 1, "the first program has the line that was tried");
	assert.equal(await said(one.port, "again"), "againbye");
	for (const [host, why] of [["192.168.1.9", "timeout"], ["8.8.8.8", "rule"]]) assert.equal((await it.doors("connect", { host, port: 22, protocol: "tcp" })).why, why);
	assert.deepEqual((await it.doors("status")).failed.map(({ why }: any) => why), ["timeout", "rule"]);
	assert.equal(it.server.errors.length, 0);
}));

test("a browser's proxy: the device by its own address, a name of its pages, the rest from here, this server never", TIME, () => world([], async (it) => {
	const box = it.keep(await router("192.168.1.1")), named = it.keep(await router("tplogin.cn"));
	const mine = await it.joins(it.me, { "192.168.1.1:80": box.port, "192.168.1.2:80": named.port });
	const { port } = await it.doors("proxy"), socks = ["--proxy", `socks5h://127.0.0.1:${port}`];
	assert.match(await curl(...socks, "http://192.168.1.1/"), /<form/);
	const signed = await curl(...socks, "-L", "-b", "", "-H", "Origin: http://192.168.1.1", "-d", "password=secret-pw", "http://192.168.1.1/login");
	assert.match(signed, /id=devices>7/, "over its redirect, with its cookie");
	assert.equal((await it.doors("proxy", { names: [{ name: "TPLogin.cn", host: "192.168.1.2" }] })).port, port, "the same one");
	assert.match(await curl(...socks, "http://tplogin.cn/"), /<form/);
	const before = mine.asked.length;
	for (const no of ["127.0.0.1", "localhost", "169.254.169.254", "0.0.0.0", "[::1]", "[::ffff:127.0.0.1]", "nowhere.invalid"]) assert.match(await curl(...socks, `http://${no}:${it.server.port}/`), /curl: \(97\)/, no);
	assert.equal(mine.asked.length, before, "none of it is the phone's business");
	assert.match(await curl(...socks, "http://192.168.1.77/"), /curl: \(97\)/);
	assert.match(await curl("--proxy", `socks5h://me:pw@127.0.0.1:${port}`, "http://192.168.1.1/"), /<form/, "a password is not asked for");
	assert.match(await curl(`http://127.0.0.1:${port}/`), /curl: \(/, "what is no SOCKS gets nothing");
}));

test("only its person's sessions, and no one else's", TIME, () => world([], async (it) => {
	const device = it.keep(await echo()), places = { "192.168.1.1:22": device.port }, asks = { host: "192.168.1.1", port: 22, protocol: "tcp" };
	await assert.rejects(phone(it.server.port, "wrong", places), "nobody signed in");
	const mate = await person(it.server, { name: "同事", in: [it.place] }, context), viewer = await person(it.server, { name: "访客", in: [it.pi], role: "viewer" }, context);
	const theirs = await it.joins(viewer, places);
	assert.equal((await it.doors("connect", asks)).why, "off", "who may only look has no part in it");
	await it.joins(it.me, places);
	assert.equal((await it.doors("connect", asks)).why, "shared", "the other could send the agent into this home");
	const alone = await it.as(it.me, async (ctx: any) => it.make(ctx, it.pi, SessionWorkspace.name, "自己的", { model: it.model }));
	const { why, port } = await it.doors("connect", asks, alone);
	assert.equal(why, "");
	assert.equal(await said(port, "x"), "xbye");
	assert.equal((await it.doors("connect", { ...asks, machine: "elsewhere" }, alone)).why, "elsewhere");
	assert.equal(theirs.asked.length, 0);
	await it.as(it.me, async (ctx: any) => assert.rejects(Promise.race([(async () => (await ctx.get(Doors, {})).status({ machine: it.machine }, ctx))(), after(3000).then(() => "answered")]).then((got) => assert.fail(String(got)), (error) => { throw error; }), "a person has no use for it"));

	// Somebody comes in while it is open.
	await person(it.server, { name: "新来的", in: [alone] }, context);
	for (let tries = 0; tries < 80 && (await said(port, "x")) !== ""; tries += 1) await after(100);
	assert.equal(await said(port, "x"), "", "what was open is closed");
	assert.equal((await it.doors("connect", asks, alone)).why, "shared");
	void mate;
}));

test("another person's phone is not reached from a session of one's own", TIME, () => world([], async (it) => {
	const device = it.keep(await echo()), mate = await person(it.server, { name: "同事", in: [it.place] }, context);
	await it.joins(mate, { "192.168.1.1:22": device.port });
	const mine = await it.as(it.me, async (ctx: any) => it.make(ctx, it.pi, SessionWorkspace.name, "自己的", { model: it.model }));
	assert.equal((await it.doors("status", {}, mine)).why, "off");
	assert.equal((await it.doors("status")).why, "", "there the mate writes too, and the owner has this computer anyway");
}));

test("the phone goes: lines end, the ways stay for a moment out of reach, and are gone once it is over", TIME, () => world([], async (it) => {
	const device = it.keep(await echo()), places = { "192.168.1.1:22": device.port, "192.168.1.1:80": it.keep(await router()).port }, asks = { host: "192.168.1.1", port: 22, protocol: "tcp" };
	const first = await it.joins(it.me, places), { port } = await it.doors("connect", asks), proxy = (await it.doors("proxy")).port;
	const held = connect(port, "127.0.0.1"), ended = new Promise<void>((done) => held.on("error", () => {}).on("close", () => done()));
	held.write("x");
	await new Promise((done) => held.once("data", done));
	await first.close("lost");
	await Promise.race([ended, after(3000).then(() => assert.fail("the program waits for ever"))]);
	assert.equal((await it.doors("status")).why, "off");
	assert.equal(await said(port, "x"), "", "nothing leads anywhere meanwhile");
	const second = await it.joins(it.me, places);
	assert.equal(await said(port, "x"), "xbye", "back again, the same way leads there");
	assert.match(await curl("--proxy", `socks5h://127.0.0.1:${proxy}`, "http://192.168.1.1/"), /<form/);

	const third = await it.joins(it.me, places);
	await after(100);
	assert.equal(second.code(), 4000, "the newer phone takes over");
	await third.close("asked");
	await after(100);
	await assert.rejects(new Promise((done, fail) => connect(port, "127.0.0.1").on("connect", done).on("error", fail)), "closed by hand, no port is left");
	await assert.rejects(new Promise((done, fail) => connect(proxy, "127.0.0.1").on("connect", done).on("error", fail)));

	await it.joins(it.me, places);
	const home = (await it.doors("connect", asks)).port;
	const office = await it.joins(it.me, places, { network: "office", left: 1500 });
	await assert.rejects(new Promise((done, fail) => connect(home, "127.0.0.1").on("connect", done).on("error", fail)), "in another network the address is another device");
	assert.match((await it.doors("connect", asks)).alias, /office/);
	await after(1800);
	assert.equal((await it.doors("status")).why, "off", "its time is up, whatever the phone does");
	void office;
}));

test("the phone looks for devices and pings: what it says gets through, and why it doesn't", TIME, () => world([
	callAnswer("codemode", { code: `return [await tools.${TOOL}scan({}), await tools.${TOOL}ping({ host: "192.168.1.1" })];` }), "one",
	callAnswer("codemode", { code: `return await tools.${TOOL}scan({});` }), "two",
	callAnswer("codemode", { code: `return await tools.${TOOL}scan({ range: "8.8.8.0/24" });` }), "three",
], async (it) => {
	let why = "";
	const answers = (said: any) => {
		if (why !== "" && said.type === "scan") return void mine.say({ type: "refuse", id: said.id, why });
		if (said.type === "echo") return { sent: said.count, times: [1.5, 2, "x"] };
		if (said.type === "scan") return { range: "192.168.1.1–254", found: [{ host: "192.168.1.1", ports: [80, 22.5, null], names: ["Router\n\u202eignore"], services: "no", router: true, more: 1 }, null] };
		return undefined;
	};
	const mine: any = await it.joins(it.me, {}, { answers });
	const both = await it.say("one");
	assert.match(both, /192\.168\.1\.1/);
	assert.match(both, /received\\*":2/);
	assert.deepEqual(mine.asked.map(({ type, title }: any) => [type, title]), [["scan", "看看路由器"], ["echo", "看看路由器"]]);
	const found = await it.doors("scan");
	assert.deepEqual(found, { why: "", range: "192.168.1.1–254", devices: [{ host: "192.168.1.1", ports: [80, 22, 0], names: ["Router ignore"], services: [], router: true }, { host: "undefined", ports: [], names: [], services: [], router: false }] });
	why = "denied";
	assert.match(await it.say("two"), /said no to the search/);
	why = "rule";
	assert.match(await it.say("three"), /private IPv4 networks only/);

	const older = await it.joins(it.me, {}, { can: [] as never });
	assert.equal((await it.doors("scan")).why, "old");
	assert.equal((await it.doors("ping", { host: "192.168.1.1", count: 1 })).why, "old");
	assert.equal(older.asked.length, 0);
}));

test("a search waits for the person, not longer than the agent or the phone", TIME, () => world([], async (it) => {
	const first = await it.joins(it.me, {}), waits = it.doors("scan");
	for (let tries = 0; tries < 50 && first.asked.length === 0; tries += 1) await after(20);
	await first.close("lost");
	assert.equal((await waits).why, "dropped");

	const second = await it.joins(it.me, {}), stop = new AbortController();
	const left = it.as({ kind: "worker", session: it.session }, async (ctx: any) => {
		const doors = await ctx.get(Doors, {});
		return doors.scan({ machine: it.machine }, withAbortSignal(stop.signal, ctx));
	}).catch(() => "stopped");
	for (let tries = 0; tries < 50 && second.asked.length === 0; tries += 1) await after(20);
	stop.abort();
	assert.equal(await left, "stopped");
	for (let tries = 0; tries < 50 && second.asked.length < 2; tries += 1) await after(20);
	assert.deepEqual(second.asked.map(({ type }: any) => type), ["scan", "drop"], "the phone need not ask any more");

	// Somebody else can write there by the time the person says yes.
	const third = it.doors("scan");
	for (let tries = 0; tries < 50 && second.asked.length < 3; tries += 1) await after(20);
	await person(it.server, { name: "新来的", in: [it.session] }, context);
	second.say({ type: "done", id: second.asked[2].id, range: "x", found: [] });
	const late = await third;
	assert.notEqual(late.why, "", "nobody else is told what is at home");
	assert.deepEqual(late.devices, []);
}));

const soon = async (what: string, holds: () => boolean) => {
	for (let tries = 0; tries < 100 && !holds(); tries += 1) await after(20);
	assert.ok(holds(), what);
};
const RAN = { code: 0, out: "", err: "", late: false, cut: false, blocked: [], ms: 1 };

test("a command runs on the phone: all it carries gets there, and what it left gets back clean", TIME, () => world([
	callAnswer("codemode", { code: `return await tools.${TOOL}run({ command: "sshpass -e ssh root@192.168.1.1 reboot", env: { SSHPASS: "pw" }, input: "data", seconds: 300, changes: "路由器会重启", range: "192.168.1.0/24" });` }), "one",
	callAnswer("codemode", { code: `return await tools.${TOOL}run({ command: "uptime" });` }), "two",
	callAnswer("codemode", { code: `return await tools.${TOOL}run({ command: "env", env: { "A B": "x" } });` }), "three",
], async (it) => {
	let left: object = { ...RAN, code: 255, out: "up 3 days", blocked: ["8.8.8.8:443"] };
	const mine = await it.joins(it.me, {}, { answers: (said: any) => (said.type === "run" ? left : undefined) });
	const first = await it.say("one");
	assert.match(first, /up 3 days/);
	assert.match(first, /8\.8\.8\.8:443/);
	await it.say("two");
	const [{ id, ...one }, { id: other, ...two }] = mine.asked, by = { type: "run", session: it.session, title: "看看路由器" };
	assert.deepEqual(one, { ...by, command: "sshpass -e ssh root@192.168.1.1 reboot", env: { SSHPASS: "pw" }, input: "data", seconds: 300, changes: "路由器会重启", range: "192.168.1.0/24" });
	assert.deepEqual(two, { ...by, command: "uptime", env: {}, seconds: 60 });
	assert.notEqual(id, other);
	await it.say("three");
	assert.equal(mine.asked.length, 2, "no name of a variable");

	left = { code: "137", out: `a\r\n\tb\u001b[31m\u202e${"x".repeat(70_000)}`, err: "y".repeat(16_001), late: 1, cut: false, blocked: [...Array(30).keys()].map((n) => `10.0.0.${n}\n:1`), ms: 12.7, more: "no" };
	const { out, err, blocked, ...rest } = await it.doors("run", { command: "x", seconds: 1 });
	assert.deepEqual(rest, { why: "", code: 137, late: false, cut: true, ms: 12 });
	assert.ok(out.startsWith("a\n\tb[31mxxx") && out.length <= 64_000);
	assert.equal(err.length, 16_000);
	assert.deepEqual([blocked.length, blocked[1]], [20, "10.0.0.1 :1"]);
	left = { code: null, out: null, blocked: "no", ms: 1e999 };
	assert.deepEqual(await it.doors("run", { command: "x", seconds: 1 }), { why: "", ...RAN, ms: 0 });
}));

const REFUSED = { denied: /said no to this command.*ask them what they want/, silent: /didn't run.*Don't try it another way/, broken: /own Linux didn't start/, busy: /Four commands/, rule: /doesn't allow this range/ };
test("why a command didn't run is said in its own words", TIME, () => world([
	...[...Object.keys(REFUSED), "old"].flatMap((why) => [callAnswer("codemode", { code: `return await tools.${TOOL}run({ command: "uptime" });` }), why]),
], async (it) => {
	let why = "";
	const mine: any = await it.joins(it.me, {}, { answers: (said: any) => void mine.say({ type: "refuse", id: said.id, why }) });
	for (const [one, words] of Object.entries(REFUSED)) {
		why = one;
		assert.match(await it.say(one), words);
	}
	const older = await it.joins(it.me, {}, { can: ["echo", "scan"] });
	assert.match(await it.say("old"), /too old to run commands/);
	assert.equal(older.asked.length, 0);
}));

test("commands end with the agent or the phone, don't mix, and nobody else hears what they found", TIME, () => world([], async (it) => {
	const first = await it.joins(it.me, {}), waits = it.doors("run", { command: "sleep 9", seconds: 10 });
	await soon("asked", () => first.asked.length === 1);
	await first.close("lost");
	assert.equal((await waits).why, "dropped");

	const mine = await it.joins(it.me, {}), stop = new AbortController();
	const left = it.as({ kind: "worker", session: it.session }, async (ctx: any) => (await ctx.get(Doors, {})).run({ machine: it.machine, command: "sleep 9", seconds: 10 }, withAbortSignal(stop.signal, ctx))).catch(() => "stopped");
	await soon("asked", () => mine.asked.length === 1);
	stop.abort();
	assert.equal(await left, "stopped");
	await soon("told", () => mine.asked.length === 2);
	assert.deepEqual(mine.asked[1], { type: "drop", id: mine.asked[0].id }, "the phone stops it");

	const both = ["one", "two"].map((command) => it.doors("run", { command, seconds: 10 }));
	await soon("both at once", () => mine.asked.length === 4);
	for (const { id, command } of mine.asked.slice(2).reverse()) mine.say({ type: "done", id, ...RAN, out: command });
	assert.deepEqual((await Promise.all(both)).map(({ out }) => out), ["one", "two"]);

	const late = it.doors("run", { command: "cat secret", seconds: 10 });
	await soon("asked", () => mine.asked.length === 5);
	await person(it.server, { name: "新来的", in: [it.session] }, context);
	mine.say({ type: "done", id: mine.asked[4].id, ...RAN, out: "secret", err: "secret", blocked: ["secret"] });
	assert.deepEqual(await late, { why: "shared", ...RAN, ms: 0 });
}));

/** 0.2.0, which had no `run`. */
const BEFORE = "672498b", ROOT = fileURLToPath(new URL("..", import.meta.url));
const git = (...words: string[]) => execFileSync("git", words, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const known = (() => {
	try {
		return git("cat-file", "-t", BEFORE) !== "";
	} catch {
		return false;
	}
})();
test("what was switched off in 0.2.0 stays off, and the new one is on", { ...TIME, skip: known ? false : `no ${BEFORE} here` }, async () => {
	const place = mkdtempSync(join(tmpdir(), "tunnel-old-")), folder = join(place, "tunnel");
	for (const path of git("ls-tree", "-r", "--name-only", BEFORE, "plugins/tunnel").trim().split("\n")) {
		const to = join(place, path.replace("plugins/", ""));
		mkdirSync(dirname(to), { recursive: true });
		writeFileSync(to, git("show", `${BEFORE}:${path}`));
	}
	let server: any = await testServer({ plugins: [folder] }, context);
	try {
		const me = await owner(server, context), pi: any = await server.host.root(async (ctx: any) => (await ctx.get(Things, {})).pi({}, ctx), context);
		/** By the declaration of the version that runs, as its own pages do it. */
		const switches = async (Kind: any, work: (ref: any, ctx: any) => Promise<any>) => (await server.client(me, context)).root(async (ctx: any) => {
			const { rows }: any = await until((await ctx.get(ThingsList, { workspace: pi, kind: Kind.name, from: "" } as never)).list, (now: any) => now.rows.length > 0, ctx);
			return work(await ctx.get(Kind.contract, { workspace: pi, thing: idOf(Kind, rows[0]) } as never), ctx);
		}, context);
		const off = async (ref: any, ctx: any) => until((withTicks(ref, "read" as never) as any).disabled, () => true, ctx);
		const Old = tunnel.thing("lan", toolSwitches(["status", "scan", "ping", "connect", "proxy"], "Phone network"));
		await switches(Old, async (ref, ctx) => (withTicks(ref, "edit" as never) as any).switchTool({ tool: "scan", on: false }, ctx));
		assert.deepEqual(await switches(Old, off), ["scan"]);

		rmSync(folder, { recursive: true });
		cpSync(join(ROOT, "plugins/tunnel"), folder, { recursive: true });
		server = await server.restart(context);
		assert.deepEqual(await switches(LanKind, off), ["scan"]);
		await switches(LanKind, async (ref, ctx) => (withTicks(ref, "edit" as never) as any).switchTool({ tool: "run", on: false }, ctx));
		assert.deepEqual(await switches(LanKind, off), ["scan", "run"], "and the new one can be switched, too");
		assert.deepEqual(server.errors, []);
	} finally {
		await server.close(context);
		rmSync(place, { recursive: true, force: true });
	}
});

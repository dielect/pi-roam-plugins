// A phone's network in a real Pi Roam: who gets in, where the proxy leads, and what is left when the phone goes.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { connect } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, ThingsList, until, uuidv7, withAbortSignal, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, ids, owner, person, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import { About, Doors, VERSION } from "../plugins/tunnel/contract.ts";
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
		const doors = (what: "status" | "connect" | "proxy" | "scan" | "ping", args: object = {}, at = session) => as({ kind: "worker", session: at }, async (ctx) => (await ctx.get(Doors, {}))[what]({ machine, ...args }, ctx));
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

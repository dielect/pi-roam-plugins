// An app of before 1.2 goes on with this plugin: it has all it knows of a mini app, and never hears of what it can't do.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, PI_WORKSPACE, until, withTicks, Workspace } from "@earendil-works/pi-roam/v1";
import { owner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { LiveApp, LiveApp3, type Net } from "../plugins/miniapps/live.ts";

const PLUGIN = fileURLToPath(new URL("../plugins/miniapps", import.meta.url));
const http = { url: "https://a.example/x", secret: "钥匙" }, lamp = { title: "灯", method: "POST", url: "https://a.example/lamp", params: { on: "bool" } } as const;
const net: Net = { sources: { http, live: { url: "wss://a.example/x", send: "{secret}", secret: { name: "钥匙" } }, temp: { url: "mqtt://192.168.1.5/temp", secret: { name: "密码", user: "me" } } }, commands: { lamp, other: { title: "另一盏", method: "SEND", url: "udp://192.168.1.9:9", text: "{on}", params: { on: "bool" } } } };
const definition = { source: "struct ContentView: View { var body: some View { Text(\"甲\") } }", title: "甲", icon: "star", survey: { shared: [], sources: [], types: {} } };

test("an older app has the HTTP of it, and can write and allow as before", { timeout: 60_000 }, async () => {
	const server: any = await testServer({ plugins: [PLUGIN] }, context);
	try {
		const me = await owner(server, context);
		await (await server.client(me, context)).root(async (ctx: any) => {
			const pi: any = withTicks(await ctx.get(Workspace, { workspace: PI_WORKSPACE } as never), "make" as never);
			const { thing } = await pi.makeThing({ kind: LiveApp.name, name: "甲", input: {} }, ctx);
			const held = async (kind: any) => { const ref: any = await ctx.get(kind.contract, { workspace: PI_WORKSPACE, thing } as never); await until(ref.state, (state: any) => state.kind === "live" || state.kind === "failed", ctx); assert.equal(ref.state.value.kind, "live"); return { read: withTicks(ref, "read" as never) as any, write: withTicks(ref, "write" as never) as any }; };
			const now = await held(LiveApp), old = await held(LiveApp3);
			await now.write.writeVersion({ ...definition, net }, ctx);
			const all: any = await until(now.read.links, (links: any) => links?.asks.length === 4, ctx), some: any = await until(old.read.links, (links: any) => links?.asks.length > 0, ctx);
			assert.deepEqual(all.net, net);
			assert.deepEqual([some.net, some.asks.map(({ origin }: any) => origin)], [{ sources: { http }, commands: { lamp } }, ["https://a.example"]]);
			assert.deepEqual((await old.read.readAll(ctx)).net, some.net);
			assert.deepEqual((await now.read.readAll(ctx)).net, net);

			await old.write.allow({ origin: "https://a.example", print: some.asks[0].print, careful: [] }, ctx);
			const after: any = await until(now.read.links, (links: any) => links.asks.some(({ allowed }: any) => allowed), ctx);
			assert.deepEqual(after.asks.filter(({ allowed }: any) => allowed).map(({ origin }: any) => origin), ["https://a.example"], "nobody allowed what they didn't see");
			assert.equal((await old.write.writeVersion({ ...definition, net: { sources: { http } } }, ctx)).version, 2);
		}, context);
	} finally {
		await server.close(context);
	}
});

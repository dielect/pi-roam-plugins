// What a mini app asks of the network: nothing goes out before a person allowed just that, and nowhere else.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asked, filled, near, send, wrongs } from "../plugins/miniapps/net.ts";
import type { Command, Net } from "../plugins/miniapps/live.ts";
import { device, HERE } from "./device.ts";

test("an author is told what is wrong with an address", () => {
	const of = (url: string, more: object = {}) => wrongs({ sources: { a: { url, ...more } } } as Net, ["a"]).join("\n");
	assert.equal(of("https://api.example.com/v1?city=1"), "");
	assert.equal(of("http://192.168.1.4:8123/api/states"), "");
	for (const url of ["http://localhost:3000", "http://127.0.0.1", "http://2130706433", "http://0x7f.1", "http://[::1]:80", "http://[::ffff:127.0.0.1]", "http://169.254.169.254/latest", "http://metadata.google.internal", "http://a.localhost."]) assert.match(of(`${url}/x`), /this server itself/, url);
	for (const url of ["ftp://a.example", "https://{host}/x", "https://me:pw@a.example"]) assert.notEqual(of(url), "", url);
	assert.match(of("https://a.example/x?api_key=abcdef123"), /a key is never written/);
	assert.match(of("https://a.example", { headers: { Authorization: "x" } }), /not yours/);
	assert.match(wrongs({ sources: { a: { url: "https://a.example" } } } as Net, []).join(), /receive\/a/);
	assert.match(wrongs({ commands: { open: { title: "开门锁", method: "POST", url: "https://a.example" } } } as Net, []).join(), /careful/);
});

test("a command goes only with what its params say", () => {
	const one: Command = { title: "灯", method: "POST", url: "http://a.lan/{room}/set", params: { room: ["sofa", "bed"], level: { min: 0, max: 100 }, note: "text" } };
	assert.deepEqual(filled("x", one, { room: "bed", level: 3, note: "a/b" }), { url: "http://a.lan/bed/set", body: '{"level":3,"note":"a/b"}', type: "application/json" });
	for (const wrong of [{ room: "attic", level: 3, note: "" }, { room: "bed", level: 101, note: "" }, { room: "bed", level: 3 }, { room: "bed", level: 3, note: "", more: 1 }]) assert.throws(() => filled("x", one, wrong));
	const free: Command = { title: "x", method: "GET", url: "https://a.example/{id}", params: { id: "text", q: "text" } };
	assert.equal(filled("x", free, { id: "../a?b", q: "c&d" }).url, "https://a.example/..%2Fa%3Fb?q=c%26d");
	assert.throws(() => filled("x", free, { id: "..", q: "" }));
});

test("what was allowed is asked again once anything of it is another", async () => {
	const net = (every: number): Net => ({ sources: { a: { url: "https://a.example/x", every, secret: "钥匙" }, b: { url: "https://b.example/x" } } });
	const [first] = asked(net(5), {}, {}, {}), allowed = { "https://a.example": { print: first!.print, near: false, careful: [] } }, tokens = { "https://a.example 钥匙": "t" };
	assert.deepEqual(asked(net(5), {}, allowed, tokens).map((one) => one.allowed), [true, false]);
	assert.equal(asked(net(5), {}, allowed, {})[0]!.allowed, false, "its secret is gone");
	assert.equal(asked(net(6), {}, allowed, tokens)[0]!.allowed, false, "it reads more often");
	assert.equal(asked(net(5), { "https://a.example": true }, allowed, tokens)[0]!.allowed, false, "it lies in the network now");
	assert.deepEqual([await near("http://192.168.1.2"), await near("http://nas.local"), await near("http://8.8.8.8")], [true, true, false]);
});

test("a request stays on its site, and is signed only there", { skip: HERE === undefined && "this computer is in no network", timeout: 20_000 }, async () => {
	const seen: string[] = [], other = await device(({ url }) => { seen.push(`other ${url}`); return { text: "secret of the other" }; });
	const one = await device(({ url, headers, method }) => {
		seen.push(`${method} ${url} ${headers.authorization ?? headers["x-key"] ?? ""}`);
		if (url === "/away") return { status: 302, headers: { location: `http://${HERE}:${other.port}/x` } };
		if (url === "/moved") return { status: 302, headers: { location: "/x" } };
		if (url === "/large") return { text: "x".repeat(1024 * 1024 + 1) };
		return url === "/no" ? { status: 401 } : { text: "好" };
	}), to = `http://${HERE}:${one.port}`, all = { method: "GET", near: true, secret: "k", value: "v" };
	try {
		assert.equal(await send({ ...all, url: `${to}/moved` }), "好");
		await assert.rejects(send({ ...all, url: `${to}/away` }), /另一个网站/);
		await assert.rejects(send({ ...all, url: `${to}/large` }), /1 MB/);
		await assert.rejects(send({ ...all, url: `${to}/no` }), /密钥（401）/);
		await assert.rejects(send({ ...all, near: false, url: `${to}/x` }), /需要重新同意/);
		await assert.rejects(send({ ...all, url: `http://localhost:${one.port}/x` }), /服务器自己/);
		await assert.rejects(send({ ...all, method: "POST", url: `${to}/moved` }), /302/);
		await send({ ...all, url: `${to}/x`, secret: { name: "k", header: "x-key", prefix: "K " } });
		assert.deepEqual(seen, ["GET /moved Bearer v", "GET /x Bearer v", "GET /away Bearer v", "GET /large Bearer v", "GET /no Bearer v", "POST /moved Bearer v", "GET /x K v"]);
	} finally { await one.close(); await other.close(); }
});

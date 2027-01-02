// What a mini app asks of the network: the phone asks for it, and only once a person allowed just that.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asked, near, originOf, wrongs } from "../plugins/miniapps/net.ts";
import { MAKING } from "../plugins/miniapps/instructions.ts";
import type { Net } from "../plugins/miniapps/live.ts";

test("an author is told what is wrong with an address", () => {
	const of = (url: string, more: object = {}) => wrongs({ sources: { a: { url, ...more } } } as Net, ["a"], []).join("\n");
	for (const url of ["https://api.example.com/v1?city=1", "http://192.168.1.4:8123/api/states", "http://nas.local/x"]) assert.equal(of(url), "", url);
	for (const url of ["http://localhost:3000", "http://127.0.0.1", "http://2130706433", "http://0x7f.1", "http://[::1]:80", "http://[::ffff:127.0.0.1]", "http://a.localhost."]) assert.match(of(`${url}/x`), /the phone itself/, url);
	for (const url of ["ftp://a.example", "https://{host}/x", "https://me:pw@a.example"]) assert.notEqual(of(url), "", url);
	const chapter = (kept: string[]) => wrongs({ sources: { a: { url: "https://a.example/{book}/{chapter}.txt" } } }, ["a"], [], kept).join("\n");
	assert.equal(chapter(["book", "chapter"]), "");
	assert.match(chapter(["book"]), /\{chapter\} is no @Shared or @Local/);
	assert.match(of("https://a.example/x?api_key=abcdef123"), /a key is never written/);
	assert.match(of("https://a.example", { headers: { Authorization: "x" } }), /not yours/);
	assert.match(wrongs({ sources: { a: { url: "https://a.example" } } } as Net, [], []).join(), /nothing reads it/);
	assert.match(wrongs({ commands: { open: { title: "开门锁", method: "POST", url: "https://a.example" } } } as Net, [], []).join(), /careful/);
});

test("what was allowed is asked again once anything of it is another", () => {
	const net = (every: number): Net => ({ sources: { a: { url: "https://a.example/x", every, secret: "钥匙" }, b: { url: "http://192.168.1.2/x" } } });
	const [first, second] = asked(net(5), {}), allowed = { "https://a.example": { print: first!.print, careful: [] } };
	assert.deepEqual([first!.secrets, first!.near, second!.near], [["钥匙"], false, true]);
	assert.deepEqual(asked(net(5), allowed).map((one) => one.allowed), [true, false]);
	assert.equal(asked(net(6), allowed)[0]!.allowed, false, "it reads more often");
	assert.deepEqual([near("http://192.168.1.2"), near("http://nas.local"), near("http://8.8.8.8")], [true, true, false]);
});

const source = (url: string, more: object = {}) => wrongs({ sources: { a: { url, ...more } } } as Net, ["a"], [], ["room"]).join("\n");
const command = (url: string, more: object = {}) => wrongs({ commands: { a: { title: "灯", method: "SEND", url, ...more } } } as Net, [], []).join("\n");

test("WebSocket, MQTT and UDP have addresses, too, and the same is wrong with them", () => {
	for (const [url, more] of [["wss://a.example/live?room={room}", {}], ["ws://192.168.1.5:8123/api/websocket", { send: ["{\"type\":\"auth\",\"access_token\":\"{secret}\"}"], secret: "钥匙" }], ["mqtt://192.168.1.5/home/{room}/temp", { secret: { name: "密码", user: "me" } }], ["mqtts://a.example:8884/%E5%AE%A2%E5%8E%85", {}], ["udp://192.168.1.9:9999", { send: "status", every: 10 }], ["udp://[fd00::1]:9999", { send: "status" }]] as const) assert.equal(source(url, more), "", url);
	for (const url of ["ws://localhost:1", "ws://127.0.0.1", "mqtt://2130706433/a", "mqtt://0x7f.1:1883/a", "mqtt://LOCALHOST/a", "mqtt://[::1]/a", "udp://127.1:9", "udp://0.0.0.0:9"]) assert.match(source(url, { send: "x" }), /the phone itself/, url);
	for (const url of ["ws://{room}/x", "mqtt://me:pw@a.example/x", "udp://{room}:9"]) assert.match(source(url), /written out, without a name or password/, url);
	for (const url of ["mqtt:a/b", "mqtt:///a", "mqtt://a b/c", "udp://h:99999", "coap://a.example"]) assert.match(source(url), /a whole address/, url);
	assert.match(source("ws://a.example/x?token=abcdef123"), /a key is never written/);
	assert.match(source("ws://a.example/x#y"), /no #/);
	assert.match(source("mqtt://a.example/{kitchen}"), /\{kitchen\} is no @Shared or @Local/);
	assert.match(source("ws://a.example", { headers: { Cookie: "x" } }), /not yours/);
	assert.match(source("mqtt://a.example/x", { headers: { A: "x" } }), /only HTTP and WebSocket/);
});

test("a topic is one, and a UDP device is one", () => {
	for (const url of ["mqtt://a.example", "mqtt://a.example/", "mqtt://a.example/a?b", "mqtt://a.example/%zz"]) assert.match(source(url), /is the topic/, url);
	for (const url of ["mqtt://a.example/a/+", "mqtt://a.example/a/%23", "mqtt://a.example/a/#"]) assert.match(source(url), /without \+ or #/, url);
	assert.match(source("udp://192.168.1.9", { send: "x" }), /needs its port/);
	assert.match(source("udp://192.168.1.9:9/x", { send: "x" }), /only a host and a port; what is sent goes into `send`/);
	assert.match(command("udp://192.168.1.9:9/x", { text: "x" }), /goes into `text`/);
	for (const host of ["192.168.1.255", "192.168.511", "255.255.255.255", "224.0.0.251", "239.255.255.250", "[ff02::1]"]) assert.match(source(`udp://${host}:9`, { send: "x" }), /a whole network at once/, host);
});

test("each way has what it needs, and nothing of the others", () => {
	for (const url of ["ws://a.example", "mqtt://a.example/x"]) assert.match(source(url, { every: 5 }), /heard as it comes/, url);
	assert.match(source("udp://a.example:9"), /asked with is missing/);
	assert.match(source("mqtt://a.example/x", { send: "x" }), /subscribed to its topic by itself/);
	assert.match(source("https://a.example", { send: "x" }), /by HTTP is sent nothing/);
	assert.match(command("https://a.example"), /SEND is for ws/);
	assert.match(command("https://a.example", { method: "POST", text: "x" }), /by HTTP its params go into/);
	for (const url of ["ws://a.example", "mqtt://a.example/x", "udp://a.example:9"]) {
		assert.match(command(url, { method: "POST", text: "x" }), /it is "SEND"/, url);
		assert.match(command(url, { body: "json", text: "x" }), /that is HTTP's/, url);
		assert.match(command(url), /what it sends is missing/, url);
		assert.equal(command(url, { params: { on: "bool" } }), "", "its params as JSON");
	}
	assert.match(command("mqtt://a.example/{room}", { params: { room: "text" } }), /what it sends is missing/, "they are all in its topic");
	assert.match(command("mqtt://a.example/x", { text: "x", send: "y" }), /only a WebSocket is told something before/);
	assert.match(command("ws://a.example", { text: "x", send: "{on}", params: { on: "bool" } }), /on is nowhere[^]*only \{secret\} is filled in there/);
});

test("a message has only what it says it has, and is JSON where it looks like it", () => {
	const mqtt = "mqtt://a.example/x";
	assert.equal(command(mqtt, { text: '{"on":{on},"name":"{name}"}', params: { on: "bool", name: "text" } }), "");
	assert.equal(command(mqtt, { text: "{state}", params: { state: ["ON", "OFF"] } }), "");
	assert.match(command(mqtt, { text: "{state}" }), /\{state\} is not in its `params`/);
	assert.match(command(mqtt, { text: "x", params: { on: "bool" } }), /on is nowhere in its `text` or `url`/);
	assert.match(command(mqtt, { text: '{"name":{name}}', params: { name: "text" } }), /no JSON; one that is a text stands in quotes/);
	assert.match(command(mqtt, { text: "{a-b}{secret}", params: { secret: "text", "a-b": "text" } }), /secret can't be filled in[^]*a-b can't be filled in/);
	assert.match(command(mqtt, { text: '{"password":"hunter2hunter2"}' }), /a key is never written here/);
});

test("a key goes in one place", () => {
	assert.match(source("ws://a.example", { send: "{secret}" }), /\{secret\} needs `secret`/);
	assert.match(source("ws://a.example", { send: "{secret}", secret: { name: "k", query: "q" } }), /not both/);
	assert.equal(source("ws://a.example", { secret: { name: "k", query: "q" } }), "");
	assert.match(source("ws://a.example", { secret: { name: "k", user: "me" } }), /`user` is for mqtt/);
	assert.match(source("mqtt://a.example/x", { secret: { name: "k", header: "X" } }), /the key is the password/);
	assert.match(command("mqtt://a.example/x", { text: "{secret}", secret: "k" }), /\{secret\} is not for MQTT/);
	assert.match(source("udp://a.example:9", { send: "x", secret: "k" }), /no place for a key but \{secret\}/);
	assert.equal(source("udp://a.example:9", { send: "x {secret}", secret: "k" }), "");
});

test("harm is seen in a topic and in a message, too", () => {
	assert.match(command("mqtt://a.example/home/%E9%97%A8%E9%94%81", { text: "x" }), /can do harm/);
	assert.match(command("udp://a.example:9", { text: "unlock" }), /can do harm/);
	assert.equal(command("udp://a.example:9", { text: "unlock", careful: true }), "");
});

test("one address is one, however it is written", () => {
	for (const [url, origin] of [["mqtt://Nas.Local/a", "mqtt://nas.local:1883"], ["mqtts://a.example/a", "mqtts://a.example:8883"], ["mqtt://192.168.1.5:80/a/b", "mqtt://192.168.1.5:80"], ["UDP://3232235786:0099", "udp://192.168.1.10:99"], ["udp://[FD00::1]:9", "udp://[fd00::1]:9"], ["wss://A.example:443/x?{y}", "wss://a.example"], ["ws://a.example:8123/x", "ws://a.example:8123"], ["https://a.example/{x}", "https://a.example"]] as const) assert.equal(originOf(url), origin);
	assert.deepEqual([near("mqtt://192.168.1.5:1883"), near("udp://plug.local:9"), near("mqtt://a.example:1883"), near("wss://a.example")], [true, true, false, false]);
});

test("a person is shown what is said there", () => {
	const net: Net = { sources: { now: { url: "ws://a.example/x", send: "hi {secret}", secret: "k" }, temp: { url: "mqtt://a.example/t" } }, commands: { lamp: { title: "灯", method: "SEND", url: "mqtt://a.example:1883/lamp", params: { on: "bool" }, text: "{on}" } } };
	const [ws, mqtt] = asked(net, {});
	assert.deepEqual([ws!.reads, ws!.secrets], [[{ name: "now", title: "now", url: "ws://a.example/x", every: 0, send: ["hi {secret}"] }], ["k"]]);
	assert.deepEqual([mqtt!.origin, mqtt!.reads.length, mqtt!.sends], ["mqtt://a.example:1883", 1, [{ name: "lamp", title: "灯", method: "SEND", url: "mqtt://a.example:1883/lamp", params: "on: 开 / 关", careful: false, text: "{on}" }]]);
});

test("what agents are shown as an example is right", () => {
	const all = [...MAKING.slice(MAKING.indexOf("Not only HTTP")).matchAll(/`((?:sources|commands): \{.+?\})`/g)].map(([, code]) => new Function(`return { ${code} }`)() as Net);
	assert.equal(all.length, 5);
	for (const net of all) assert.deepEqual(wrongs(net, Object.keys(net.sources ?? {}), []), []);
});

test("what was allowed before 1.2 stays so", () => {
	const net: Net = { sources: { a: { url: "https://a.example/x", every: 5, secret: "k" } }, commands: { b: { title: "B", method: "POST", url: "https://a.example/b", params: { on: "bool" } } } };
	assert.deepEqual(asked(net, {}), [{ origin: "https://a.example", print: "d4c42dd077ecf9d019f02c37", near: false, allowed: false, secrets: ["k"], reads: [{ name: "a", title: "a", url: "https://a.example/x", every: 5 }], sends: [{ name: "b", title: "B", method: "POST", url: "https://a.example/b", params: "on: 开 / 关", careful: false }] }]);
});

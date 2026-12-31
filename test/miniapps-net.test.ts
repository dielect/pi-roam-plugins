// What a mini app asks of the network: the phone asks for it, and only once a person allowed just that.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asked, near, wrongs } from "../plugins/miniapps/net.ts";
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

// A phone and a network for it: this computer's own ports stand for `192.168.1.x`.
import { createServer as createHttp } from "node:http";
import { connect, createServer, type AddressInfo } from "node:net";
import { once } from "node:events";
import { WebSocket } from "@earendil-works/pi-roam/v1/server";

export const after = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Does what the app's `Tunnel.swift` does. `places`: which port of this computer is "192.168.1.1:80". */
export async function phone(port: number, token: string, places: Record<string, number>, { network = "home", left = 60_000, plugin = "shanhai.tunnel", can = ["echo", "scan", "run"], answers = undefined as ((said: any) => object | undefined) | undefined } = {}) {
	const at = `ws://127.0.0.1:${port}/x/${plugin}`, headers = { authorization: `Bearer ${token}` };
	const control: any = new WebSocket(`${at}/control`, { headers }), asked: any[] = [], lines = new Set<any>();
	let code: number | undefined;
	control.on("error", () => {});
	control.on("close", (why: number) => (clearInterval(beat), (code = why), lines.forEach((line) => line.terminate())));
	const say = (what: object) => control.send(JSON.stringify(what));
	const beat = setInterval(() => control.readyState === 1 && say({ type: "ping" }), 5000);
	let ready = () => {};
	const open = new Promise<void>((done) => (ready = done));
	control.on("message", (data: Buffer) => {
		const said = JSON.parse(String(data));
		if (said.type === "pong") return ready();
		if (said.type === "echo" || said.type === "scan" || said.type === "run" || said.type === "drop") {
			asked.push(said);
			const answer = answers?.(said);
			return void (answer !== undefined && say({ type: "done", id: said.id, ...answer }));
		}
		if (said.type !== "open") return;
		asked.push(said);
		const place = places[`${said.host}:${said.port}`];
		if (place === undefined) return say({ type: "refuse", id: said.id, why: said.host.startsWith("192.168.") ? "timeout" : "rule" });
		const device = connect({ port: place, host: "127.0.0.1", allowHalfOpen: true });
		device.on("error", () => say({ type: "refuse", id: said.id, why: "refused" }));
		device.once("connect", () => {
			const line: any = new WebSocket(`${at}/data/${said.id}`, { headers });
			lines.add(line);
			line.on("error", () => {});
			line.on("open", () => {
				device.on("data", (bytes) => line.send(bytes));
				device.on("end", () => line.send("end"));
				device.on("close", () => line.close(1000));
			});
			line.on("message", (bytes: Buffer, binary: boolean) => (binary ? device.write(bytes) : device.end()));
			line.on("close", () => (lines.delete(line), device.destroySoon()));
		});
	});
	await Promise.race([once(control, "open"), once(control, "close")]);
	if (code !== undefined || control.readyState !== 1) throw new Error("not let in");
	say({ type: "ready", left, network, can });
	await Promise.race([open, once(control, "close")]);
	return { asked, lines, control, say, code: () => code, async close(how: "asked" | "lost" = "asked") { const gone = once(control, "close"); if (how === "asked") control.close(1000); else control.terminate(); await gone; } };
}

const listening = async (server: any, port = 0): Promise<number> => (server.listen(port, "127.0.0.1"), await once(server, "listening"), (server.address() as AddressInfo).port);

/** A router as they are: its pages are for its own address alone, a sign-in moves on to another page and needs its cookie. */
export async function router(name = "192.168.1.1", password = "secret-pw", at = 0) {
	const hosts: string[] = [];
	const page = (body: string) => `<!doctype html><title>Router</title><meta charset="utf-8">${body}`;
	const server = createHttp((request, answer) => {
		const host = request.headers.host ?? "", path = request.url ?? "";
		hosts.push(host);
		if (host.split(":")[0] !== name) return void answer.writeHead(403).end("wrong host");
		if (path === "/style.css") return void answer.writeHead(200, { "content-type": "text/css" }).end("body{font:16px sans-serif}");
		if (path === "/login" && request.method === "POST") {
			let body = "";
			request.on("data", (bytes) => (body += bytes)).on("end", () => {
				if (request.headers.origin !== `http://${host}` || new URLSearchParams(body).get("password") !== password) return void answer.writeHead(401).end(page("no"));
				answer.writeHead(302, { "set-cookie": "sid=1; HttpOnly; Path=/", location: `http://${host}/status` }).end();
			});
			return;
		}
		if (path === "/status") return void (request.headers.cookie?.includes("sid=1") ? answer.end(page(`<link rel=stylesheet href="http://${host}/style.css"><h1>在线设备</h1><p id=devices>7</p>`)) : answer.writeHead(302, { location: "/" }).end());
		if (path === "/") return void answer.end(page(`<form method=post action=/login><input name=user value=admin><input name=password type=password><button>登录</button></form>`));
		answer.writeHead(404).end();
	});
	return { port: await listening(server, at), hosts, close: () => (server.closeAllConnections(), server.close()) };
}

/** Says everything back, and "bye" once the other has said all. */
export async function echo() {
	const server = createServer({ allowHalfOpen: true }, (socket) => (socket.on("error", () => {}), socket.on("data", (bytes) => socket.write(bytes)), socket.on("end", () => socket.end("bye"))));
	return { port: await listening(server), close: () => server.close() };
}

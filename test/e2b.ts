// A stand-in for E2B on this computer: its sandboxes are folders, and what runs in them is the real pi-env. It keeps the
// rules the plugin has to live with: a sandbox that sleeps answers nothing, its streams end, and it goes on where it was.
import { createHash } from "node:crypto";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { piEnvDaemons } from "@earendil-works/pi-roam/v1/server";

/** Keys of one account are alike up to the first "-". */
const accountOf = (key: string) => key.split("-")[0]!;
type Box = { id: string; template: string; account: string; metadata: Record<string, string>; kept: number; token: string; home: string; ends: number; asleep: boolean; files: Map<string, string>; running: Map<number, { child: ChildProcess; said: Buffer; streams: Set<ServerResponse> }> };

/** Its address, the requests as they came, its sandboxes, and the keys it takes, which may change. */
export async function standIn(folder: string, ...keys: string[]) {
	const boxes = new Map<string, Box>(), asked: string[] = [];
	let made = 0;
	/** Input holding this is taken, and its answer never comes: the network went in between. */
	const cut = { at: "" };
	/** What its answer to a new sandbox waits for, and whether it is a refusal. */
	const next: { waits: Promise<unknown>; refuses: boolean } = { waits: Promise.resolve(), refuses: false };
	const sleep = (box: Box) => {
		box.asleep = true;
		for (const { child, streams } of box.running.values()) {
			child.kill("SIGSTOP");
			// As E2B does: who listens hears of it only after a while, and nothing of what is said from now on.
			const deaf = [...streams];
			streams.clear();
			setTimeout(() => deaf.forEach((stream) => stream.destroy()), 3000).unref();
		}
	};
	const clock = setInterval(() => {
		for (const box of boxes.values()) if (!box.asleep && Date.now() > box.ends) sleep(box);
	}, 200);
	clock.unref();
	const end = async (box: Box) => {
		boxes.delete(box.id);
		for (const { child, streams } of box.running.values()) {
			child.kill("SIGKILL");
			for (const stream of streams) stream.destroy();
		}
		await rm(box.home, { recursive: true, force: true });
	};
	const envelope = (message: object, last = false) => {
		const body = Buffer.from(JSON.stringify(message)), head = Buffer.alloc(5);
		head[0] = last ? 2 : 0;
		head.writeUInt32BE(body.length, 1);
		return Buffer.concat([head, body]);
	};
	const answer = async (request: IncomingMessage, response: ServerResponse) => {
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(chunk);
		const body = Buffer.concat(chunks), url = new URL(request.url!, "http://e2b"), at = `${request.method} ${url.pathname}`;
		const say = (status: number, value?: object) => void response.writeHead(status, { "content-type": "application/json" }).end(value === undefined ? "" : JSON.stringify(value));
		const own = url.pathname === "/files" || url.pathname.startsWith("/process.Process/");
		if (!own) {
			asked.push(at);
			const key = String(request.headers["x-api-key"]);
			if (!keys.includes(key)) return say(401, { code: 401, message: "Invalid API key" });
			const target = (box: Box) => ({ sandboxID: box.id, templateID: box.template, envdVersion: "0", envdAccessToken: box.token });
			if (at === "GET /v2/sandboxes") return say(200, [...boxes.values()].filter((box) => box.account === accountOf(key) && [...new URLSearchParams(url.searchParams.get("metadata") ?? "")].every(([name, value]) => box.metadata[name] === value)).map(target));
			if (at === "POST /v2/sandboxes") {
				await next.waits;
				if (next.refuses) return say(429, { code: 429, message: "you have reached the maximum number of concurrent sandboxes" });
				const id = `box${++made}`, { timeout, autoPause, pausedRetentionSeconds: kept, metadata = {}, templateID } = JSON.parse(body.toString());
				if (autoPause !== true) return say(400, { message: "it would be lost when its time is up" });
				const box: Box = { id, template: templateID, account: accountOf(key), kept, metadata, token: `token-${id}`, home: join(folder, id), ends: Date.now() + timeout * 1000, asleep: false, files: new Map(), running: new Map() };
				await mkdir(box.home, { recursive: true });
				boxes.set(id, box);
				return say(201, target(box));
			}
			const box = boxes.get(url.pathname.split("/").at(url.pathname.startsWith("/v2") ? 3 : 2) ?? "");
			if (box === undefined || box.account !== accountOf(key)) return say(404, { code: 404, message: "Sandbox not found" });
			if (at.endsWith("/connect")) {
				await next.waits;
				if (next.refuses) return say(503, { code: 503, message: "no room to wake it" });
				box.asleep = false;
				box.ends = Math.max(box.ends, Date.now() + JSON.parse(body.toString()).timeout * 1000);
				for (const { child } of box.running.values()) child.kill("SIGCONT");
				return say(200, target(box));
			}
			if (at.endsWith("/pause")) return sleep(box), say(204);
			if (request.method === "DELETE") return await end(box), say(204);
			return say(200, { ...target(box), state: box.asleep ? "paused" : "running" });
		}
		const box = boxes.get(String(request.headers["e2b-sandbox-id"]));
		if (box === undefined || box.asleep) return say(502, { message: "The sandbox was not found" });
		if (request.headers["x-access-token"] !== box.token) return say(401, { message: "unauthorized access" });
		if (url.pathname === "/files") {
			asked.push("files");
			box.files.set(url.searchParams.get("path")!, createHash("sha256").update(request.headers["content-encoding"] === "gzip" ? gunzipSync(body) : body).digest("hex"));
			return say(200, [{}]);
		}
		if (url.pathname.endsWith("/Start")) {
			const { process: { args } } = JSON.parse(body.toString("utf8", 5)), script: string = args.at(-1);
			const say = (stream: ServerResponse, data: Buffer) => void stream.write(envelope({ event: { data: { stdout: data.toString("base64") } } }));
			const again = /^cd; exec tail -c \+(\d+) -f --pid=(\d+) /.exec(script);
			if (again !== null) {
				const running = box.running.get(Number(again[2]));
				if (running === undefined) return void response.writeHead(200).end(envelope({}, true));
				response.writeHead(200, { "content-type": "application/connect+json" });
				response.write(envelope({ event: { start: { pid: 2 } } }));
				const missed = running.said.subarray(Number(again[1]) - 1);
				if (missed.length > 0) say(response, missed);
				return void running.streams.add(response);
			}
			// Nothing comes from npm here: the plugin has to bring it itself.
			const [, token] = /serve --token (\w+)/.exec(script)!, [, sum, path] = /echo "(\w+) {2}(\.pi-env-\w+)"/.exec(script)!;
			const fresh = box.files.get(`${path}.new`);
			if (fresh !== undefined) box.files.set(path!, fresh), box.files.delete(`${path}.new`);
			response.writeHead(200, { "content-type": "application/connect+json" });
			if (box.files.get(path!) !== sum) {
				for (const event of [{ start: { pid: 1 } }, { end: { exited: true, status: "exit status 97", exitCode: 97 } }]) response.write(envelope({ event }));
				return void response.end(envelope({}, true));
			}
			const child = spawn(piEnvDaemons().local!, ["serve", "--token", token!], { cwd: box.home, env: { PATH: process.env.PATH, HOME: box.home, TMPDIR: box.home } });
			const pid = child.pid!;
			const running = { child, said: Buffer.alloc(0) as Buffer, streams: new Set([response]) };
			box.running.set(pid, running);
			response.write(envelope({ event: { start: { pid } } }));
			response.write(envelope({ event: { data: { stderr: btoa("ready\n") } } }));
			child.stdout.on("data", (data: Buffer) => {
				running.said = Buffer.concat([running.said, data]);
				for (const stream of running.streams) say(stream, data);
			});
			child.on("exit", (code) => {
				box.running.delete(pid);
				for (const stream of running.streams) stream.write(envelope({ event: { end: { exited: true, status: `exit status ${code}` } } })), stream.end(envelope({}, true));
			});
			return;
		}
		const { process: { pid }, input, signal } = JSON.parse(body.toString()), running = box.running.get(pid);
		if (running === undefined) return say(404, { code: "not_found", message: "no such process" });
		if (url.pathname.endsWith("/SendInput")) {
			const bytes = Buffer.from(input.stdin, "base64");
			running.child.stdin!.write(bytes);
			if (cut.at !== "" && bytes.includes(cut.at)) {
				cut.at = "";
				return void request.socket.destroy();
			}
		}
		else running.child.kill(signal === "SIGNAL_SIGTERM" ? "SIGTERM" : "SIGKILL");
		say(200, {});
	};
	const server = createServer((request, response) => void answer(request, response).catch((error) => response.writeHead(500).end(String(error))));
	const address = await new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as { port: number }).port}`)));
	return {
		address, asked, boxes, cut, next, keys,
		close: async () => {
			clearInterval(clock);
			for (const box of [...boxes.values()]) await end(box);
			server.closeAllConnections();
			server.close();
		},
	};
}

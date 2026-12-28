// E2B by plain requests, so the plugin needs no package of its own: its sandboxes, and pi-env in one of them as the byte
// stream Pi Roam's own machines speak. It runs as a program of the sandbox's own service, so no port of it is opened.
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { Transport, TransportEvents } from "@earendil-works/pi-roam/v1/server";

/** Where a running sandbox answers, and what lets one in: this sandbox alone, never the account. */
export type Target = { readonly sandbox: string; readonly url: string; readonly token: string };
/** pi-env for the sandbox's system. */
export type Daemon = { readonly sha256: string; readonly version: string | undefined; readonly read: () => Promise<Uint8Array> };

/**
 * In seconds: how long a sandbox runs on after it was last asked to (`idle`); when a connection nothing went over lets go,
 * well before the sandbox sleeps under it; how often it is asked again while something runs; how often that is looked at.
 */
export const PACE = { idle: 300, letsGo: 240, again: 60, checks: 15 };
/** In seconds: E2B deletes a sandbox that slept for this long without waking once. */
const KEPT = 30 * 24 * 60 * 60;
/**
 * What a sandbox of each size is made from: public templates that E2B keeps, so an account needs none of its own. E2B fixes the
 * size with the template. 2 processors with 4 GB and 4 with 8 GB, which the app says in its own words; what else is in them
 * (each its own agent program) is not used.
 */
export const TEMPLATES = { standard: "opencode", large: "mcp-gateway" } as const;
const API = "https://api.e2b.app";
const PORT = "49983";

export class E2BError extends Error {
	readonly status: number;
	constructor(what: string, status: number, said: string) {
		super(`E2B: ${what} (${status})${said === "" ? "" : `: ${said}`}`);
		this.status = status;
	}
}

async function checked(what: string, response: Response): Promise<Response> {
	if (response.ok) return response;
	const text = await response.text().catch(() => "");
	let said = text;
	try {
		said = String(JSON.parse(text).message ?? text);
	} catch {}
	throw new E2BError(what, response.status, said.slice(0, 300));
}

/** Whether a request never got a connection: nothing of it arrived, so it may be sent again. */
function unsent(error: unknown): boolean {
	const { code, message = "" } = ((error as Error)?.cause ?? {}) as { code?: string; message?: string };
	return ["UND_ERR_CONNECT_TIMEOUT", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(code ?? "") || message.includes("before secure TLS connection");
}
/** What `send` gives, sent again where it got no connection. */
async function reached(send: () => Promise<Response>): Promise<Response> {
	const again = (error: unknown) => {
		if (!unsent(error)) throw error;
		return send();
	};
	return send().catch(again).catch(again);
}

/** The account's side: only the server has its key. */
export class E2B {
	readonly #key: string;
	readonly #api: string;
	constructor(key: string, api = API) {
		[this.#key, this.#api] = [key, api];
	}
	/** Tells one key from another, and nothing of the key itself. */
	get mark(): string {
		return createHash("sha256").update(this.#key).digest("hex").slice(0, 16);
	}
	async #ask(what: string, method: string, path: string, body?: object, ends?: AbortSignal): Promise<any> {
		const send = () => fetch(this.#api + path, {
			method,
			headers: { "X-API-KEY": this.#key, ...(body === undefined ? {} : { "content-type": "application/json" }) },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
			signal: ends === undefined ? AbortSignal.timeout(60_000) : AbortSignal.any([ends, AbortSignal.timeout(60_000)]),
		});
		const response = await checked(what, await reached(send).catch((error) => {
			const { code } = ((error as Error)?.cause ?? {}) as { code?: string };
			throw new Error(`E2B: ${what}: it can't be reached${code === undefined ? "" : ` (${code})`}`, { cause: (error as Error)?.cause });
		}));
		const text = await response.text();
		return text === "" ? undefined : JSON.parse(text);
	}
	#target({ sandboxID, envdAccessToken, domain }: any): Target {
		// Only the tests' stand-in is reached another way.
		const url = this.#api === API ? `https://${PORT}-${sandboxID}.${domain ?? "e2b.app"}` : this.#api;
		return { sandbox: sandboxID, url, token: envdAccessToken ?? "" };
	}
	/** Whether E2B takes the key; a fault of the way there is thrown. */
	async takesKey(): Promise<boolean> {
		return this.#ask("the key can't be checked", "GET", "/v2/sandboxes?limit=1").then(() => true, (error) => {
			if (error instanceof E2BError && (error.status === 401 || error.status === 403)) return false;
			throw error;
		});
	}
	/** Out of time it is paused, and lost only when nobody wakes it for `KEPT`. Nothing but its own service is reached from outside without its token. */
	async create(template: string, metadata: Record<string, string>, ends?: AbortSignal): Promise<Target> {
		return this.#target(await this.#ask("no sandbox could be made", "POST", "/v2/sandboxes", {
			templateID: template, timeout: PACE.idle, autoPause: true, pausedRetentionSeconds: KEPT, autoResume: { enabled: false }, secure: true, network: { allowPublicTraffic: false }, metadata,
		}, ends));
	}
	/** The one made with `value` as its `name`, where the answer to that never came. A new one is listed some seconds late. */
	async find(name: string, value: string): Promise<string | undefined> {
		const all = await this.#ask("the sandboxes can't be listed", "GET", `/v2/sandboxes?state=running,paused&metadata=${encodeURIComponent(new URLSearchParams({ [name]: value }).toString())}`);
		return all[0]?.sandboxID;
	}
	/** Wakes it where it sleeps, and gives it its time anew. */
	async wake(sandbox: string, ends?: AbortSignal): Promise<Target> {
		return this.#target(await this.#ask("the sandbox can't be woken", "POST", `/v2/sandboxes/${sandbox}/connect`, { timeout: PACE.idle }, ends));
	}
	async pause(sandbox: string): Promise<void> {
		await this.#ask("the sandbox can't be paused", "POST", `/sandboxes/${sandbox}/pause`, {});
	}
	async state(sandbox: string): Promise<string> {
		return (await this.#ask("the sandbox can't be read", "GET", `/sandboxes/${sandbox}`)).state;
	}
	/** One that is gone already is well too. */
	async remove(sandbox: string): Promise<void> {
		await this.#ask("the sandbox can't be deleted", "DELETE", `/sandboxes/${sandbox}`).catch((error) => {
			if (!(error instanceof E2BError && error.status === 404)) throw error;
		});
	}
}

const headersOf = ({ sandbox, token }: Target) => ({
	"E2b-Sandbox-Id": sandbox, "E2b-Sandbox-Port": PORT, "X-Access-Token": token, "Connect-Protocol-Version": "1",
});

/** A message of a stream: a byte of flags, its length, and JSON. */
function enveloped(message: object): Uint8Array<ArrayBuffer> {
	const body = Buffer.from(JSON.stringify(message)), all = Buffer.alloc(5 + body.length);
	all.writeUInt32BE(body.length, 1);
	body.copy(all, 5);
	return new Uint8Array(all);
}

async function* messagesOf(body: ReadableStream<Uint8Array>): AsyncGenerator<any> {
	let held = Buffer.alloc(0);
	for await (const chunk of body as any) {
		held = Buffer.concat([held, chunk]);
		while (held.length >= 5 && held.length >= 5 + held.readUInt32BE(1)) {
			const end = 5 + held.readUInt32BE(1), message = JSON.parse(held.toString("utf8", 5, end) || "{}");
			if ((held[0]! & 2) !== 0 && message.error !== undefined) throw new Error(`E2B: ${message.error.message ?? message.error.code}`);
			yield message;
			held = held.subarray(end);
		}
	}
}

/** The most bytes one request carries in. */
const MOST = 1 << 20;
/** What a daemon has said, at most, before one with nothing to do is left for a new one: the sandbox keeps all of it. */
const MOST_KEPT = 256 << 20;
/** What the start says where the daemon is not there, or is another one. */
const MISSING = 97;

/**
 * pi-env in the sandbox for the session `token`. It comes there at the first start and stays through every sleep: from npm,
 * which is near, else from here; run only where it is the very one this Pi has. While something runs there `wake` is called
 * again and again; with nothing to do the connection ends, the sandbox sleeps, and the next request makes another
 * connection, which wakes it.
 *
 * It may be paused from outside as well, and E2B tells nobody: input is refused at once, but the stream breaks seconds
 * later, and what is said between the two is lost. So pi-env speaks into a file there, and whoever listens reads that from
 * where they were: a command goes on through such a pause, and is never run twice.
 */
export async function inSandbox(target: Target, daemon: Daemon, token: string, events: TransportEvents, signal: AbortSignal | undefined, wake: () => Promise<Target>): Promise<Transport> {
	const first = await started(target, daemon, token, events, signal, wake);
	if (first !== undefined) return first;
	// In the home folder, as `started` looks for it.
	const body = new Uint8Array(gzipSync(await daemon.read()));
	await checked("pi-env can't be put into the sandbox", await reached(() => fetch(`${target.url}/files?path=${encodeURIComponent(`${nameOf(daemon)}.new`)}&username=user`, {
		method: "POST", headers: { ...headersOf(target), "content-type": "application/octet-stream", "content-encoding": "gzip" }, body, signal: signal ?? null,
	})));
	const second = await started(target, daemon, token, events, signal, wake);
	if (second === undefined) throw new Error("E2B: pi-env came into the sandbox damaged");
	return second;
}

/** Where a daemon speaks into, with its process number after it. */
const OUT = ".pi-env-out-";
const nameOf = ({ sha256 }: Daemon) => `.pi-env-${sha256.slice(0, 16)}`;

/** Undefined: it is not there, and npm did not give it. */
async function started(target: Target, daemon: Daemon, token: string, events: TransportEvents, signal: AbortSignal | undefined, wake: () => Promise<Target>): Promise<Transport | undefined> {
	const name = nameOf(daemon), whole = (file: string) => `echo "${daemon.sha256}  ${file}" | sha256sum -c --status 2>/dev/null`;
	const npm = daemon.version === undefined || !/^[\w.-]+$/.test(daemon.version) ? "false"
		: `curl -fsSL --max-time 20 https://registry.npmjs.org/@earendil-works/pi-env/-/pi-env-${daemon.version}.tgz 2>/dev/null | tar xzO package/bin/pi-env-linux-x64/pi-env > "$new" 2>/dev/null`;
	// Two connections may start at once: each fetches a file of its own, and moves it there whole.
	const script = [
		"cd", `new=${name}.$$`,
		`if ! ${whole(name)}; then`,
		`	if [ -f ${name}.new ]; then mv -f ${name}.new "$new"; else ${npm}; fi`,
		`	if ! ${whole("$new")}; then rm -f "$new"; exit ${MISSING}; fi`,
		`	chmod 700 "$new" && mv -f "$new" ${name}`,
		"fi",
		// What those that ended have left.
		`for old in ${OUT}*; do kill -0 "\${old#${OUT}}" 2>/dev/null || rm -f "$old"; done`,
		`(umask 077; : > ${OUT}$$)`,
		`tail -c +1 -f --pid=$$ ${OUT}$$ 2>/dev/null &`,
		`echo ready >&2; exec ./${name} serve --token ${token} > ${OUT}$$`,
	].join("\n");
	let stop = new AbortController();
	const run = async (command: string, stdin: boolean) => {
		const response = await checked("pi-env can't be reached in the sandbox", await reached(() => fetch(`${target.url}/process.Process/Start`, {
			method: "POST",
			headers: { ...headersOf(target), "content-type": "application/connect+json", "Keepalive-Ping-Interval": "50", authorization: `Basic ${btoa("user:")}` },
			body: enveloped({ process: { cmd: "/bin/bash", args: ["-l", "-c", command] }, stdin }),
			signal: signal === undefined ? stop.signal : AbortSignal.any([stop.signal, signal]),
		})));
		return messagesOf(response.body!);
	};
	const messages = await run(script, true);
	let pid = 0, said = "";
	// Until it runs, or says that it can't.
	while (!said.includes("ready\n")) {
		const { value, done } = await messages.next();
		if (done) throw new Error(`E2B: pi-env ended before it ran: ${said}`);
		const { start, data, end } = value.event ?? {};
		if (start !== undefined) pid = start.pid;
		if (data?.stderr !== undefined) said += Buffer.from(data.stderr, "base64").toString();
		if (end !== undefined) {
			if (Number(end.exitCode ?? /\d+/.exec(end.status ?? "")?.[0]) === MISSING) return undefined;
			throw new Error(`E2B: pi-env ended before it ran: ${end.error ?? end.status ?? ""} ${said}`);
		}
	}
	const post = async (method: string, body: object) =>
		void (await checked("the sandbox takes no more input", await reached(() => fetch(`${target.url}/process.Process/${method}`, {
			method: "POST", headers: { ...headersOf(target), "content-type": "application/json", authorization: `Basic ${btoa("user:")}` }, body: JSON.stringify({ process: { pid }, ...body }), signal: AbortSignal.timeout(60_000),
		}))).then((answer) => answer.arrayBuffer()));

	let over = false, busy = false, woken = Date.now();
	const passed = () => (Date.now() - woken) / 1000;
	const again = () => {
		const before = woken;
		woken = Date.now();
		// One that failed is tried again at the next look.
		wake().catch(() => void (woken = Math.min(woken, before)));
	};
	const work = new Work((now) => {
		busy = now;
		if (busy && passed() > PACE.again) again();
	});
	const looks = setInterval(() => {
		if (busy && passed() > PACE.again) again();
		if (!busy && (passed() > PACE.letsGo || heard > MOST_KEPT)) void letGo("The sandbox had nothing to do");
	}, PACE.checks * 1000);
	looks.unref();
	const letGo = async (why?: string) => {
		if (over) return;
		over = true;
		clearInterval(looks);
		work.end();
		if (why !== undefined) events.end(why);
		// It would end by itself too, once it hears nothing for half a minute.
		await post("SendSignal", { signal: "SIGNAL_SIGTERM" }).catch(() => {});
		stop.abort();
	};
	const ended = (error: unknown) => {
		if (over) return;
		over = true;
		const why = work.open ? unanswered(error, work.waiting) : reasonOf(error);
		clearInterval(looks);
		work.end();
		stop.abort();
		events.end(why);
	};
	/** How much of what it said came here, and whose turn it is to listen: an earlier one is heard no more. */
	let heard = 0, turn = 0;
	const listen = async (stream: AsyncGenerator<any>) => {
		const mine = ++turn;
		let why: unknown = "The sandbox's stream ended";
		try {
			for await (const { event } of stream) {
				if (over || mine !== turn) return;
				if (event?.data?.stdout !== undefined) {
					const bytes = Buffer.from(event.data.stdout, "base64");
					heard += bytes.length;
					work.came(bytes);
					events.data(bytes);
				}
				if (event?.data?.stderr !== undefined) events.log(Buffer.from(event.data.stderr, "base64").toString());
				if (event?.end !== undefined) return ended(`pi-env ended in the sandbox (${event.end.status ?? event.end.exitCode})`);
			}
		} catch (error) {
			why = error;
		}
		if (over || mine !== turn) return;
		// With nothing to do it is left asleep: whoever paused it meant it.
		if (work.open) await back().catch(ended);
		else ended(why);
	};
	let coming: Promise<void> | undefined;
	/** Wakes the sandbox and listens on from the byte after the last that came. */
	const back = () =>
		(coming ??= (async () => {
			turn += 1;
			stop.abort();
			stop = new AbortController();
			for (let tries = 1; ; tries += 1) {
				try {
					target = await wake();
					woken = Date.now();
					const stream = await run(`cd; exec tail -c +${heard + 1} -f --pid=${pid} ${OUT}${pid}`, false);
					void listen(stream);
					return;
				} catch (error) {
					// It may still be on its way to sleep.
					if (over || tries === 4 || settled(error) || (error instanceof E2BError && [401, 403, 404].includes(error.status))) throw error;
					await new Promise((resolve) => setTimeout(resolve, 500 * tries));
				}
			}
		})().finally(() => void (coming = undefined)));
	void listen(messages);

	/** Input for a sandbox that sleeps came to nobody, so it may be sent again; after any other failure nobody knows. */
	const deliver = async (stdin: string) => {
		for (let tries = 1; ; tries += 1) {
			try {
				return await post("SendInput", { input: { stdin } });
			} catch (error) {
				const asleep = error instanceof E2BError && error.status === 502 && error.message.includes("sandbox was not found");
				if (!asleep || !work.open || over || tries === 4) throw error;
				await back();
			}
		}
	};
	// One request after another, for they must not pass each other; what gathers meanwhile goes in one.
	let waiting: Uint8Array[] = [], sending = false;
	const send = async () => {
		if (sending) return;
		sending = true;
		try {
			while (waiting.length > 0 && !over) {
				const all = Buffer.concat(waiting);
				waiting = [];
				for (let at = 0; at < all.length && !over; at += MOST) await deliver(all.toString("base64", at, Math.min(at + MOST, all.length)));
			}
		} catch (error) {
			ended(error);
		}
		sending = false;
	};
	return {
		write: (data: Uint8Array) => {
			if (over) return;
			work.went(data);
			waiting.push(Buffer.from(data));
			void send();
		},
		close: () => letGo(),
	};
}

/** The plugin's own word that the sandbox can't be had, until a person does something about it. */
const settled = (error: unknown): boolean => String((error as { code?: unknown } | undefined)?.code ?? "").startsWith("shanhai.companion.");
const reasonOf = (error: unknown): string => {
	if (!(error instanceof Error)) return String(error);
	const code = (error.cause as { code?: unknown } | undefined)?.code;
	return typeof code === "string" ? `${error.message} (${code})` : error.message;
};

/** What changes nothing where it runs, so it may simply be done again. */
const READS = new Set(["hello", "fstat", "lstat", "listFiles", "open", "opendir", "pread", "readdir", "realpath", "scanLines", "searchQuery", "close", "ptyList", "ptyForeground"]);
/** What runs a program of the agent's. */
const RUNS = new Set(["exec", "process", "http"]);

/**
 * What an agent is told of requests that were cut off: what is known, what is not, and what to look at before it does
 * them again. It reads this in place of the result, with its own call above it.
 */
export function unanswered(error: unknown, waiting: readonly { readonly op: string; readonly at: number }[], now = Date.now()): string {
	const reason = reasonOf(error), time = (at: number) => new Date(at).toISOString().slice(0, 19) + "Z";
	if (error instanceof E2BError && error.status === 404) {
		return `${reason}\n\nThis sandbox no longer exists at E2B, and its files and processes went with it. Trying again won't help. Tell the person what was lost, and don't rebuild it elsewhere unless they ask.`;
	}
	if (settled(error)) return `${reason}\n\nWhat was asked of the sandbox just now may have been done in part. Trying again won't help before a person has changed that. Tell them, and don't rebuild it elsewhere unless they ask.`;
	const changing = waiting.filter(({ op }) => !READS.has(op));
	if (changing.length === 0) return `${reason}\n\nThe connection to the sandbox was lost while reading. Nothing was changed by it: do it again.`;
	const runs = changing.some(({ op }) => RUNS.has(op)), writes = changing.some(({ op }) => !RUNS.has(op));
	const sent = Math.min(...changing.map(({ at }) => at));
	return [
		`RESULT UNKNOWN: the connection to the sandbox was lost before an answer came (${reason}).`,
		"",
		`Sent at ${time(sent)}, lost at ${time(now)}. This is not a failure of ${runs ? "the command" : "the change"} itself: it may not have started, may have done a part, or may have finished. Its output after the loss can't be had any more. It was not run again for you.`,
		"",
		"What is known:",
		"- The sandbox and its files are kept. Your next call connects to it again by itself, and wakes it if it sleeps.",
		...(runs ? ["- If the command did start, it may STILL BE RUNNING now. It is stopped about 30 seconds after the loss, wherever it is by then; only what it detached (`setsid`, a daemon) goes on."] : []),
		"",
		"Before you do it again:",
		...(runs ? [
			"1. See whether it still runs (`pgrep -fa <part of the command>`, which may list your own check too). If so, wait until it is gone, or stop it. Never start a second one beside it.",
			"2. Look at what it was to leave behind, with commands that only read: files and when they changed, `git status` and `git log`, build output, lock files left over (`.git/index.lock`, a package manager's).",
			"3. If it reaches beyond the sandbox (a push, a publish, a deploy, a message, a payment, a database change), check there whether it arrived. Can't you tell, ask the person instead of doing it twice.",
			"4. Finished: go on, don't repeat it. Done in part: do only the rest, or undo it first. No trace of it, and nothing running: run it again.",
			"5. For a long command, send its output to a file, so it can be read after a loss too.",
		] : ["1. Read the file or folder again: it may have the old content or the new.", "2. Change only what is still missing."]),
		...(runs && writes ? ["", "A change to a file was cut off as well: read that file again before you edit it."] : []),
	].join("\n");
}

/** What only listens, for as long as somebody looks: it keeps no sandbox awake. */
const LISTENS = new Set(["watch", "pty", "ptyAttach", "process"]);
/** pi-env's frames as they pass, for the requests that are not answered yet. */
class Work {
	readonly #open = new Map<number, { readonly op: string; readonly at: number }>();
	readonly #busy: (now: boolean) => void;
	/** The start of a frame that is not whole yet, and how much of the one before is still to come. */
	#held: Buffer = Buffer.alloc(0);
	#rest = 0;
	#synced = false;
	constructor(busy: (now: boolean) => void) {
		this.#busy = busy;
	}
	/** Whether anything is not answered yet. */
	get open(): boolean {
		return this.#open.size > 0;
	}
	get waiting(): readonly { readonly op: string; readonly at: number }[] {
		return [...this.#open.values()];
	}
	/** Each write is one whole frame. */
	went(data: Uint8Array): void {
		const frame = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
		if (frame.length < 13 || frame[4] !== 1) return;
		const { op } = JSON.parse(frame.toString("utf8", 13, 13 + frame.readUInt32BE(9)));
		if (LISTENS.has(op)) return;
		this.#open.set(frame.readUInt32BE(5), { op, at: Date.now() });
		if (this.#open.size === 1) this.#busy(true);
	}
	came(data: Buffer): void {
		let next = data;
		if (!this.#synced) {
			next = Buffer.concat([this.#held, data]);
			const at = next.indexOf("PI-ENV "), end = at < 0 ? -1 : next.indexOf("\n", at);
			this.#held = end < 0 ? next : Buffer.alloc(0);
			if (end < 0) return;
			next = next.subarray(end + 1);
			this.#synced = true;
		}
		while (next.length > 0) {
			if (this.#rest > 0) {
				const passed = Math.min(this.#rest, next.length);
				this.#rest -= passed;
				next = next.subarray(passed);
				continue;
			}
			// Its length, its type and its number are enough.
			next = Buffer.concat([this.#held, next]);
			this.#held = Buffer.alloc(0);
			if (next.length < 9) return void (this.#held = next);
			const type = next[4], id = next.readUInt32BE(5);
			this.#rest = next.readUInt32BE(0) - 5;
			next = next.subarray(9);
			if ((type === 2 || type === 3) && this.#open.delete(id) && this.#open.size === 0) this.#busy(false);
		}
	}
	end(): void {
		if (this.#open.size > 0) this.#busy(false);
		this.#open.clear();
	}
}

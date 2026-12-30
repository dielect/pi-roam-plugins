// Kernel (https://www.kernel.sh/docs) by plain requests, so the plugin needs no package of its own. Its answers to a new
// browser hold links that let anybody drive it: only what is named here is read of them, and none is kept or told.
import { createHash, randomUUID } from "node:crypto";

const API = "https://api.onkernel.com";
/** In seconds, how long a browser that nobody uses is kept: asleep it costs nothing, and a night later the person is back. */
const KEPT = 24 * 60 * 60;
/** In ms: a usual request; saving a large profile, which Kernel says to wait five minutes for. */
const USUAL = 30_000, SAVES = 300_000;

export class KernelError extends Error {
	readonly status: number;
	readonly code: string;
	constructor(what: string, status: number, code: string, said: string) {
		super(`Kernel: ${what} (${status}${code === "" ? "" : ` ${code}`})${said === "" ? "" : `: ${said}`}`);
		[this.status, this.code] = [status, code];
	}
}
/** No answer came. Whether it was done is not known, unless `unsent`: then nothing of it arrived. */
export class Unanswered extends Error {
	readonly unsent: boolean;
	constructor(what: string, code: string | undefined, unsent: boolean) {
		super(`Kernel: ${what}: it can't be reached${code === undefined ? "" : ` (${code})`}`);
		this.unsent = unsent;
	}
}
/** The code ran and broke, or ran out of its time. */
export class Broke extends Error {}

export const absent = (error: unknown) => error instanceof KernelError && error.status === 404;
export const refused = (error: unknown) => error instanceof KernelError && (error.status === 401 || error.status === 403);
/** As many browsers as the account may have, and not merely too many requests. */
export const crowded = (error: unknown) => error instanceof KernelError && error.status === 429 && error.code.endsWith("_limit_exceeded") && error.code !== "rate_limit_exceeded";

const pause = (ms: number, ends?: AbortSignal) => new Promise<void>((done, stop) => {
	const clock = setTimeout(done, ms);
	ends?.addEventListener("abort", () => (clearTimeout(clock), stop(ends.reason)), { once: true });
});

type Asks = { body?: object; bytes?: Uint8Array; ends?: AbortSignal | undefined; time?: number; key?: string; again?: boolean };

export class Kernel {
	readonly #key: string;
	readonly #api: string;
	constructor(key: string, api: string = API) {
		[this.#key, this.#api] = [key, api.replace(/\/+$/, "")];
	}
	/** Tells one key from another, and nothing of the key itself. */
	get mark(): string {
		return createHash("sha256").update(this.#key).digest("hex").slice(0, 16);
	}
	/** `again`: it does no harm to ask twice. */
	async #ask(what: string, method: string, path: string, { body, bytes, ends, time = USUAL, key, again = false }: Asks = {}): Promise<{ value: any; headers: Headers }> {
		const once = async () => {
			const late = AbortSignal.timeout(time);
			try {
				const response = await fetch(this.#api + path, {
					method,
					headers: { authorization: `Bearer ${this.#key}`, ...(bytes !== undefined ? { "content-type": "application/octet-stream" } : body === undefined ? {} : { "content-type": "application/json" }), ...(key === undefined ? {} : { "idempotency-key": key }) },
					...(bytes !== undefined ? { body: bytes as BodyInit } : body === undefined ? {} : { body: JSON.stringify(body) }),
					signal: ends === undefined ? late : AbortSignal.any([ends, late]),
				});
				return { response, text: await response.text() };
			} catch (error) {
				ends?.throwIfAborted();
				const { code, message = "" } = ((error as Error)?.cause ?? {}) as { code?: string; message?: string };
				throw new Unanswered(what, code, ["UND_ERR_CONNECT_TIMEOUT", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(code ?? "") || message.includes("before secure TLS connection"));
			}
		};
		for (let tries = 1; ; tries += 1) {
			let got: Awaited<ReturnType<typeof once>>;
			try {
				got = await once();
			} catch (error) {
				if (tries < 3 && error instanceof Unanswered && (again || error.unsent)) {
					await pause(300 * tries, ends);
					continue;
				}
				throw error;
			}
			const { response, text } = got;
			let value: any;
			try {
				value = text === "" ? undefined : JSON.parse(text);
			} catch {}
			if (response.ok) return { value, headers: response.headers };
			const code = typeof value?.code === "string" ? value.code : "";
			// Turned away before anything was done.
			if (response.status === 429 && code === "rate_limit_exceeded" && tries < 3) {
				await pause(Math.min(Number(response.headers.get("retry-after")) || 1, 15) * 1000, ends);
				continue;
			}
			throw new KernelError(what, response.status, code, String(value?.message ?? "").replaceAll(this.#key, "…").slice(0, 300));
		}
	}

	/** Whether Kernel takes the key; a fault of the way there is thrown. */
	async takesKey(): Promise<boolean> {
		try {
			await this.#ask("looking for browsers", "GET", "/browsers?limit=1", { again: true });
			return true;
		} catch (error) {
			if (refused(error)) return false;
			throw error;
		}
	}
	/** A new browser's id. Not to be asked twice: without an answer `find` tells whether there is one. */
	async open(name: string, { width, height, profile, proxy = "" }: { width: number; height: number; profile?: string; proxy?: string }): Promise<string> {
		const { value } = await this.#ask("opening a browser", "POST", "/browsers", {
			time: 60_000,
			body: {
				name,
				viewport: { width, height },
				timeout_seconds: KEPT,
				kiosk_mode: true,
				// Without it the tabs of last time come back, and nobody knows whose they were.
				start_url: "about:blank",
				...(profile === undefined ? {} : { profile: { name: profile, save_changes: false } }),
				...(proxy === "" ? {} : { proxy: { id: proxy } }),
			},
		});
		return String(value.session_id);
	}
	/** Makes its window another size, also under an open picture. What is open there stays, and is laid out anew. */
	async resize(id: string, width: number, height: number): Promise<void> {
		await this.#ask("resizing a browser", "PATCH", `/browsers/${encodeURIComponent(id)}`, { body: { viewport: { width, height, force: true } }, again: true });
	}
	/** The id of the browser with this name or id, if it is there. */
	async find(name: string): Promise<string | undefined> {
		try {
			const { value } = await this.#ask("looking for a browser", "GET", `/browsers/${encodeURIComponent(name)}`, { again: true });
			return value.deleted_at ? undefined : String(value.session_id);
		} catch (error) {
			if (absent(error)) return undefined;
			throw error;
		}
	}
	/** Those whose name begins so. */
	async named(prefix: string): Promise<{ id: string; name: string }[]> {
		const found: { id: string; name: string }[] = [];
		for (let token = "", pages = 0; pages < 20; pages += 1) {
			const { value, headers } = await this.#ask("listing the browsers", "GET", `/browsers?limit=100${token === "" ? "" : `&page_token=${encodeURIComponent(token)}`}`, { again: true });
			for (const one of Array.isArray(value) ? value : []) if (String(one?.name ?? "").startsWith(prefix)) found.push({ id: String(one.session_id), name: String(one.name) });
			token = headers.get("x-next-page-token") ?? "";
			if (token === "") break;
		}
		return found;
	}
	/** What it has cost so far in millionths of a dollar, as far as Kernel can say. */
	async cost(id: string): Promise<number> {
		const { value } = await this.#ask("asking what a browser cost", "GET", `/browsers/${encodeURIComponent(id)}?include_cost=true`, { again: true });
		return Math.round((Number(value?.cost?.estimated_usage_spend_usd) || 0) * 1e6);
	}
	async close(id: string): Promise<void> {
		await this.#ask("closing a browser", "DELETE", `/browsers/${encodeURIComponent(id)}`, { again: true }).catch((error) => {
			if (!absent(error)) throw error;
		});
	}
	/**
	 * Runs `code` beside the browser and answers what it returns. `executor`: a process with a tab of its own, "" for the one
	 * that has none. Asked again under the same key Kernel gives the first run's answer: so a line that broke does nothing
	 * twice, and what it did is mostly still learnt.
	 */
	async run(id: string, code: string, { executor, seconds, ends }: { executor: string; seconds: number; ends?: AbortSignal }): Promise<any> {
		const { value } = await this.#ask("working in a browser", "POST", `/browsers/${encodeURIComponent(id)}/playwright/execute`, {
			body: { code, timeout_sec: seconds, ...(executor === "" ? {} : { executor }) },
			time: (seconds + 15) * 1000,
			key: randomUUID(),
			again: true,
			ends,
		});
		// Its words may be the page's: whoever reads them takes a known word out, and tells nothing of it as it is.
		if (value?.success !== true) throw new Broke(String(value?.error ?? "").slice(0, 300));
		return value.result;
	}
	/** Ends what runs there, and leaves its tab, unless it is to go too. */
	async stop(id: string, executor: string, tab = false): Promise<void> {
		await this.#ask("stopping the work in a browser", "DELETE", `/browsers/${encodeURIComponent(id)}/playwright/executors/${encodeURIComponent(executor === "" ? "default" : executor)}?close_tab=${tab}`, { again: true, time: 10_000 }).catch((error) => {
			if (!absent(error)) throw error;
		});
	}
	/** Where the browser is seen, and with `control` driven, by whoever has the link: it can't be taken back before its time. */
	async view(id: string, control: boolean, seconds: number): Promise<{ url: string; until: number }> {
		const { value } = await this.#ask("asking for a browser's picture", "POST", `/browsers/${encodeURIComponent(id)}/live_view`, { body: { scope: control ? "control" : "read", ttl_seconds: seconds }, again: true });
		return { url: String(value.url), until: Date.parse(value.expires_at) || Date.now() + seconds * 1000 };
	}
	/** Takes the browser's own arrow out of its picture, for all who see that and whoever moves it. */
	async bare(id: string): Promise<void> {
		await this.#ask("hiding a browser's arrow", "POST", `/browsers/${encodeURIComponent(id)}/computer/cursor`, { body: { hidden: true }, again: true, time: 10_000 });
	}
	/** What a program wrote to `file` beside the browser, as soon as there is more than `had`, or after some seconds. */
	async more(id: string, file: string, had: number, ends: AbortSignal): Promise<string> {
		const waits = 'n=0; while [ $n -lt 160 ]; do [ "$(wc -c <"$1" 2>/dev/null || echo 0)" -gt "$2" ] && break; n=$((n+1)); sleep 0.05; done; cat "$1" 2>/dev/null';
		const { value } = await this.#ask("hearing from a browser", "POST", `/browsers/${encodeURIComponent(id)}/process/exec`, { body: { command: "sh", args: ["-c", `${waits}; true`, "sh", file, String(had)], timeout_sec: 15 }, time: 20_000, ends });
		return Buffer.from(String(value?.stdout_b64 ?? ""), "base64").toString();
	}
	/** Puts a file beside the browser. */
	async put(id: string, file: string, bytes: Uint8Array): Promise<void> {
		await this.#ask("sending a file to a browser", "PUT", `/browsers/${encodeURIComponent(id)}/fs/write_file?path=${encodeURIComponent(file)}`, { bytes, again: true, time: 90_000 });
	}
	/** Keeps the browser's sign-ins under `profile`. It starts the browser anew. */
	async save(id: string, profile: string): Promise<void> {
		for (let tries = 1; ; tries += 1) {
			try {
				return void (await this.#ask("keeping the sign-ins", "POST", `/browsers/${encodeURIComponent(id)}/profiles`, { body: { name: profile }, time: SAVES }));
			} catch (error) {
				if (tries === 3 || !(error instanceof KernelError) || error.code !== "browser_busy") throw error;
				await pause(2000 * tries);
			}
		}
	}
	async hasProfile(name: string): Promise<boolean> {
		return this.#ask("looking for the sign-ins", "GET", `/profiles/${encodeURIComponent(name)}`, { again: true }).then(() => true, (error) => {
			if (absent(error)) return false;
			throw error;
		});
	}
	async forget(profile: string): Promise<void> {
		await this.#ask("deleting the sign-ins", "DELETE", `/profiles/${encodeURIComponent(profile)}`, { again: true }).catch((error) => {
			if (!absent(error)) throw error;
		});
	}
	/** A way out of the person's own. Kernel keeps its password and never tells it. */
	async proxy(name: string, { protocol, ...config }: { protocol: "http" | "https"; host: string; port: number; username?: string; password?: string }): Promise<string> {
		const { value } = await this.#ask("setting up a proxy", "POST", "/proxies", { body: { type: "custom", name, protocol, config } });
		return String(value.id);
	}
	async proxyWorks(id: string): Promise<boolean> {
		const { value } = await this.#ask("trying a proxy", "POST", `/proxies/${encodeURIComponent(id)}/check`, { body: {}, time: 60_000, again: true });
		return value?.status === "available";
	}
	async hasProxy(id: string): Promise<boolean> {
		return this.#ask("looking for a proxy", "GET", `/proxies/${encodeURIComponent(id)}`, { again: true }).then(() => true, (error) => {
			if (absent(error)) return false;
			throw error;
		});
	}
	async dropProxy(id: string): Promise<void> {
		await this.#ask("deleting a proxy", "DELETE", `/proxies/${encodeURIComponent(id)}`, { again: true }).catch((error) => {
			if (!absent(error)) throw error;
		});
	}
	/** Sends a browser that is open out through that one, or straight with "". What it is loading may break off. */
	async route(id: string, proxy: string): Promise<void> {
		await this.#ask("changing a browser's proxy", "PATCH", `/browsers/${encodeURIComponent(id)}`, { body: { proxy: proxy === "" ? { mode: "direct" } : { id: proxy } }, again: true });
	}
}

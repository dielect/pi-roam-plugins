// A stand-in for Kernel on this computer. It keeps the rules the plugin has to live with: a process of a new name opens a tab
// of its own, one that is ended fails what it does, keeping sign-ins loads every page anew under another name, a request
// under a key it knows is not done twice. Its pages are a few that tests need; what the plugin's programs do in a real
// one is in `page.test.ts`.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { COVERED, type Fact, MARK, type Use } from "../plugins/browser/page.ts";

type Tab = { target: string; url: string; title: string; opener: string; doc: number; typed: Record<string, string>; box: string };
type Browser = { id: string; name: string; size: string; profile: string; start: string; tabs: Tab[]; front: string; executors: Map<string, { tab: string; stops: (() => void)[] }>; account: string; proxy: string };
type Part = { text: string } | Use;
const line = (text: string): Part => ({ text });
const use = (kind: Fact["kind"], words: string, more: Partial<Fact> = {}): Part => ({ ref: `x.${words}`, role: kind === "field" ? "textbox" : kind === "choice" ? "checkbox" : kind, value: "", marks: "", options: [], fact: { kind, words, near: "", sends: "", secret: false, lines: false, href: "", box: [10, 1000, 100, 40], ...more } });
/** By address: a title and what is on it. Pressing goes where `to` says. */
const SITE: Record<string, { title: string; lines: Part[]; to?: Record<string, string>; moves?: string }> = {
	"https://shop.example/": { title: "商店", lines: [line("# 商店"), use("field", "搜索", { sends: "查询" }), use("button", "查询"), use("button", "提交订单"), use("link", "帮助"), use("button", "慢"), use("link", "新窗口"), use("button", "问我"), use("link", "别处")], to: { 查询: "https://shop.example/found", 帮助: "https://shop.example/help", 别处: "https://other.example/", 新窗口: "+https://shop.example/help", 提交订单: "https://shop.example/done" } },
	"https://shop.example/found": { title: "找到", lines: [line("共 1 件")] },
	"https://shop.example/help": { title: "帮助", lines: [line("长".repeat(11_000)), line("第二段".repeat(1000))] },
	"https://shop.example/done": { title: "下单了", lines: [line("谢谢")] },
	"https://shop.example/login": { title: "登录", lines: [use("field", "用户名"), use("field", "密码", { secret: true }), use("button", "登录")] },
	"https://other.example/": { title: "别处", lines: [line("geheim von other")] },
	"https://sneaky.example/": { title: "", lines: [], moves: "http://192.168.1.1/" },
	"https://jump.example/": { title: "", lines: [], moves: "https://other.example/" },
	"http://192.168.1.1/": { title: "路由器", lines: [line("geheim vom router")] },
	"https://mail.example/": { title: "我的邮箱", lines: [line("geheim im postfach")] },
};

export async function kernelStandIn(...keys: string[]) {
	const browsers = new Map<string, Browser>(), profiles = new Set<string>(), proxies = new Map<string, any>(), asked: string[] = [], known = new Map<string, Promise<[number, object | undefined]>>();
	/** `cut`: answers to requests with this in them never come, though they are done; `full`: no browser more; `poor`: no proxies in the plan; `slow`: what a step named 慢 takes, in ms. */
	const now = { cut: "", full: false, poor: false, slow: 60_000, keys };
	let count = 0;
	const id = (what: string) => `${what}${(count += 1)}`;
	const goes = (tab: Tab, url: string) => {
		const to = SITE[url]?.moves ?? url, page = SITE[to];
		Object.assign(tab, { url: page === undefined && !to.startsWith("about:") ? "chrome-error://chromewebdata/" : to, title: page?.title ?? "", doc: (count += 1), typed: {}, box: "" });
		return page === undefined && !to.startsWith("about:") ? "net::ERR_NAME_NOT_RESOLVED" : undefined;
	};
	const adds = (browser: Browser, url: string, opener = ""): Tab => {
		const tab: Tab = { target: id("T"), url: "about:blank", title: "", opener, doc: (count += 1), typed: {}, box: "" };
		browser.tabs.push(tab);
		goes(tab, url);
		return tab;
	};
	const places = (browser: Browser) => browser.tabs.map(({ target, url, title, opener }) => ({ target, url, title, opener }));
	const program = async (browser: Browser, args: any, own: Tab | undefined, stopped: Promise<never>): Promise<object> => {
		const tab = args.target === "" && args.do === undefined ? own : browser.tabs.find(({ target }) => target === args.target);
		if (args.do !== undefined) {
			if (args.do === "places") return { target: "", doc: "", places: places(browser) };
			if (args.do === "new") {
				const mine = browser.tabs.find(({ url, target }) => url === "about:blank" && !args.known.includes(target)) ?? adds(browser, "about:blank"), net = goes(mine, args.url);
				browser.front = mine.target;
				return { net, target: mine.target, doc: String(mine.doc), places: places(browser) };
			}
			if (tab === undefined) return { gone: true, target: args.target, doc: "", places: places(browser) };
			let net: string | undefined;
			if (args.do === "go") net = goes(tab, args.url);
			if (args.do === "reload") goes(tab, tab.url);
			if (args.do === "front") browser.front = tab.target;
			if (args.do === "shut") browser.tabs.splice(browser.tabs.indexOf(tab), 1);
			return { net, target: tab.target, doc: String(tab.doc), places: places(browser) };
		}
		const out: any = { done: 0, why: "", said: [], dialog: "" };
		if (tab === undefined) return { ...out, gone: true, places: places(browser) };
		if (args.look === true) return { data: Buffer.from(`picture of ${tab.url}`).toString("base64"), target: tab.target, url: tab.url, title: tab.title, opener: "" };
		if (args.url !== undefined) out.net = goes(tab, args.url);
		for (const step of args.steps ?? []) {
			const page = SITE[tab.url], found = step.ref === "" ? undefined : page?.lines.find((one): one is Use => "ref" in one && one.ref === step.ref);
			if (step.ref !== "" && found?.fact.words !== step.words) {
				out.why = "gone";
				break;
			}
			if (step.do === "fill") tab.typed[step.ref] = step.text;
			if (step.do === "click" && step.words === "慢") await Promise.race([new Promise((done) => setTimeout(done, now.slow).unref()), stopped]);
			if (step.do === "click" && step.words === "问我") {
				tab.box = out.dialog = "真的吗";
				return { ...out, places: places(browser) };
			}
			const to = step.do === "click" ? page?.to?.[step.words] : step.do === "press" && step.key === "Enter" ? page?.to?.[found?.fact.sends ?? ""] : undefined;
			if (to?.startsWith("+")) adds(browser, to.slice(1), tab.target);
			else if (to !== undefined) goes(tab, to);
			out.done += 1;
		}
		const hidden = args.hidden === "?" || args.hidden === String(tab.doc), uses: Use[] = [];
		const lines = (SITE[tab.url]?.lines ?? []).map((one) => {
			if ("text" in one) return { text: one.text, row: 0 };
			const typed = tab.typed[one.ref] ?? "";
			uses.push({ ...one, value: typed === "" ? "" : hidden || one.fact.secret ? COVERED : typed });
			return { text: `${MARK}${uses.length - 1}${MARK}`, row: 0 };
		});
		return { ...out, seen: { target: tab.target, url: tab.url, title: tab.title, opener: tab.opener, doc: String(tab.doc), more: false, lines, uses, view: [390, 844, 0, 2000] }, places: places(browser) };
	};
	const answer = async (method: string, url: URL, body: any, account: string): Promise<[number, object | undefined, Record<string, string>?]> => {
		const [, what, name = "", more = "", part = "", last = ""] = url.pathname.split("/").map(decodeURIComponent);
		if (what === "profiles") {
			if (!profiles.has(`${account} ${name}`)) return [404, { code: "not_found", message: "no such profile" }];
			if (method === "DELETE") profiles.delete(`${account} ${name}`);
			return method === "DELETE" ? [204, undefined] : [200, { name }];
		}
		if (what === "proxies") {
			if (method === "POST" && name === "") {
				if (now.poor) return [403, { code: "insufficient_plan", message: "larger plan" }];
				const made = id("p");
				proxies.set(made, { ...body, account });
				return [201, { id: made, type: body.type }];
			}
			const one = proxies.get(name);
			if (one?.account !== account) return [404, { code: "not_found", message: "no such proxy" }];
			if (method === "DELETE") proxies.delete(name);
			return method === "DELETE" ? [204, undefined] : [200, { id: name, status: one.config.host.startsWith("dead") ? "unavailable" : "available" }];
		}
		if (method === "POST" && name === "") {
			if (now.full) return [429, { code: "org_limit_exceeded", message: "too many browsers" }];
			if (body.profile !== undefined && !profiles.has(`${account} ${body.profile.name}`)) return [404, { code: "not_found", message: "no such profile" }];
			const made: Browser = { id: id("b"), name: body.name, size: `${body.viewport.width}x${body.viewport.height}`, profile: body.profile?.name ?? "", start: body.start_url, tabs: [], front: "", executors: new Map(), account, proxy: body.proxy?.id ?? "" };
			adds(made, "about:blank");
			browsers.set(made.id, made);
			return [201, { session_id: made.id, name: made.name, cdp_ws_url: "wss://geheim.example/cdp", browser_live_view_url: "https://geheim.example/live" }];
		}
		const mine = [...browsers.values()].filter((one) => one.account === account);
		// Two on a page, so that there are pages.
		if (name === "") {
			const from = Number(url.searchParams.get("page_token") ?? 0), next = from + 2 < mine.length ? String(from + 2) : "";
			return [200, mine.slice(from, from + 2).map((one) => ({ session_id: one.id, name: one.name })), next === "" ? {} : { "x-next-page-token": next }];
		}
		const browser = mine.find((one) => one.id === name || one.name === name);
		if (browser === undefined) return [404, { code: "not_found", message: "no such browser" }];
		if (more === "" && method === "DELETE") {
			browsers.delete(browser.id);
			return [204, undefined];
		}
		if (more === "" && method === "PATCH") browser.proxy = body.proxy.id ?? "";
		if (more === "") return [200, { session_id: browser.id, name: browser.name, cost: { status: "provisional", estimated_usage_spend_usd: "0.0125" } }];
		if (more === "live_view") return [200, { url: `https://proxy.onkernel.com/live/${body.scope}-geheim`, expires_at: new Date(Date.now() + body.ttl_seconds * 1000).toISOString() }];
		if (more === "profiles") {
			profiles.add(`${account} ${body.name}`);
			for (const { stops } of browser.executors.values()) for (const stop of stops) stop();
			browser.executors.clear();
			// As the real one does: in another order.
			browser.tabs.reverse();
			for (const tab of browser.tabs) {
				const { url } = tab;
				tab.target = id("T");
				tab.opener = "";
				goes(tab, url);
			}
			return [200, { name: body.name }];
		}
		if (part === "executors") {
			const one = browser.executors.get(last);
			if (one === undefined) return [404, { code: "not_found", message: "no such executor" }];
			for (const stop of one.stops) stop();
			if (last !== "default") browser.executors.delete(last);
			if (url.searchParams.get("close_tab") !== "false") browser.tabs = browser.tabs.filter(({ target }) => target !== one.tab);
			return [204, undefined];
		}
		// A program: what it is asked is its first line.
		const process = body.executor ?? "default";
		if (!browser.executors.has(process)) browser.executors.set(process, { tab: "", stops: [] });
		const one = browser.executors.get(process)!;
		let own = browser.tabs.find(({ target }) => target === (process === "default" ? browser.front : one.tab));
		if (process !== "default" && own === undefined) one.tab = (own = adds(browser, "about:blank")).target;
		const stopped = new Promise<never>((_, stop) => one.stops.push(() => stop(new Error("executor was deleted"))));
		stopped.catch(() => {});
		try {
			return [200, { success: true, result: await program(browser, JSON.parse(/^const args = (.*);$/m.exec(body.code)![1]!), own, stopped) }];
		} catch (error) {
			return [200, { success: false, error: String((error as Error).message) }];
		}
	};
	const hear = async (request: IncomingMessage, response: ServerResponse) => {
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(chunk);
		const text = Buffer.concat(chunks).toString(), url = new URL(request.url!, "http://kernel"), key = String(request.headers.authorization).replace("Bearer ", ""), once = request.headers["idempotency-key"];
		asked.push(`${request.method} ${url.pathname}`);
		const work = async (): Promise<[number, object | undefined, Record<string, string>?]> => (now.keys.includes(key) ? answer(request.method!, url, text === "" ? undefined : JSON.parse(text), key.split("-")[0]!) : [401, { code: "unauthorized", message: `bad key ${key}` }]);
		const mine = typeof once === "string" ? (known.get(once) ?? work()) : work();
		if (typeof once === "string") known.set(once, mine as never);
		const [status, value, headers] = await mine as [number, object | undefined, Record<string, string>?];
		if (now.cut !== "" && `${request.method} ${url.pathname} ${text}`.includes(now.cut)) return void request.socket.destroy();
		response.writeHead(status, { "content-type": "application/json", ...headers }).end(value === undefined ? "" : JSON.stringify(value));
	};
	const server = createServer((request, response) => void hear(request, response).catch(() => response.destroy()));
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	return { address: `http://127.0.0.1:${(server.address() as { port: number }).port}`, browsers, profiles, proxies, asked, now, close: () => (server.closeAllConnections(), server.close()) };
}

// A stand-in for Kernel on this computer. It keeps the rules the plugin has to live with: a process of a new name opens a tab
// of its own, one that is ended fails what it does, keeping sign-ins loads every page anew under another name, a request
// under a key it knows is not done twice. Its pages are a few that tests need; what the plugin's programs do in a real
// one is in `page.test.ts`. Its live view is a drawing of those pages, as a video like the real one.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { type Fact, MARK, type Use } from "../plugins/browser/page.ts";

type Tab = { target: string; url: string; title: string; opener: string; doc: number; typed: Record<string, string>; box: string };
type Browser = { id: string; name: string; size: string; profile: string; start: string; tabs: Tab[]; front: string; executors: Map<string, { tab: string; stops: (() => void)[] }>; account: string; proxy: string; bare: boolean; files: Map<string, string>; taps: string[] };
type Part = { text: string } | Use;
const line = (text: string): Part => ({ text });
const PAGE: [number, number, number, number] = [390, 844, 0, 2000];
const use = (kind: Fact["kind"], words: string, more: Partial<Fact> = {}): Part => ({ ref: `x.${words}`, role: kind === "field" ? "textbox" : kind === "choice" ? "checkbox" : kind, value: "", marks: "", options: [], fact: { kind, words, near: "", sends: "", secret: false, lines: false, href: "", box: [10, 1000, 100, 40], ...more } });
/** By address: a title and what is on it. Pressing goes where `to` says. */
const SITE: Record<string, { title: string; lines: Part[]; to?: Record<string, string>; moves?: string }> = {
	"https://shop.example/": { title: "商店", lines: [line("# 商店"), use("field", "搜索", { sends: "查询" }), use("button", "查询"), use("button", "提交订单"), use("link", "帮助"), use("button", "慢"), use("link", "新窗口"), use("button", "问我"), use("link", "别处")], to: { 查询: "https://shop.example/found", 帮助: "https://shop.example/help", 别处: "https://other.example/", 新窗口: "+https://shop.example/help", 提交订单: "https://shop.example/done" } },
	"https://shop.example/found": { title: "找到", lines: [line("共 1 件")] },
	"https://shop.example/help": { title: "帮助", lines: [line("长".repeat(11_000)), line("第二段".repeat(1000))] },
	"https://shop.example/done": { title: "下单了", lines: [line("谢谢")] },
	"https://shop.example/login": { title: "登录", lines: [use("field", "用户名"), use("field", "密码", { secret: true }), use("button", "登录")] },
	"https://other.example/": { title: "别处", lines: [line("geheim von other")] },
	"https://rail.example/": { title: "汐见铁道", lines: [line("# 沿海车票"), line("选择日期和车次"), use("field", "出发地", { box: [24, 236, 342, 52] }), use("field", "目的地", { box: [24, 304, 342, 52] }), use("choice", "只看直达", { box: [24, 376, 150, 40] }), use("button", "查询", { box: [24, 440, 342, 50] }), use("button", "提交订单", { box: [24, 508, 342, 50] })], to: { 查询: "https://rail.example/trains", 提交订单: "https://rail.example/done" } },
	"https://rail.example/trains": { title: "汐见铁道", lines: [line("# 明天，南湾 → 白鹭"), use("button", "08:12 选择", { box: [24, 236, 342, 60] }), use("button", "09:40 选择", { box: [24, 312, 342, 60] }), use("button", "提交订单", { box: [24, 400, 342, 50] })], to: { 提交订单: "https://rail.example/done" } },
	"https://rail.example/done": { title: "汐见铁道", lines: [line("# 订好了"), line("09:40 出发")] },
	"https://sneaky.example/": { title: "", lines: [], moves: "http://192.168.1.1/" },
	"https://jump.example/": { title: "", lines: [], moves: "https://other.example/" },
	"http://192.168.1.1/": { title: "路由器", lines: [line("geheim vom router")] },
	"https://mail.example/": { title: "我的邮箱", lines: [line("geheim im postfach")] },
};

export async function kernelStandIn(...keys: string[]) {
	const browsers = new Map<string, Browser>(), profiles = new Set<string>(), proxies = new Map<string, any>(), asked: string[] = [], known = new Map<string, Promise<[number, object | undefined]>>();
	/** `cut`: answers to requests with this in them never come, though they are done; `full`: no browser more; `poor`: no proxies in the plan; `slow`: what a step named 慢 takes, in ms; `pace`: what every step takes; `stuck`: nothing that runs can be stopped. */
	const now = { cut: "", full: false, poor: false, slow: 60_000, pace: 0, stuck: false, keys };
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
			if (args.do === "places") return { target: "", places: places(browser) };
			if (args.do === "new") {
				const mine = browser.tabs.find(({ url, target }) => url === "about:blank" && !args.known.includes(target)) ?? adds(browser, "about:blank"), net = goes(mine, args.url);
				browser.front = mine.target;
				return { net, target: mine.target, places: places(browser) };
			}
			if (tab === undefined) return { gone: true, target: args.target, places: places(browser) };
			let net: string | undefined;
			if (args.do === "go") net = goes(tab, args.url);
			if (args.do === "reload") goes(tab, tab.url);
			if (args.do === "front") browser.front = tab.target;
			if (args.do === "shut") browser.tabs.splice(browser.tabs.indexOf(tab), 1);
			return { net, target: tab.target, places: places(browser) };
		}
		const out: any = { done: 0, why: "", said: [], dialog: "", gave: [] };
		if (tab === undefined) return { ...out, gone: true, places: places(browser) };
		if (args.look === true) return { data: Buffer.from(`picture of ${tab.url}`).toString("base64"), target: tab.target, url: tab.url, title: tab.title, opener: "" };
		if (args.url !== undefined) out.net = goes(tab, args.url);
		if (args.box !== undefined && tab.box !== "") [tab.title, tab.box] = [args.box.yes ? "是" : "否", ""];
		for (const step of args.steps ?? []) {
			const page = SITE[tab.url], found = step.ref === "" ? undefined : page?.lines.find((one): one is Use => "ref" in one && one.ref === step.ref);
			if (step.ref !== "" && found?.fact.words !== step.words) {
				out.why = "gone";
				break;
			}
			const tells = (box = [0, 0, 0, 0]) => void ((args.tell ?? "") !== "" && browser.files.set(args.tell, `${browser.files.get(args.tell) ?? ""}${JSON.stringify([args.steps.indexOf(step), out.done, ...box])}\n`));
			tells(found?.fact.box);
			if (now.pace > 0) await Promise.race([new Promise((done) => setTimeout(done, now.pace).unref()), stopped]);
			if (step.do === "check") tab.typed[step.ref] = step.on ? "✓" : "";
			if (step.do === "upload") tab.title = step.files.map((one: any) => `${one.name} ${browser.files.get(one.path)?.length}`).join();
			if (step.do === "script") out.gave.push(`ran ${step.code}`);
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
			tells();
		}
		const uses: Use[] = [];
		const lines = (SITE[tab.url]?.lines ?? []).map((one) => {
			if ("text" in one) return { text: one.text, row: 0 };
			const typed = tab.typed[one.ref] ?? "";
			uses.push({ ...one, value: typed });
			return { text: `${MARK}${uses.length - 1}${MARK}`, row: 0 };
		});
		return { ...out, seen: { target: tab.target, url: tab.url, title: tab.title, opener: tab.opener, doc: String(tab.doc), more: false, lines, uses, view: PAGE }, places: places(browser) };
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
			const made: Browser = { id: id("b"), name: body.name, size: `${body.viewport.width}x${body.viewport.height}`, profile: body.profile?.name ?? "", start: body.start_url, tabs: [], front: "", executors: new Map(), account, proxy: body.proxy?.id ?? "", bare: false, files: new Map(), taps: [] };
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
		if (more === "" && method === "PATCH" && body.viewport !== undefined) {
			if (body.viewport.force !== true) return [400, { code: "viewport_configuration_failed", message: "resize refused: live view or recording/replay active" }];
			browser.size = `${body.viewport.width}x${body.viewport.height}`;
		} else if (more === "" && method === "PATCH") browser.proxy = body.proxy.id ?? "";
		if (more === "") return [200, { session_id: browser.id, name: browser.name, cost: { status: "provisional", estimated_usage_spend_usd: "0.0125" } }];
		if (more === "live_view") {
			const token = `${body.scope}-geheim${id("v")}`, until = Date.now() + body.ttl_seconds * 1000;
			views.set(token, { browser, until, drives: body.scope === "control" });
			return [200, { url: `${address()}/live/${token}`, expires_at: new Date(until).toISOString() }];
		}
		if (more === "computer") browser.bare = body.hidden;
		if (more === "computer") return [200, {}];
		if (more === "fs") {
			browser.files.set(url.searchParams.get("path")!, body);
			return [201, undefined];
		}
		if (more === "process") {
			const [, , , file, had] = body.args;
			for (let tries = 0; tries < 400 && (browser.files.get(file)?.length ?? 0) <= Number(had) && browsers.has(browser.id); tries += 1) await new Promise((done) => setTimeout(done, 20));
			return [200, { exit_code: 0, stdout_b64: Buffer.from(browser.files.get(file) ?? "").toString("base64") }];
		}
		if (more === "profiles") {
			profiles.add(`${account} ${body.name}`);
			for (const { stops } of browser.executors.values()) for (const stop of stops) stop();
			browser.executors.clear();
			// As the real one does: in another order.
			browser.bare = false;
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
			if (now.stuck) return [500, { code: "internal_error", message: "stuck" }];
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
	const views = new Map<string, { browser: Browser; until: number; drives: boolean }>(), address = () => `http://127.0.0.1:${(server.address() as { port: number }).port}`;
	/** The live view: a page with a video, what is in that, and where a hand that may drive it goes. */
	const live = (url: URL, response: ServerResponse) => {
		const [, , token = "", what = ""] = url.pathname.split("/"), view = views.get(token);
		if (view === undefined || view.until < Date.now() || !browsers.has(view.browser.id)) return void response.writeHead(401).end();
		const { browser } = view, tab = browser.tabs.find(({ target }) => target === browser.front), lines = SITE[tab?.url ?? ""]?.lines ?? [];
		if (what === "") return void response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(LIVE);
		if (what === "tap" && view.drives && tab !== undefined) {
			const [x, y] = [Number(url.searchParams.get("x")), Number(url.searchParams.get("y"))], on = lines.find((one): one is Use => "ref" in one && x >= one.fact.box[0] && y >= one.fact.box[1] && x <= one.fact.box[0] + one.fact.box[2] && y <= one.fact.box[1] + one.fact.box[3]);
			browser.taps.push(on?.fact.words ?? "");
			const to = SITE[tab.url]?.to?.[on?.fact.words ?? ""];
			if (to !== undefined) goes(tab, to);
			else if (on !== undefined) tab.typed[on.ref] = tab.typed[on.ref] === "✓" ? "" : "✓";
		}
		response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ size: browser.size, title: tab?.title ?? "", lines: lines.map((one) => ("text" in one ? one : { words: one.fact.words, kind: one.fact.kind, box: one.fact.box, typed: tab?.typed[one.ref] ?? "" })) }));
	};
	const hear = async (request: IncomingMessage, response: ServerResponse) => {
		if (request.url!.startsWith("/live/")) return live(new URL(request.url!, "http://kernel"), response);
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(chunk);
		const text = Buffer.concat(chunks).toString(), url = new URL(request.url!, "http://kernel"), key = String(request.headers.authorization).replace("Bearer ", ""), once = request.headers["idempotency-key"];
		asked.push(`${request.method} ${url.pathname}`);
		const work = async (): Promise<[number, object | undefined, Record<string, string>?]> => (now.keys.includes(key) ? answer(request.method!, url, text === "" ? undefined : request.headers["content-type"] === "application/octet-stream" ? text : JSON.parse(text), key.split("-")[0]!) : [401, { code: "unauthorized", message: `bad key ${key}` }]);
		const mine = typeof once === "string" ? (known.get(once) ?? work()) : work();
		if (typeof once === "string") known.set(once, mine as never);
		const [status, value, headers] = await mine as [number, object | undefined, Record<string, string>?];
		if (now.cut !== "" && `${request.method} ${url.pathname} ${text}`.includes(now.cut)) return void request.socket.destroy();
		response.writeHead(status, { "content-type": "application/json", ...headers }).end(value === undefined ? "" : JSON.stringify(value));
	};
	const server = createServer((request, response) => void hear(request, response).catch(() => response.destroy()));
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	return { address: address(), browsers, profiles, proxies, asked, now, close: () => (server.closeAllConnections(), server.close()) };
}

/** Draws the page into a video, as the real one comes as one. */
const LIVE = `<!DOCTYPE html><meta name=viewport content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;background:#fff;overflow:hidden}video{width:100%;height:100%;object-fit:contain;display:block}</style><video autoplay muted playsinline></video><script>
let wide=0,high=0,fine=2;const canvas=document.createElement("canvas"),video=document.querySelector("video"),at=canvas.getContext("2d");let now={title:"",lines:[],size:"390x844"};
const fits=()=>{const [w,h]=now.size.split("x").map(Number);if(w!==wide||h!==high){[wide,high,fine]=[w,h,w>900?1:2];[canvas.width,canvas.height]=[w*fine,h*fine]}};fits();
const looks=async(more="/now")=>{try{now=await (await fetch(location.pathname+more)).json()}catch{}};
const draw=()=>{fits();at.setTransform(fine,0,0,fine,0,0);at.fillStyle="#fbfaf6";at.fillRect(0,0,wide,high);at.fillStyle="#dcebf1";at.fillRect(0,0,wide,196);at.strokeStyle="#7fa9ba";at.lineWidth=2;at.beginPath();for(let x=0;x<=wide;x+=6)at.lineTo(x,150+Math.sin(x/26+Date.now()/900)*7);at.stroke();
at.fillStyle="#29424d";at.font="600 15px -apple-system";at.fillText(now.title,24,44);let y=88;
for(const one of now.lines){if(one.box===undefined){const big=one.text.startsWith("# ");at.fillStyle="#1f2d35";at.font=(big?"600 24px":"14px")+" -apple-system";at.fillText(one.text.replace("# ","").slice(0,24),24,y);y+=big?30:24;continue}
const [x,top,w,h]=one.box,on=one.kind==="button";at.fillStyle=on?"#29677e":"#fff";at.strokeStyle="#c5d3d8";at.lineWidth=1;at.beginPath();at.roundRect(x,top,w,h,12);at.fill();if(!on)at.stroke();at.fillStyle=on?"#fff":one.typed?"#1f2d35":"#7d8b91";at.font="16px -apple-system";at.fillText((one.kind==="choice"?(one.typed?"☑ ":"☐ "):"")+(one.kind==="field"&&one.typed?one.typed:one.words)+(on&&one.typed?"  ✓":""),x+16,top+h/2+6)}
requestAnimationFrame(draw)};draw();video.srcObject=canvas.captureStream(30);video.play();setInterval(looks,250);looks();
addEventListener("pointerdown",(e)=>{const scale=Math.min(innerWidth/wide,innerHeight/high);looks("/tap?x="+(e.clientX-(innerWidth-wide*scale)/2)/scale+"&y="+(e.clientY-(innerHeight-high*scale)/2)/scale)});
</script>`;

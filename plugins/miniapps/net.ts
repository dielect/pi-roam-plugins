// What a mini app asks of the network, which this server does for it: what it may be, what a person is asked to allow, and the
// requests themselves. Every one of them goes to an address a person allowed, and to nothing else.
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request as plain } from "node:http";
import { request as safe } from "node:https";
import { BlockList, isIP } from "node:net";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import { Refusal } from "./data.ts";
import type { Asked, Command, Net, Source } from "./live.ts";

const NEAR = new BlockList(), NEVER = new BlockList();
for (const [net, bits] of [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["100.64.0.0", 10]] as const) NEAR.addSubnet(net, bits, "ipv4");
NEAR.addSubnet("fc00::", 7, "ipv6");
// This server itself, and what its provider tells it alone.
for (const [net, bits] of [["0.0.0.0", 8], ["127.0.0.0", 8], ["169.254.0.0", 16], ["100.100.100.200", 32], ["224.0.0.0", 3]] as const) NEVER.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["fe80::", 10], ["fd00:ec2::254", 128], ["ff00::", 8], ["64:ff9b::", 96], ["2002::", 16]] as const) NEVER.addSubnet(net, bits, "ipv6");
/** Written as IPv6, it is still the same IPv4 address. */
const four = (address: string) => /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1] ?? address;
const within = (list: BlockList, given: string) => { const address = four(given); return list.check(address, isIP(address) === 6 ? "ipv6" : "ipv4"); };
const hostOf = (origin: string) => new URL(origin).hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();

const never = (host: string) => /(^|\.)localhost$|^metadata(\.google\.internal)?$/.test(host) || (isIP(host) !== 0 && within(NEVER, host));
/** By its name alone. */
const nearby = (host: string) => (isIP(host) !== 0 ? within(NEAR, host) : !host.includes(".") || /\.(local|lan|home|internal|intranet|home\.arpa)$/.test(host));
/** Whether it lies in the network this server is in, as far as its name or an answer to that tells. */
export async function near(origin: string): Promise<boolean> {
	const host = hostOf(origin);
	if (nearby(host)) return true;
	if (isIP(host) !== 0) return false;
	return (await lookup(host, { all: true }).catch(() => [])).some(({ address }) => within(NEAR, address));
}

const HOLES = /\{([^{}]*)\}/g;
/** The site alone, which is always written out. */
export const originOf = (url: string) => new URL(url.replace(HOLES, "0")).origin;
const nameOf = (secret: Source["secret"]) => (typeof secret === "string" ? secret : secret?.name);
const OURS = new Set(["host", "cookie", "authorization", "proxy-authorization", "content-length", "transfer-encoding", "connection", "upgrade", "te", "trailer"]);

/** What is wrong with it, in words for its author. `receives`: what it says it does with an answer. */
export function wrongs(net: Net, receives: readonly string[]): string[] {
	const found: string[] = [], { sources = {}, commands = {} } = net;
	const no = (text: string) => void found.push(text);
	const address = (where: string, url: string, headers: Readonly<Record<string, string>> | undefined, secret: Source["secret"]) => {
		const site = /^(https?):\/\/([^/?#]*)/i.exec(url);
		if (site === null || !URL.canParse(url.replace(HOLES, "0"))) return no(`${where}/url: a whole address, "https://…" or "http://…"`);
		if (/[{}@]/.test(site[2]!)) return no(`${where}/url: the site is written out, without a name or password in it; only what comes after it may have {params}`);
		if (never(hostOf(originOf(url)))) no(`${where}/url: this server itself can't be asked; give the address it has in its network`);
		for (const name of Object.keys(headers ?? {})) if (OURS.has(name.toLowerCase()) || !/^[\w-]+$/.test(name)) no(`${where}/headers: ${name} is not yours to set; for a key use \`secret\``);
		if (/(api_?key|token|secret|password|appid)=[^{&]{6,}/i.test(url)) no(`${where}/url: a key is never written here. Give \`secret: { name, query: "…" }\` and the person types it in the app`);
		if (typeof secret === "object" && secret.header !== undefined && !/^[\w-]+$/.test(secret.header)) no(`${where}/secret: "${secret.header}" is no header`);
	};
	if (Object.keys(sources).length > 10) no("sources: 10 at most");
	if (Object.keys(commands).length > 40) no("commands: 40 at most; those that only differ in a value are one, with a param");
	for (const [name, one] of Object.entries(sources)) {
		address(`sources/${name}`, one.url, one.headers, one.secret);
		if (/[{}]/.test(one.url)) no(`sources/${name}/url: it is always the same; there are no params in it`);
		if (!receives.includes(name)) no(`receive/${name}: say what its answer means for the data: \`receive: { ${name}: ({ lists, values }, answer) => { … } }\``);
	}
	for (const name of receives) if (!Object.hasOwn(sources, name)) no(`receive/${name}: there is no source of that name`);
	for (const [name, one] of Object.entries(commands)) {
		address(`commands/${name}`, one.url, one.headers, one.secret);
		for (const [, hole] of one.url.matchAll(HOLES)) if (!Object.hasOwn(one.params ?? {}, hole!)) no(`commands/${name}/url: {${hole}} is not in its \`params\``);
		if (one.then !== undefined && !Object.hasOwn(sources, one.then)) no(`commands/${name}/then: there is no source "${one.then}"`);
		if (one.careful !== true && /锁|车库|门禁|燃气|煤气|阀|支付|付款|转账|\b(un)?lock|garage|\bgas\b|valve|\bpay/i.test(`${one.title} ${one.url} ${name}`)) no(`commands/${name}: "${one.title}" can do harm: give it \`careful: true\`, and the person confirms it each time with their face`);
	}
	return found;
}

/** The params a command goes with, or a refusal. */
export function filled(name: string, command: Command, given: Readonly<Record<string, unknown>>): { url: string; body: string | undefined; type: string | undefined } {
	const kinds = command.params ?? {}, left = new Map<string, string | number | boolean>();
	const no = (text: string): never => { throw new Refusal(`call("${name}"): ${text}`); };
	for (const key of Object.keys(given)) if (!Object.hasOwn(kinds, key)) no(`it has no param "${key}"`);
	for (const [key, kind] of Object.entries(kinds)) {
		const value = given[key];
		const fits = Array.isArray(kind) ? kind.includes(value as never) : typeof kind === "object" ? typeof value === "number" && value >= kind.min && value <= kind.max : kind === "text" ? typeof value === "string" && value.length <= 4000 : kind === "number" ? typeof value === "number" && Number.isFinite(value) : typeof value === "boolean";
		if (!fits) no(`${key} is ${JSON.stringify(kind)}, and ${JSON.stringify(value)?.slice(0, 60)} is none`);
		left.set(key, value as never);
	}
	const url = command.url.replace(HOLES, (_, hole: string) => { const value = String(given[hole]); left.delete(hole); return /^\.{1,2}$/.test(value) ? no(`${hole} can't be "${value}"`) : encodeURIComponent(value); });
	const how = command.method === "GET" || command.method === "DELETE" ? command.body ?? "none" : command.body ?? "json";
	if (left.size > 0 && how === "none") {
		const to = new URL(url);
		for (const [key, value] of left) to.searchParams.set(key, String(value));
		return { url: to.href, body: undefined, type: undefined };
	}
	if (how === "none") return { url, body: undefined, type: undefined };
	return how === "form" ? { url, body: new URLSearchParams([...left].map(([key, value]) => [key, String(value)])).toString(), type: "application/x-www-form-urlencoded" } : { url, body: JSON.stringify(Object.fromEntries(left)), type: "application/json" };
}

/** What a person allowed an address: `print` stands for all it is asked for. */
export type Allowed = { readonly print: string; readonly near: boolean; readonly careful: readonly string[] };
const sorted = (value: unknown): unknown => (Array.isArray(value) ? value.map(sorted) : typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, sorted(one)])) : value);
/** Where the secret of that name for that address is. */
export const slot = (origin: string, name: string) => `${origin} ${name}`;
export function asked({ sources = {}, commands = {} }: Net, nears: Readonly<Record<string, boolean>>, allowed: Readonly<Record<string, Allowed>>, tokens: Readonly<Record<string, string>>): Asked[] {
	const all = new Map<string, { sources: [string, Source][]; commands: [string, Command][] }>();
	const of = (url: string) => { const origin = originOf(url); return all.get(origin) ?? all.set(origin, { sources: [], commands: [] }).get(origin)!; };
	for (const one of Object.entries(sources)) of(one[1].url).sources.push(one);
	for (const one of Object.entries(commands)) of(one[1].url).commands.push(one);
	return [...all].map(([origin, { sources, commands }]) => {
		// `then` and the like change nothing about what goes there.
		const print = createHash("sha256").update(JSON.stringify(sorted({ sources, commands }))).digest("hex").slice(0, 24), mine = allowed[origin], isNear = nears[origin] ?? false;
		const names = new Set([...sources, ...commands].map(([, one]) => nameOf(one.secret)).filter((name) => name !== undefined));
		const secrets = [...names].map((name) => ({ name, had: tokens[slot(origin, name)] !== undefined }));
		return {
			origin, print, near: isNear, allowed: mine?.print === print && mine.near === isNear && secrets.every(({ had }) => had), secrets,
			reads: sources.map(([name, one]) => ({ name, title: one.title ?? name, url: one.url, every: one.every ?? 0, always: one.always === true })),
			sends: commands.map(([name, one]) => ({ name, title: one.title, method: one.method, url: one.url, params: Object.entries(one.params ?? {}).map(([key, kind]) => `${key}: ${Array.isArray(kind) ? kind.join(" / ") : typeof kind === "object" ? `${kind.min}–${kind.max}` : { text: "任意文字", number: "任意数字", bool: "开 / 关" }[kind]}`).join("，"), careful: one.careful === true || mine?.careful.includes(name) === true })),
		};
	});
}

const MOST = 1024 * 1024, LONGEST = 10_000;
export type Sent = { readonly method: string; readonly url: string; readonly near: boolean; readonly headers?: Readonly<Record<string, string>>; readonly body?: string; readonly type?: string; readonly secret?: Source["secret"]; readonly value?: string };
/** Nothing is known of whether it arrived. */
export class Lost extends Error {}

/** One request, and what came back, as text. Never to another site than the one it is for, wherever that sends it. */
export async function send({ method, url, near: allowedNear, headers = {}, body, type, secret, value }: Sent, signal?: AbortSignal): Promise<string> {
	const signed = new Headers(headers), to = new URL(url), origin = to.origin;
	if (type !== undefined) signed.set("content-type", type);
	if (!signed.has("accept")) signed.set("accept", "application/json, text/plain;q=0.9, */*;q=0.5");
	signed.set("user-agent", "mini-app");
	signed.set("accept-encoding", "gzip, deflate, br");
	if (secret !== undefined && value !== undefined) {
		if (/[\r\n\0]/.test(value)) throw new Refusal("密钥里不能有换行");
		if (typeof secret === "object" && secret.query !== undefined) to.searchParams.set(secret.query, value);
		else if (typeof secret === "object" && secret.header !== undefined) signed.set(secret.header, `${secret.prefix ?? ""}${value}`);
		else signed.set("authorization", `${typeof secret === "object" ? secret.prefix ?? "Bearer " : "Bearer "}${value}`);
	}
	const ends = AbortSignal.any([AbortSignal.timeout(LONGEST), ...(signal === undefined ? [] : [signal])]);
	for (let hops = 0, next = to; ; hops += 1) {
		const { status, place, text } = await once(method, next, Object.fromEntries(signed), body, allowedNear, ends);
		if (status >= 200 && status < 300) return text;
		// Read elsewhere on the same site; what does something is never done twice.
		if (method === "GET" && place !== undefined && [301, 302, 303, 307, 308].includes(status) && hops < 3 && URL.canParse(place, next)) {
			const there = new URL(place, next);
			if (there.origin === origin) { next = there; continue; }
			throw new Refusal(`它转去了另一个网站 ${there.host}，没有跟过去`);
		}
		throw new Refusal(status === 401 || status === 403 ? `对方不认这个密钥（${status}）` : `对方答复了错误 ${status}`);
	}
}

async function once(method: string, to: URL, headers: Record<string, string>, body: string | undefined, allowedNear: boolean, signal: AbortSignal): Promise<{ status: number; place: string | undefined; text: string }> {
	const host = hostOf(to.origin), found = isIP(host) !== 0 ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true }).catch(() => []);
	if (found.length === 0) throw new Refusal(`找不到 ${host}`);
	const usable = found.filter(({ address }) => !within(NEVER, address));
	if (usable.length === 0 || never(host)) throw new Refusal(`${host} 指向这台服务器自己，不能连接`);
	// Allowed as an address outside, it is not let in here by another answer to its name.
	if (!allowedNear && usable.some(({ address }) => within(NEAR, address))) throw new Refusal(`${host} 在服务器所在的内网里，需要重新同意`);
	return new Promise((done, fail) => {
		let sent = false;
		const why = (error: NodeJS.ErrnoException) => {
			if (error instanceof Refusal) return fail(error);
			const code = error.code ?? "", late = signal.aborted;
			// Before it had the request there is no doubt.
			if (["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "EHOSTDOWN"].includes(code)) return fail(new Refusal(`连不上 ${to.host}`));
			if (/CERT|SELF_SIGNED|TLS|SSL/.test(code)) return fail(new Refusal(`${to.host} 的证书不可信`));
			fail(sent && method !== "GET" ? new Lost(`${to.host} 没有答复，不确定有没有成功`) : new Refusal(late ? `${to.host} 太久没有答复` : `连不上 ${to.host}`));
		};
		// The very addresses that were looked at: a second question could have another answer.
		const asks = (to.protocol === "https:" ? safe : plain)(to, { method, headers: { ...headers, ...(body === undefined ? {} : { "content-length": String(Buffer.byteLength(body)) }) }, signal, agent: false, lookup: (_host: string, options: any, back: any) => (options?.all === true ? back(null, usable) : back(null, usable[0]!.address, usable[0]!.family)) } as never, (answer) => {
			const parts: Buffer[] = [];
			let size = 0;
			answer.on("data", (part: Buffer) => { size += part.length; if (size > MOST) asks.destroy(new Refusal("答复超过 1 MB")); else parts.push(part); });
			answer.on("error", why);
			answer.on("end", () => {
				try {
					const raw = Buffer.concat(parts), how = String(answer.headers["content-encoding"] ?? "").toLowerCase(), most = { maxOutputLength: MOST };
					const bytes = how === "gzip" ? gunzipSync(raw, most) : how === "br" ? brotliDecompressSync(raw, most) : how === "deflate" ? inflateSync(raw, most) : raw;
					done({ status: answer.statusCode ?? 0, place: answer.headers.location, text: bytes.toString("utf8") });
				} catch { fail(new Refusal("答复读不出来，或者超过 1 MB")); }
			});
		});
		asks.on("error", why);
		asks.on("finish", () => (sent = true));
		asks.end(body);
	});
}

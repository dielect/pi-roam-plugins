// What a mini app asks of the network, which the phone does by itself: what it may be, and what a person is asked to allow.
import { createHash } from "node:crypto";
import { BlockList, isIP } from "node:net";
import type { Asked, Command, Net, Source } from "./live.ts";

const NEAR = new BlockList(), NEVER = new BlockList();
for (const [net, bits] of [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["100.64.0.0", 10], ["169.254.0.0", 16]] as const) NEAR.addSubnet(net, bits, "ipv4");
NEAR.addSubnet("fc00::", 7, "ipv6");
NEAR.addSubnet("fe80::", 10, "ipv6");
for (const [net, bits] of [["0.0.0.0", 8], ["127.0.0.0", 8]] as const) NEVER.addSubnet(net, bits, "ipv4");
NEVER.addSubnet("::", 127, "ipv6");
const MANY = new BlockList();
MANY.addSubnet("224.0.0.0", 4, "ipv4");
MANY.addAddress("255.255.255.255", "ipv4");
MANY.addSubnet("ff00::", 8, "ipv6");
/** Written as IPv6, it is still the same IPv4 address. */
const four = (address: string) => /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1] ?? address;
const within = (list: BlockList, given: string) => { const address = four(given); return isIP(address) !== 0 && list.check(address, isIP(address) === 6 ? "ipv6" : "ipv4"); };
const hostOf = (origin: string) => new URL(origin).hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
/** Whether it is in a network at home or at work, as far as its name tells. */
export const near = (origin: string) => { const host = hostOf(origin); return isIP(host) !== 0 ? within(NEAR, host) : !host.includes(".") || /\.(local|lan|home|internal|intranet|home\.arpa)$/.test(host); };

const HOLES = /\{([^{}]*)\}/g;
const PORTS: Readonly<Record<string, string>> = { mqtt: "1883", mqtts: "8883" };
type Way = "http" | "ws" | "mqtt" | "udp";
/** How it is talked to, or undefined: in no way there is. */
const WAYS: Readonly<Record<string, Way>> = { http: "http", https: "http", ws: "ws", wss: "ws", mqtt: "mqtt", mqtts: "mqtt", udp: "udp" };
const wayOf = (url: string): Way | undefined => WAYS[/^(\w+):\/\//.exec(url)?.[1]?.toLowerCase() ?? ""];
/** Whether an app of before 1.2 knows what to do with it. */
export const isHttp = (url: string) => wayOf(url) === "http";
/** The site alone, which is always written out. To URL an mqtt: or udp: one is none: no number in it is read, and no port is known. */
export const originOf = (url: string) => {
	const way = wayOf(url);
	if (way !== "mqtt" && way !== "udp") return new URL(url.replace(HOLES, "0")).origin;
	const [, scheme = "", host = "", port] = /^(\w+):\/\/(\[[^\]]*\]|[^:/?#]*)(?::(\d+))?(?=[/?#]|$)/.exec(url) ?? [], kind = scheme.toLowerCase();
	return `${kind}://${new URL(`http://${host}`).hostname}${port === undefined && PORTS[kind] === undefined ? "" : `:${port === undefined ? PORTS[kind] : Number(port)}`}`;
};
const listed = (texts: string | readonly string[] | undefined): readonly string[] => (texts === undefined ? [] : typeof texts === "string" ? [texts] : texts);
/** In a message, which may well be JSON, only a name in braces is a hole. */
const NAMES = /\{(\w+)\}/g;
const holesOf = (text: string) => [...text.matchAll(NAMES)].map(([, name]) => name!);
const nameOf = (secret: Source["secret"]) => (typeof secret === "string" ? secret : secret?.name);
const OURS = new Set(["host", "cookie", "authorization", "proxy-authorization", "content-length", "transfer-encoding", "connection", "upgrade", "te", "trailer"]);

/**
 * What is wrong with it, in words for its author. `reads` and `calls`: what the code has of `@Source`, and what it calls by
 * name; `kept`: what it has of `@Shared` and `@Local`, whose values an address that is read may have in it.
 */
export function wrongs(net: Net, reads: readonly string[], calls: readonly string[], kept: readonly string[] = []): string[] {
	const found: string[] = [], { sources = {}, commands = {} } = net;
	const no = (text: string) => void found.push(text);
	const address = (where: string, url: string, headers: Readonly<Record<string, string>> | undefined, secret: Source["secret"]) => {
		const site = /^(https?|wss?|mqtts?|udp):\/\/([^/?#]*)(.*)$/is.exec(url), way = wayOf(url);
		if (site !== null && /[{}@]/.test(site[2]!)) return no(`${where}/url: the site is written out, without a name or password in it; only what comes after it may have a {name}`);
		const plain = way === "mqtt" || way === "udp";
		if (site === null || !URL.canParse(plain ? `http://${site[2]}` : url.replace(HOLES, "0"))) return no(`${where}/url: a whole address, "https://…" or "http://…", "wss://…" or "ws://…", "mqtt://host/a/topic" or "udp://host:port"`);
		const host = hostOf(originOf(url));
		if (/(^|\.)localhost$/.test(host) || within(NEVER, host)) no(`${where}/url: it is the phone that asks, and that would be the phone itself; give the address it has in its network`);
		if (way === "ws" && site[3]!.includes("#")) no(`${where}/url: a WebSocket's address has no #`);
		if (way === "mqtt") {
			const topic = topicOf(site[3]!);
			if (topic === undefined || topic === "" || site[3]!.includes("?")) no(`${where}/url: what comes after the site is the topic, "mqtt://host/a/topic"; a ? in it is written %3F`);
			else if (/[+#\0]/.test(topic)) no(`${where}/url: one topic, written out, without + or #; another topic is another source`);
		}
		if (way === "udp") {
			if (!/:\d+$/.test(site[2]!)) no(`${where}/url: UDP needs its port, "udp://host:port"`);
			if (site[3] !== "" && site[3] !== "/") no(`${where}/url: UDP has only a host and a port; what is sent goes into \`${where.startsWith("sources") ? "send" : "text"}\``);
			if (within(MANY, host) || (isIP(four(host)) === 4 && four(host).endsWith(".255"))) no(`${where}/url: iOS doesn't let the app send to a whole network at once (broadcast, multicast); give the device's own address`);
		}
		if (plain && headers !== undefined) no(`${where}/headers: only HTTP and WebSocket have them`);
		for (const name of Object.keys(headers ?? {})) if (OURS.has(name.toLowerCase()) || !/^[\w-]+$/.test(name)) no(`${where}/headers: ${name} is not yours to set; for a key use \`secret\``);
		if (/(api_?key|token|secret|password|appid)=[^{&]{6,}/i.test(url)) no(`${where}/url: a key is never written here. Give \`secret: { name, query: "…" }\` and the person types it in the app`);
		if (typeof secret === "object" && secret.header !== undefined && !/^[\w-]+$/.test(secret.header)) no(`${where}/secret: "${secret.header}" is no header`);
		if (typeof secret === "object" && secret.user !== undefined && way !== "mqtt") no(`${where}/secret: \`user\` is for mqtt:// alone`);
		if (typeof secret === "object" && plain && (secret.header ?? secret.prefix ?? secret.query) !== undefined) no(`${where}/secret: there is no header or query here; ${way === "mqtt" ? "the key is the password, and `user` who it is of" : "the key goes where {secret} stands in what is sent"}`);
	};
	/** What is said there: `texts` by where they stand, `filled` what else may be in them. */
	const messages = (where: string, url: string, secret: Source["secret"], texts: readonly (readonly [place: string, text: string, filled: Readonly<Record<string, unknown>>])[]) => {
		const way = wayOf(url), signs = texts.some(([, text]) => holesOf(text).includes("secret"));
		for (const [place, text, filled] of texts) {
			for (const hole of holesOf(text)) if (hole !== "secret" && !Object.hasOwn(filled, hole)) no(`${where}/${place}: {${hole}} ${place === "text" ? "is not in its `params`" : "is nothing it can have; only {secret} is filled in there"}`);
			if (/(api_?key|token|secret|password)["']?\s*[:=]\s*["']?[^{"'&\s]{6,}/i.test(text)) no(`${where}/${place}: a key is never written here. Give \`secret: "name"\`, write {secret} where it goes, and the person types it in the app`);
			// As it is said with something in every hole.
			if (/^\s*(\{\s*"|\[\s*[[{"\d])/.test(text) && !isJson(text.replace(NAMES, (hole, name) => sample(filled[name]) ?? (name === "secret" ? "x" : hole)))) no(`${where}/${place}: with its {names} filled in this is no JSON; one that is a text stands in quotes, "{name}"`);
		}
		if (signs && secret === undefined) no(`${where}: {secret} needs \`secret\`, the name of the key the person types`);
		if (signs && way === "mqtt") no(`${where}: {secret} is not for MQTT, where the key is the password: give \`secret: { name, user }\``);
		if (signs && typeof secret === "object" && (secret.header ?? secret.prefix ?? secret.query) !== undefined) no(`${where}/secret: the key goes where {secret} stands, or into a header or query, not both`);
		if (!signs && way === "udp" && secret !== undefined) no(`${where}/secret: UDP has no place for a key but {secret} in what is sent`);
	};
	if (Object.keys(sources).length > 10) no("sources: 10 at most");
	if (Object.keys(commands).length > 40) no("commands: 40 at most; those that only differ in a value are one, with a param");
	for (const [name, one] of Object.entries(sources)) {
		address(`sources/${name}`, one.url, one.headers, one.secret);
		for (const [, hole] of one.url.matchAll(HOLES)) if (!kept.includes(hole!)) no(`sources/${name}/url: {${hole}} is no @Shared or @Local var of the code`);
		const way = wayOf(one.url);
		if (way === "http" && one.send !== undefined) no(`sources/${name}/send: an address that is read by HTTP is sent nothing; that is for ws:// and udp://`);
		if (way === "mqtt" && one.send !== undefined) no(`sources/${name}/send: MQTT is subscribed to its topic by itself; to send something is a command`);
		if (way === "udp" && one.send === undefined) no(`sources/${name}/send: what the device is asked with is missing; its first answer is the value`);
		if ((way === "ws" || way === "mqtt") && one.every !== undefined) no(`sources/${name}/every: this is heard as it comes, and never asked for again: leave it out`);
		if (way !== "http") messages(`sources/${name}`, one.url, one.secret, listed(one.send).map((text) => ["send", text, {}]));
		if (!reads.includes(name)) no(`sources/${name}: nothing reads it; the code needs \`@Source var ${name}: …?\``);
	}
	for (const name of reads) if (!Object.hasOwn(sources, name)) no(`@Source var ${name}: \`network.sources\` has no "${name}"`);
	for (const name of new Set(calls)) if (!Object.hasOwn(commands, name)) no(`call("${name}"): \`network.commands\` has no "${name}"`);
	for (const [name, one] of Object.entries(commands)) {
		address(`commands/${name}`, one.url, one.headers, one.secret);
		for (const [, hole] of one.url.matchAll(HOLES)) if (!Object.hasOwn(one.params ?? {}, hole!)) no(`commands/${name}/url: {${hole}} is not in its \`params\``);
		const way = wayOf(one.url), params = one.params ?? {};
		if (way === "http" && one.method === "SEND") no(`commands/${name}/method: SEND is for ws://, mqtt:// and udp://; here it is GET, POST, PUT, PATCH or DELETE`);
		if (way === "http" && (one.text !== undefined || one.send !== undefined)) no(`commands/${name}: \`text\` and \`send\` are for ws://, mqtt:// and udp://; by HTTP its params go into the url or the body`);
		if (way !== undefined && way !== "http") {
			if (one.method !== "SEND") no(`commands/${name}/method: by ${/^\w+/.exec(one.url)![0]}:// it is "SEND"`);
			if (one.body !== undefined) no(`commands/${name}/body: that is HTTP's; what is sent here is \`text\`, or without it the params as JSON`);
			if (one.send !== undefined && way !== "ws") no(`commands/${name}/send: only a WebSocket is told something before; what is sent is \`text\``);
			for (const param of Object.keys(params)) {
				if (param === "secret" || !/^\w+$/.test(param)) no(`commands/${name}/params: ${param} can't be filled in; a name is of a–z, 0–9 and _, and {secret} is the key's`);
				else if (one.text !== undefined && !one.text.includes(`{${param}}`) && !one.url.includes(`{${param}}`)) no(`commands/${name}/params: ${param} is nowhere in its \`text\` or \`url\``);
			}
			if (one.text === undefined && Object.keys(params).every((param) => one.url.includes(`{${param}}`))) no(`commands/${name}/text: what it sends is missing`);
			messages(`commands/${name}`, one.url, one.secret, [...listed(one.send).map((text) => ["send", text, {}] as const), ...(one.text === undefined ? [] : [["text", one.text, params] as const])]);
		}
		if (one.careful !== true && /锁|车库|门禁|燃气|煤气|阀|支付|付款|转账|\b(un)?lock|garage|\bgas\b|valve|\bpay/i.test(`${one.title} ${one.url} ${way === "mqtt" ? topicOf(one.url.replace(/^\w+:\/\/[^/]*/, "")) ?? "" : ""} ${one.text ?? ""} ${name}`)) no(`commands/${name}: "${one.title}" can do harm: give it \`careful: true\`, and the person confirms it each time with their face`);
	}
	return found;
}
/** Undefined: it can't be read. */
function topicOf(path: string): string | undefined { try { return decodeURIComponent(path.replace(/^\//, "")); } catch { return undefined; } }
const isJson = (text: string) => { try { JSON.parse(text); return true; } catch { return false; } };
/** One of what a param may be, as it stands in a message. */
const sample = (kind: unknown): string | undefined => (kind === undefined ? undefined : Array.isArray(kind) ? String(kind[0]).replace(/["\\]/g, "") : kind === "text" ? "x" : kind === "bool" ? "true" : "1");

/** What a person allowed an address: `print` stands for all it is asked for. */
export type Allowed = { readonly print: string; readonly careful: readonly string[] };
const sorted = (value: unknown): unknown => (Array.isArray(value) ? value.map(sorted) : typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, sorted(one)])) : value);
export function asked({ sources = {}, commands = {} }: Net, allowed: Readonly<Record<string, Allowed>>): Asked[] {
	const all = new Map<string, { sources: [string, Source][]; commands: [string, Command][] }>();
	const of = (url: string) => { const origin = originOf(url); return all.get(origin) ?? all.set(origin, { sources: [], commands: [] }).get(origin)!; };
	for (const one of Object.entries(sources)) of(one[1].url).sources.push(one);
	for (const one of Object.entries(commands)) of(one[1].url).commands.push(one);
	return [...all].map(([origin, { sources, commands }]) => {
		const print = createHash("sha256").update(JSON.stringify(sorted({ sources, commands }))).digest("hex").slice(0, 24), mine = allowed[origin];
		return {
			origin, print, near: near(origin), allowed: mine?.print === print, secrets: [...new Set([...sources, ...commands].map(([, one]) => nameOf(one.secret)).filter((name) => name !== undefined))],
			reads: sources.map(([name, one]) => ({ name, title: one.title ?? name, url: one.url, every: one.every ?? 0, ...(one.send === undefined ? {} : { send: [...listed(one.send)] }) })),
			sends: commands.map(([name, one]) => ({ name, title: one.title, method: one.method, url: one.url, params: Object.entries(one.params ?? {}).map(([key, kind]) => `${key}: ${Array.isArray(kind) ? kind.join(" / ") : typeof kind === "object" ? `${kind.min}–${kind.max}` : { text: "任意文字", number: "任意数字", bool: "开 / 关" }[kind]}`).join("，"), careful: one.careful === true || mine?.careful.includes(name) === true, ...(one.text === undefined ? {} : { text: one.text }), ...(one.send === undefined ? {} : { send: [...listed(one.send)] }) })),
		};
	});
}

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
/** Written as IPv6, it is still the same IPv4 address. */
const four = (address: string) => /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1] ?? address;
const within = (list: BlockList, given: string) => { const address = four(given); return isIP(address) !== 0 && list.check(address, isIP(address) === 6 ? "ipv6" : "ipv4"); };
const hostOf = (origin: string) => new URL(origin).hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
/** Whether it is in a network at home or at work, as far as its name tells. */
export const near = (origin: string) => { const host = hostOf(origin); return isIP(host) !== 0 ? within(NEAR, host) : !host.includes(".") || /\.(local|lan|home|internal|intranet|home\.arpa)$/.test(host); };

const HOLES = /\{([^{}]*)\}/g;
/** The site alone, which is always written out. */
export const originOf = (url: string) => new URL(url.replace(HOLES, "0")).origin;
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
		const site = /^(https?):\/\/([^/?#]*)/i.exec(url);
		if (site === null || !URL.canParse(url.replace(HOLES, "0"))) return no(`${where}/url: a whole address, "https://…" or "http://…"`);
		if (/[{}@]/.test(site[2]!)) return no(`${where}/url: the site is written out, without a name or password in it; only what comes after it may have a {name}`);
		const host = hostOf(originOf(url));
		if (/(^|\.)localhost$/.test(host) || within(NEVER, host)) no(`${where}/url: it is the phone that asks, and that would be the phone itself; give the address it has in its network`);
		for (const name of Object.keys(headers ?? {})) if (OURS.has(name.toLowerCase()) || !/^[\w-]+$/.test(name)) no(`${where}/headers: ${name} is not yours to set; for a key use \`secret\``);
		if (/(api_?key|token|secret|password|appid)=[^{&]{6,}/i.test(url)) no(`${where}/url: a key is never written here. Give \`secret: { name, query: "…" }\` and the person types it in the app`);
		if (typeof secret === "object" && secret.header !== undefined && !/^[\w-]+$/.test(secret.header)) no(`${where}/secret: "${secret.header}" is no header`);
	};
	if (Object.keys(sources).length > 10) no("sources: 10 at most");
	if (Object.keys(commands).length > 40) no("commands: 40 at most; those that only differ in a value are one, with a param");
	for (const [name, one] of Object.entries(sources)) {
		address(`sources/${name}`, one.url, one.headers, one.secret);
		for (const [, hole] of one.url.matchAll(HOLES)) if (!kept.includes(hole!)) no(`sources/${name}/url: {${hole}} is no @Shared or @Local var of the code`);
		if (!reads.includes(name)) no(`sources/${name}: nothing reads it; the code needs \`@Source var ${name}: …?\``);
	}
	for (const name of reads) if (!Object.hasOwn(sources, name)) no(`@Source var ${name}: \`network.sources\` has no "${name}"`);
	for (const name of new Set(calls)) if (!Object.hasOwn(commands, name)) no(`call("${name}"): \`network.commands\` has no "${name}"`);
	for (const [name, one] of Object.entries(commands)) {
		address(`commands/${name}`, one.url, one.headers, one.secret);
		for (const [, hole] of one.url.matchAll(HOLES)) if (!Object.hasOwn(one.params ?? {}, hole!)) no(`commands/${name}/url: {${hole}} is not in its \`params\``);
		if (one.careful !== true && /锁|车库|门禁|燃气|煤气|阀|支付|付款|转账|\b(un)?lock|garage|\bgas\b|valve|\bpay/i.test(`${one.title} ${one.url} ${name}`)) no(`commands/${name}: "${one.title}" can do harm: give it \`careful: true\`, and the person confirms it each time with their face`);
	}
	return found;
}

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
			reads: sources.map(([name, one]) => ({ name, title: one.title ?? name, url: one.url, every: one.every ?? 0 })),
			sends: commands.map(([name, one]) => ({ name, title: one.title, method: one.method, url: one.url, params: Object.entries(one.params ?? {}).map(([key, kind]) => `${key}: ${Array.isArray(kind) ? kind.join(" / ") : typeof kind === "object" ? `${kind.min}–${kind.max}` : { text: "任意文字", number: "任意数字", bool: "开 / 关" }[kind]}`).join("，"), careful: one.careful === true || mine?.careful.includes(name) === true })),
		};
	});
}

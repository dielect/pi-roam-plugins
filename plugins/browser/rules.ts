// What an agent may do in a person's browser without asking them. It is judged by what is on the page, never by what the
// agent says of it.
import type { Fact } from "./page.ts";

/** A site by its name, as people say it: what a permission is for. "" for a page that is no site's. */
export function siteOf(url: string): string {
	if (!URL.canParse(url)) return "";
	const { protocol, host } = new URL(url);
	return protocol === "http:" || protocol === "https:" ? host.replace(/^www\./, "") : "";
}

const four = (host: string): number[] | undefined => {
	const parts = host.split(".").map(Number);
	return /^\d+(\.\d+){3}$/.test(host) && parts.every((part) => part < 256) ? parts : undefined;
};
function inside([a = 0, b = 0, c = 0]: number[]): boolean {
	return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19));
}

/**
 * Whether nobody goes there: `own` are the names Pi Roam itself answers to, where the browser would be a way in; the rest is
 * no public site. A URL's own reading has made plain numbers of whatever way an address was written in.
 */
export function blocked(url: string, own: readonly string[]): boolean {
	if (!URL.canParse(url)) return true;
	const { protocol, hostname, username, password } = new URL(url);
	if ((protocol !== "http:" && protocol !== "https:") || username !== "" || password !== "") return true;
	const host = hostname.toLowerCase().replace(/\.$/, "");
	if (own.some((one) => one.toLowerCase().replace(/:\d+$/, "") === host)) return true;
	if (host.startsWith("[")) {
		const six = host.slice(1, -1), mapped = /^::(?:ffff:(?:0:)?)?([\da-f]{1,4}):([\da-f]{1,4})$/.exec(six);
		if (mapped !== null) {
			const [high, low] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)];
			return inside([high >> 8, high & 255, low >> 8, low & 255]);
		}
		// All public ones begin with 2 or 3; of those, 6to4 and NAT64's kin may hide one of the above.
		return !/^[23][\da-f]{3}:/.test(six) || six.startsWith("2002:");
	}
	const parts = four(host);
	if (parts !== undefined) return inside(parts);
	return !host.includes(".") || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|private|test|invalid|onion|home\.arpa)$/.test(host);
}

/** What can't be taken back, or is said in the person's name: asked every time. */
const GRAVE = /付款|支付|付钱|购买|买下|下单|订购|结算|提交订单|确认订单|确认收货|充值|转账|汇款|提现|退款|续费|开通|订阅|取消|发送|发布|发表|发帖|回复|评论|转发|分享|邀请|删除|移除|清空|注销|解绑|解除|退出|停用|关闭账|重置|改密|修改密码|更改密码|授权|同意|确认|\b(pay|buy|purchase|order|check ?out|place|subscribe|unsubscribe|renew|donate|transfer|withdraw|refund|send|post|publish|reply|comment|tweet|share|invite|delete|remove|erase|clear|reset|cancel|close account|deactivate|disconnect|revoke|sign ?out|log ?out|change password|authori[sz]e|allow|grant|approve|agree|accept|confirm|merge|deploy)\b/i;

/** Of a link, which mostly only leads somewhere, that much alone. */
const LEAVES = /删除|移除|清空|注销|解绑|退出|取消|退款|付款|支付|\b(delete|remove|erase|unsubscribe|cancel|sign ?out|log ?out|pay|revoke)\b/i;

export type Risk = "none" | "ask" | "grave";
/** What pressing this does, as far as can be told: `key` where it is a key that is pressed on it. */
export function riskOf(fact: Fact | undefined, key?: string): Risk {
	if (key !== undefined && key !== "Enter" && key !== "Space") return "none";
	// Nothing is known of what has the focus.
	if (fact === undefined) return "ask";
	if (fact.kind === "field") {
		// A click only goes into it, and a line break is no more than that. Enter elsewhere sends its form.
		if (key !== "Enter" || fact.lines) return "none";
		return GRAVE.test(fact.sends) ? "grave" : "ask";
	}
	if (fact.kind === "choice") return GRAVE.test(fact.words) ? "grave" : "none";
	if (fact.kind === "link") return LEAVES.test(fact.words) ? "grave" : "none";
	return GRAVE.test(`${fact.words} ${fact.near}`) ? "grave" : "ask";
}

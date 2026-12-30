// Where this browser goes, and what a site is called.

/** A site by its name, as people say it. "" for a page that is no site's. */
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

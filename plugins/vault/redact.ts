// Putting secrets into a call's arguments, and taking them out of what comes back.

export type Secret = { readonly name: string; readonly value: string };

/** Of a secret of several lines (a key file), each line this long is hidden by itself too. */
const MIN_LINE = 12;

/** Shorter pieces of base64 stand in ordinary text, too. */
const MIN_PIECE = 8;

/** What base64 makes of `text` wherever it stands in something longer, such as `user:password` in a Basic header. */
function within(text: string): string[] {
	const bytes = Buffer.from(text);
	return [0, 1, 2].flatMap((before) => {
		// The first and the last character may hold bits of what stands beside it.
		const all = Buffer.concat([Buffer.alloc(before), bytes]).toString("base64");
		const piece = all.slice([0, 2, 3][before], Math.floor(((before + bytes.length) * 8) / 6));
		return piece.length < MIN_PIECE ? [] : [piece];
	});
}

/** The ways a secret is recognized: as it is, and as JSON, a URL and base64 write it. */
function forms(value: string): string[] {
	const lines = value.split(/\r?\n/);
	const whole = [value, ...(lines.length > 1 ? lines.filter((line) => line.trim().length >= MIN_LINE) : [])];
	return whole.flatMap((text) => {
		const base64 = [Buffer.from(text).toString("base64"), ...within(text)];
		return [text, JSON.stringify(text).slice(1, -1), encodeURIComponent(text.toWellFormed()), ...base64, ...base64.map((each) => each.replaceAll("+", "-").replaceAll("/", "_"))];
	});
}

export class Redactor {
	#names = new Map<string, string>();
	#pattern: RegExp | undefined;

	constructor(secrets: readonly Secret[]) {
		for (const { name, value } of secrets)
			for (const form of forms(value)) if (form !== "" && !this.#names.has(form)) this.#names.set(form, name);
		// One pass with the longest first: a mark put in is never searched itself.
		const found = [...this.#names.keys()].sort((a, b) => b.length - a.length);
		if (found.length > 0) this.#pattern = new RegExp(found.map((form) => form.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|"), "g");
	}

	get idle() {
		return this.#pattern === undefined;
	}

	text(text: string): string {
		return this.#pattern ? text.replace(this.#pattern, (form) => `[secret:${this.#names.get(form)}]`) : text;
	}

	/** `value` with every text in it, keys too, redacted. */
	json<T>(value: T): T {
		if (this.idle) return value;
		return this.#deep(value) as T;
	}
	#deep(value: unknown): unknown {
		if (typeof value === "string") return this.text(value);
		if (Array.isArray(value)) return value.map((each) => this.#deep(each));
		if (typeof value === "object" && value !== null && !ArrayBuffer.isView(value))
			return Object.fromEntries(Object.entries(value).map(([key, each]) => [this.text(key), this.#deep(each)]));
		return value;
	}

	/** Where `text` must be cut so that no secret, whole or only begun, crosses the cut. */
	#safe(text: string): number {
		let cut = text.length;
		for (const form of this.#names.keys())
			for (let size = Math.min(form.length - 1, text.length); size > text.length - cut; size--)
				if (text.endsWith(form.slice(0, size))) {
					cut = text.length - size;
					break;
				}
		if (this.#pattern)
			for (const match of text.matchAll(this.#pattern))
				if (match.index < cut && match.index + match[0].length > cut) return match.index;
		return cut;
	}

	/** Redacts text that comes in pieces: the end of one that may begin a secret waits for the next. */
	stream(out: (text: string) => void) {
		let held = "";
		return {
			push: (text: string) => {
				held += text;
				const cut = this.#safe(held);
				const ready = held.slice(0, cut);
				held = held.slice(cut);
				if (ready !== "") out(this.text(ready));
			},
			flush: () => {
				const rest = held;
				held = "";
				if (rest !== "") out(this.text(rest));
			},
		};
	}
}

const PLACE = /\{\{\s*secret:\s*([A-Za-z0-9_-]+)\s*\}\}/g;

/** The names `value` has places for: `{{secret:NAME}}`. */
export function places(value: unknown): Set<string> {
	const names = new Set<string>();
	fill(value, (name) => {
		names.add(name);
		return "";
	});
	return names;
}

/** A copy of `value` with every `{{secret:NAME}}` in its texts replaced. */
export function fill<T>(value: T, secret: (name: string) => string): T {
	const deep = (each: unknown): unknown => {
		if (typeof each === "string") return each.replace(PLACE, (_place, name: string) => secret(name));
		if (Array.isArray(each)) return each.map(deep);
		if (typeof each === "object" && each !== null)
			return Object.fromEntries(Object.entries(each).map(([key, inner]) => [key, deep(inner)]));
		return each;
	};
	return deep(value) as T;
}

/** Whether `command` names the variable `name` in any way: `$NAME`, `os.environ["NAME"]`. */
export const mentions = (command: string, name: string) =>
	new RegExp(`(?<![A-Za-z0-9_])${name}(?![A-Za-z0-9_])`).test(command);
/** Whether `command` reads the shell variable `name`. */
export const reads = (command: string, name: string) =>
	new RegExp(`\\$(${name}(?![A-Za-z0-9_])|\\{[#!]?${name}(?![A-Za-z0-9_]))`).test(command);

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Daemon } from "./e2b.ts";

let known: Promise<Daemon> | undefined;
/** The pi-env Pi Roam brings for Linux: E2B's sandboxes are x86-64. */
export function daemonOf(path: string | undefined): Promise<Daemon> {
	if (path === undefined) return Promise.reject(new Error("companion: this Pi Roam has no pi-env for Linux"));
	return (known ??= (async () => {
		const bytes = await readFile(path);
		// The release it came with, where it lies in one (`bin/<system>/pi-env`).
		const version = await readFile(join(dirname(path), "..", "..", "package.json"), "utf8").then((text) => String(JSON.parse(text).version), () => undefined);
		return { sha256: createHash("sha256").update(bytes).digest("hex"), version, read: () => readFile(path) };
	})().catch((error) => {
		known = undefined;
		throw error;
	}));
}

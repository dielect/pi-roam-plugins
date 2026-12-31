// Whether a mini app's code runs, and what it says of its data, before any of it is kept. The interpreter of the iPhone app
// says so, as WebAssembly: https://github.com/dielect/pi-roam-interpreter, `scripts/check.sh to vendor/interpcheck.wasm.br`.
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WASI } from "node:wasi";
import { brotliDecompressSync } from "node:zlib";
import { Refusal } from "./data.ts";
import type { Net, Survey } from "./live.ts";
import { wrongs } from "./net.ts";

export const WASM = "vendor/interpcheck.wasm.br";
type Use = { readonly name: string; readonly line: number };
type Found = { readonly faults: readonly { readonly line?: number; readonly part?: string; readonly words: string }[]; readonly survey?: Survey & { readonly calls: readonly Use[]; readonly images: readonly Use[]; readonly locals: readonly string[] } };
type With = { readonly net: Net; readonly pictures: ReadonlySet<string> };

/** `packed`: gives the module, compressed. It is made ready once, and each check has an instance of its own. */
export function checker(packed: () => Promise<Uint8Array>): (source: string, given: With) => Promise<Survey> {
	let ready: Promise<WebAssembly.Module> | undefined;
	const run = async (source: string): Promise<Found> => {
		ready ??= packed().then((bytes) => WebAssembly.compile(brotliDecompressSync(bytes) as never));
		const module = await ready.catch((error) => { ready = undefined; throw error; });
		// WASI reads and writes files alone.
		const folder = mkdtempSync(join(tmpdir(), "miniapp-")), open: number[] = [], file = (name: string, how: string) => { const one = openSync(join(folder, name), how); open.push(one); return one; };
		try {
			writeFileSync(join(folder, "in"), source);
			const wasi = new WASI({ version: "preview1", args: ["interpcheck"], stdin: file("in", "r"), stdout: file("out", "w"), returnOnExit: true });
			wasi.start(await WebAssembly.instantiate(module, wasi.getImportObject() as never));
			return JSON.parse(readFileSync(join(folder, "out"), "utf8"));
		} catch (error) {
			// Node's own stack is full before the interpreter's.
			throw error instanceof RangeError ? new Refusal("source: something in it is nested too deeply, or calls itself without end") : error;
		} finally {
			for (const one of open) closeSync(one);
			rmSync(folder, { recursive: true, force: true });
		}
	};
	return async (source, { net, pictures }) => {
		const { faults, survey } = await run(source);
		if (faults.length > 0 || survey === undefined) throw new Refusal(`The code doesn't run yet:\n${faults.slice(0, 20).map(({ line, part, words }) => `${line === undefined ? "" : `line ${line}${part === undefined || part === "" ? "" : ` (${part})`}: `}${words}`).join("\n")}${faults.length > 20 ? `\nand ${faults.length - 20} more` : ""}`);
		const { shared, sources, types, calls, images, locals } = survey, wrong = wrongs(net, sources.map(({ name }) => name), calls.map(({ name }) => name), [...shared.map(({ name }) => name), ...locals]);
		for (const { name, line } of images) if (!pictures.has(name)) wrong.push(`line ${line}: there is no picture "${name}"; ${pictures.size === 0 ? "it has none: give it in `pictures`" : `it has ${[...pictures].join(", ")}`}`);
		if (wrong.length > 0) throw new Refusal(wrong.join("\n"));
		return { shared, sources, types };
	};
}

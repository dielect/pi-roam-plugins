/** The app shows the companion's version as that of all of them, while Pi Roam finds an update in every commit: without a new one the person updates and sees nothing change. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)), published = "origin/main";
const git = (...words: string[]): string => execFileSync("git", words, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const versionIn = (text: string): string => JSON.parse(text).version;
const newer = (a: string, b: string): boolean => a.localeCompare(b, "en", { numeric: true }) > 0;
const known = ((): boolean => {
	try {
		return git("rev-parse", published) !== "";
	} catch {
		return false;
	}
})();

test("what differs from what is published has a new version", { skip: known ? false : `no ${published} here` }, () => {
	const changed = [...git("diff", "--name-only", published).split("\n"), ...git("ls-files", "--others", "--exclude-standard").split("\n")].filter((path) => path !== "");
	if (changed.length === 0) return;
	const plugins = readdirSync(`${root}/plugins`).filter((name) => name === "companion" || changed.some((path) => path.startsWith(`plugins/${name}/`)));
	for (const name of plugins) {
		const path = `plugins/${name}/plugin.json`, now = versionIn(readFileSync(`${root}/${path}`, "utf8"));
		let before: string;
		try {
			before = versionIn(git("show", `${published}:${path}`));
		} catch {
			// It is new.
			continue;
		}
		assert.ok(newer(now, before), `${name} is still ${now}: raise it in plugin.json and where its VERSION is`);
	}
});

test("what runs says the version its files have", () => {
	for (const name of readdirSync(`${root}/plugins`)) {
		const folder = `${root}/plugins/${name}`, said = readdirSync(folder).filter((file) => file.endsWith(".ts")).flatMap((file) => readFileSync(`${folder}/${file}`, "utf8").match(/\bVERSION = "([^"]+)"/)?.[1] ?? []);
		assert.deepEqual(said, [versionIn(readFileSync(`${folder}/plugin.json`, "utf8"))], name);
	}
});

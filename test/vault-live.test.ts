// The secrets plugin in a real Pi Roam: what an agent can do with a secret, and that its value is nowhere else.
// After pi-roam-secrets-vault (MIT, Copyright (c) 2026 Vikash Loomba), see plugins/vault/LICENSE.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as root, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { About, Values, Vault, VaultKind, VERSION } from "../plugins/vault/contract.ts";
import { PHONE_RUN } from "../plugins/vault/worker.ts";
import { phone } from "./lan.ts";
import { start, wait } from "./vault-world.ts";

const SECRET = "Zx9-hunter2/plus+Q";
/** The secret as it is, and as JSON, a URL and base64 write it. */
const FORMS = [SECRET, encodeURIComponent(SECRET), Buffer.from(SECRET).toString("base64")];

const TIME = { timeout: 110_000 };
type World = Awaited<ReturnType<typeof start>>;
type Session = World["session"];
const list = (w: World, of?: Session) => w.code("return await tools.shanhai__vault__tools__list({})", of);
const request = (secrets: object[]) => `CODE<return await tools.shanhai__vault__tools__request(${JSON.stringify({ secrets })})>EDOC`;
const wanted = (name: string) => ({ name, purpose: "To try it" });

/** The files under `dir` that hold one of `forms`. */
async function holding(dir: string, forms: string[]): Promise<string[]> {
	const found: string[] = [];
	for (const each of await readdir(dir, { recursive: true })) {
		const path = join(dir, each);
		if (!(await stat(path).catch(() => undefined))?.isFile()) continue;
		const bytes = await readFile(path);
		if (forms.some((form) => bytes.includes(form) || bytes.includes(Buffer.from(form, "utf16le")))) found.push(path);
	}
	return found;
}

it("uses a secret in bash, files, a terminal, an MCP tool and a script, and leaves it nowhere", TIME, async (test) => {
	const w = await start(test);
	// The search below finds what is stored: a word of the chat is.
	await w.ask("Findable-Word-7");
	assert.ok((await holding(w.t.dataDir, ["Findable-Word-7"])).length > 0);

	assert.match(await list(w), /"secrets":\[\]/);
	await w.save("TOKEN", SECRET, "Logging in at the bank");
	assert.match(await list(w), /"name":"TOKEN","purpose":"Logging in at the bank","place":"","minutes":(29|30)/);

	// bash: there, right, and hidden however it is printed.
	const printed = await w.call("bash", {
		command: `printf '%s' "$TOKEN" > here.txt; echo "is $TOKEN"; printf %s "$TOKEN" | base64; for c in 1 2 3; do printf 'Zx9-hun'; sleep 0.3; echo 'ter2/plus+Q'; done; echo "$TOKEN" >&2; exit 3`,
	});
	assert.equal(await readFile(join(w.folder, "here.txt"), "utf8"), SECRET);
	assert.match(printed, /is \[secret:TOKEN\]/);
	assert.equal(printed.match(/\[secret:TOKEN\]/g)?.length, 6);
	assert.match(printed, /exited with code 3/);
	assert.match(
		await w.call("bash", { command: "env | grep -c hunter2 || true; echo end" }),
		/0\s+end/,
		"unnamed: not set",
	);
	assert.match(await w.call("bash", { command: "echo {{secret:TOKEN}}" }), /use \$TOKEN instead/);
	// More than is kept: no file of the whole output.
	const long = await w.call("bash", { command: `echo "$TOKEN" >/dev/null; seq 1 30000; echo "$TOKEN"` });
	assert.match(long, /29999\n30000\n\[secret:TOKEN\]/);
	assert.doesNotMatch(long, /Full output/);

	// Files: written right, read hidden, edited by its place.
	await w.call("write", { path: "conf.txt", content: "key={{secret:TOKEN}}\nend\n" });
	assert.equal(await readFile(join(w.folder, "conf.txt"), "utf8"), `key=${SECRET}\nend\n`);
	assert.match(await w.call("read", { path: "conf.txt" }), /key=\[secret:TOKEN\]/);
	await w.call("edit", {
		path: "conf.txt",
		edits: [{ oldText: "key={{secret:TOKEN}}", newText: "key2={{secret:TOKEN}}" }],
	});
	assert.equal(await readFile(join(w.folder, "conf.txt"), "utf8"), `key2=${SECRET}\nend\n`);
	assert.match(await w.call("write", { path: "no.txt", content: "{{secret:NOPE}}" }), /There is no secret NOPE/);
	assert.ok(!(await readdir(w.folder)).includes("no.txt"));

	// A script: the same tools, the terminal's and an MCP server's among them, and it holds no value itself.
	assert.match(
		await w.code(`const r = await tools.bash({ command: 'echo "$TOKEN"' }); return r.output.length + r.output`),
		/\[secret:TOKEN\]/,
	);
	const bank = await w.code(`return await tools.mcp__bank__login({ token: "{{secret:TOKEN}}" })`);
	assert.match(bank, /logged in with \[secret:TOKEN\]/);
	await w.code(`return await tools.mcp__bank__login({ token: "2 {{secret:TOKEN}}" })`);
	assert.equal(await readFile(w.bankLog, "utf8"), `${SECRET}\n2 ${SECRET}\n`);
	const shell = await w.code(
		`await tools.pi__terminals__tools__open({ name: "t", command: "read -s X; printf '%s' \\"$X\\" > typed.txt; echo said $X" });
		 await tools.pi__terminals__tools__send({ window: "t", keys: ["{{secret:TOKEN}}", "Enter"] });
		 const c = await tools.pi__terminals__tools__capture({ window: "t" }); return c.output`,
	);
	assert.match(shell, /said \[secret:TOKEN\]/);
	assert.equal(await readFile(join(w.folder, "typed.txt"), "utf8"), SECRET);
	// Any other tool gets the place, not the value.
	const named = await w.code(`return await tools.pi__sessions__session__configure({ name: "x {{secret:TOKEN}}" })`);
	assert.doesNotMatch(named, /hunter2/);

	const model = await w.sent();
	for (const form of FORMS) assert.ok(!model.includes(form), "never sent to the model");
	assert.ok(model.includes("[secret:TOKEN]"));
	assert.deepEqual(await holding(w.t.dataDir, FORMS), [], "nowhere in plaintext in what Roam stores");
	await w.restart();
	assert.deepEqual(await holding(w.t.dataDir, FORMS), [], "still nowhere in plaintext after restart");
	// Encrypted TTL secret survives restart and remains usable and redacted.
	assert.match(await list(w), /"name":"TOKEN".*"minutes":/);
	assert.match(
		await w.call("bash", { command: `[ "$TOKEN" = '${"Zx9-hunter2/plus+"}'Q ] && echo "$TOKEN" ok` }),
		/\[secret:TOKEN\] ok/,
	);
	assert.deepEqual(w.t.errors, []);
});

it("asks, waits over a restart, and goes on with what was saved", TIME, async (test) => {
	const w = await start(test);
	assert.equal(await w.person(async (ctx) => (await ctx.get(About, {})).version({}, ctx)), VERSION);
	await w.send(request([{ name: "sudo-password", label: "电脑密码", purpose: "更新软件" }, wanted("GITHUB_TOKEN")]));
	const first = await w.asked();
	await w.restart();
	const asked = await w.asked();
	assert.equal(asked, first, "asked once");
	assert.deepEqual(await w.answers(), []);
	await assert.rejects(w.answer(asked, { saved: [SECRET] }), "only names that were asked for");
	await w.save("SUDO_PASSWORD", SECRET, "更新软件");
	await w.answer(asked, { saved: ["SUDO_PASSWORD"] });
	await wait(async () => (await w.answers()).length === 1, "the answer");
	assert.match((await w.answers())[0]!, /"status":"saved","saved":\[\{"name":"SUDO_PASSWORD","minutes":(29|30)\}\]/);
	assert.match(await w.call("bash", { command: `[ "$SUDO_PASSWORD" = '${"Zx9-hunter2/plus+"}'Q ] && echo same` }), /same/);

	const again = w.ask(request([wanted("A_TOKEN")]));
	await w.decline(await w.asked());
	assert.match(await again, /"status":"declined"/);
	assert.match(await w.ask(request([wanted("path")])), /can't name a secret/);
	assert.match(await w.ask(request([wanted("a-b"), wanted("A_B")])), /Two of them would be named A_B/);
	assert.ok(!(await w.sent()).includes(SECRET));
	assert.deepEqual(await holding(w.t.dataDir, FORMS), []);
	assert.deepEqual(w.t.errors, []);
});

// Pi Roam first tries a new version's code with stand-ins for what it asks for. Kept, they have pages without an end, and the server hangs: then this never returns.
const ROOT = fileURLToPath(new URL("..", import.meta.url)), FIRST = "d522c3e";
const git = (...words: string[]) => execFileSync("git", words, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const there = ((): boolean => {
	try {
		return git("cat-file", "-t", FIRST).trim() === "commit";
	} catch {
		return false;
	}
})();
it("goes on with what was saved when the plugin is updated, from the first version, too", { ...TIME, skip: there ? false : `no ${FIRST} here` }, async (test) => {
	const place = await mkdtemp(join(tmpdir(), "vault-newer-")), plugin = join(place, "vault");
	test.after(() => rm(place, { recursive: true, force: true }));
	await mkdir(plugin);
	for (const path of git("ls-tree", "-r", "--name-only", FIRST, "plugins/vault").trim().split("\n")) await writeFile(join(place, path.replace("plugins/", "")), git("show", `${FIRST}:${path}`));
	const w = await start(test, [], plugin);
	const version = () => w.person(async (ctx) => (await ctx.get(About, {})).version({}, ctx));
	assert.equal(await version(), "0.1.0");
	await w.save("TOKEN", SECRET);
	const updated = async (to: string) => {
		await wait(async () => {
			await w.t.apply(root);
			return (await version()) === to;
		}, `version ${to}`);
		assert.ok((await w.shown()).some(({ name }) => name === "TOKEN"));
		assert.match(await w.call("bash", { command: 'echo "$TOKEN" ok' }), /\[secret:TOKEN\] ok/);
		await w.save(`AT_${to.replaceAll(".", "_")}`, `one more ${to}`);
	};
	await cp(join(ROOT, "plugins/vault"), plugin, { recursive: true });
	await updated(VERSION);
	const at = join(plugin, "contract.ts"), now = await readFile(at, "utf8");
	await writeFile(at, now.replace(`VERSION = "${VERSION}"`, 'VERSION = "9.0.0"'));
	await updated("9.0.0");
	assert.deepEqual((await w.shown()).map(({ name }) => name).sort(), ["AT_9_0_0", `AT_${VERSION.replaceAll(".", "_")}`, "TOKEN"].sort());
	assert.deepEqual(w.t.errors, []);
});

it("keeps a vault to its chat, refuses what is gone", TIME, async (test) => {
	const w = await start(test);
	const other = await w.chat("Other");
	await w.save("TOKEN", SECRET, "", undefined, { ttlMs: 6_000 });
	assert.match(await list(w, other), /"secrets":\[\]/);
	assert.match(await w.call("bash", { command: 'echo "<$TOKEN>"' }, other), /<>/);

	await w.save("OTHER", "a second one");
	await w.remove("OTHER");
	assert.match(await w.call("bash", { command: "echo $OTHER; touch ran" }), /OTHER expired or was deleted/);
	assert.ok(!(await readdir(w.folder)).includes("ran"));
	const { expiresAt } = (await w.shown())[0]!;
	assert.ok(expiresAt !== null);
	await w.renew("TOKEN");
	assert.ok((await w.shown())[0]!.expiresAt! > expiresAt);
	assert.ok(!JSON.stringify(await w.shown()).includes(SECRET));

	// A command still running when its secret expires hides it to the end.
	const slow = await w.call("bash", { command: 'echo "$TOKEN"; sleep 8; echo "$TOKEN"' });
	assert.equal(slow.match(/\[secret:TOKEN\]/g)?.length, 2);
	assert.deepEqual(await w.shown(), []);
	assert.match(await list(w), /"gone":\[[^\]]*"TOKEN"/);
	assert.match(await w.call("write", { path: "x", content: "{{secret:TOKEN}}" }), /TOKEN expired/);
	// What an earlier command left in a file is still hidden.
	await writeFile(join(w.folder, "left.txt"), `it was ${SECRET}`);
	assert.match(await w.call("bash", { command: "cat left.txt" }), /it was \[secret:TOKEN\]/);
	assert.ok(!(await w.sent()).includes(SECRET));
	await writeFile(join(w.folder, "grep.txt"), "TOKEN");
	assert.match(await w.call("bash", { command: "grep TOKEN grep.txt" }), /TOKEN/, "a word alone isn't refused");
	assert.deepEqual(w.t.errors, []);
});

it("gives values to the chat's own worker alone, and changes to people alone", TIME, async (test) => {
	const w = await start(test);
	const other = await w.chat("Other");
	await w.save("TOKEN", SECRET);
	await assert.rejects(w.as("person", (ctx) => ctx.get(Values, { session: w.session })));
	await assert.rejects(w.as("agent", (ctx) => ctx.get(Values, { session: other })));
	await assert.rejects(w.as("agent", (ctx) => ctx.get(Vault, { session: other })));
	await w.as("agent", async (ctx) => {
		const vault = await ctx.get(Vault, { session: w.session });
		assert.deepEqual(
			vault.secrets.value.map(({ name }) => name),
			["TOKEN"],
		);
		assert.equal(withTicks(vault, "edit"), undefined);
		await assert.rejects(async () => vault.remove!({ name: "TOKEN" }, ctx));
	});
	assert.equal((await w.shown()).length, 1);

	// Stopped while it waits: the card asks no more. A command that times out hides what it printed.
	await w.send(request([wanted("A_TOKEN")]));
	await w.asked();
	await w.stop();
	await wait(async () => (await w.open()) === 0, "the question withdrawn");
	const late = await w.call("bash", { command: 'echo "$TOKEN"; sleep 9', timeout: 1 });
	assert.match(late, /\[secret:TOKEN\][\s\S]*timed out/);
	assert.ok(!(await w.sent()).includes(SECRET));

	assert.match(await w.call("bash", { command: 'printf "user:%s" "$TOKEN" | base64' }), /\[secret:TOKEN\]/, "as curl -v prints a login");

	// Agent cannot edit a Global VaultKind thing either.
	const globalId = await w.globalVaultId();
	await w.as("agent", async (ctx) => {
		const ref = await ctx.get(VaultKind.contract, { workspace: w.session, thing: globalId });
		assert.equal(withTicks(ref, "edit"), undefined);
		assert.ok(withTicks(ref, "use") !== undefined);
	});
});

it("stores permanent secrets in Global and Project vaults, layers precedence, promotes TTL secrets, and survives restart", TIME, async (test) => {
	const w = await start(test);
	const other = await w.chat("Other");
	const globalId = await w.globalVaultId();
	const GLOBAL_VAL = "Glob@l-Perm-991";
	const PROJECT_VAL = "Pr0j-Perm-882";
	const SESSION_VAL = "Sess-Tmp-773";
	const ALL_FORMS = [GLOBAL_VAL, PROJECT_VAL, SESSION_VAL].flatMap((v) => [
		v,
		encodeURIComponent(v),
		Buffer.from(v).toString("base64"),
	]);

	// Save permanent secrets in Global's seeded Secrets Vault thing.
	await w.saveInThing(w.pi, globalId, "GLOBAL_KEY", GLOBAL_VAL, "Global API key");
	await w.saveInThing(w.pi, globalId, "SHARED", GLOBAL_VAL, "Shared default");

	// Both chats inherit Global permanent secrets.
	assert.match(await list(w), /"name":"GLOBAL_KEY","purpose":"Global API key","place":"Global"\}/);
	assert.match(await list(w, other), /"name":"GLOBAL_KEY","purpose":"[^"]*","place":"Global"\}/);
	assert.match(
		await w.call("bash", { command: `printf '%s' "$GLOBAL_KEY" > global.txt; echo "$GLOBAL_KEY" ok` }, other),
		/\[secret:GLOBAL_KEY\] ok/,
	);
	assert.equal(await readFile(join(w.folder, "global.txt"), "utf8"), GLOBAL_VAL);

	// Targets in this project session offer both Project (Home) and Global.
	const snap = await w.snapshot();
	assert.deepEqual(
		snap.targets.map((t) => ({ place: t.place, isGlobal: t.isGlobal })),
		[
			{ place: "Home", isGlobal: false },
			{ place: "Global", isGlobal: true },
		],
	);

	// Save a TTL secret in Main, adjust its TTL, then promote it to Project (auto-creating Home's vault thing).
	await w.save("SHARED", PROJECT_VAL, "Project shared", w.session, { ttlMs: 4_000 });
	await w.setExpiry("SHARED", 60 * 60_000);
	const adjusted = (await w.shown()).find((s) => s.name === "SHARED")!;
	assert.equal(adjusted.ttlMs, 60 * 60_000);
	await w.promote("SHARED", w.home);

	// SHARED is no longer session-local and is now permanent in Home, overriding Global in BOTH chats!
	assert.equal(
		(await w.shown()).some((s) => s.name === "SHARED"),
		false,
	);
	assert.match(await list(w, other), /"name":"SHARED","purpose":"[^"]*","place":"Home"\}/);
	assert.match(
		await w.call("bash", { command: `printf '%s' "$SHARED" > proj.txt; echo "$SHARED" proj` }, other),
		/\[secret:SHARED\] proj/,
	);
	assert.equal(await readFile(join(w.folder, "proj.txt"), "utf8"), PROJECT_VAL);

	// Session override in Main shadows Project for Main only; removing it falls back to Project (not `gone`).
	await w.save("SHARED", SESSION_VAL, "Temp override", w.session, { ttlMs: 10 * 60_000 });
	assert.match(
		await w.call("bash", { command: `printf '%s' "$SHARED" > sess.txt; echo "$SHARED" sess` }),
		/\[secret:SHARED\] sess/,
	);
	assert.equal(await readFile(join(w.folder, "sess.txt"), "utf8"), SESSION_VAL);
	assert.match(
		await w.call("bash", { command: `printf '%s' "$SHARED" > other.txt; echo "$SHARED" still-proj` }, other),
		/\[secret:SHARED\] still-proj/,
	);
	assert.equal(await readFile(join(w.folder, "other.txt"), "utf8"), PROJECT_VAL);
	await w.remove("SHARED");
	assert.match(
		await w.call("bash", { command: `printf '%s' "$SHARED" > fb.txt; echo "$SHARED" fallback` }),
		/\[secret:SHARED\] fallback/,
	);
	assert.equal(await readFile(join(w.folder, "fb.txt"), "utf8"), PROJECT_VAL);

	// Promote a short-TTL secret to Global and verify it does NOT expire and survives restart!
	await w.save("TEMP_TO_PERM", SECRET, "Promoted to Global", w.session, { ttlMs: 3_000 });
	await w.promote("TEMP_TO_PERM", w.pi);
	await new Promise((r) => setTimeout(r, 3_500));
	assert.match(await list(w, other), /"name":"TEMP_TO_PERM","purpose":"[^"]*","place":"Global"\}/);

	// Zero plaintext anywhere on disk, before and after restart.
	assert.deepEqual(await holding(w.t.dataDir, [...FORMS, ...ALL_FORMS]), []);
	await w.restart();
	assert.deepEqual(await holding(w.t.dataDir, [...FORMS, ...ALL_FORMS]), []);
	assert.match(await list(w, other), /"name":"GLOBAL_KEY","purpose":"[^"]*","place":"Global"\}/);
	assert.match(await list(w, other), /"name":"SHARED","purpose":"[^"]*","place":"Home"\}/);
	assert.match(await list(w, other), /"name":"TEMP_TO_PERM","purpose":"[^"]*","place":"Global"\}/);
	assert.match(
		await w.call("bash", { command: `printf '%s' "$SHARED" > post.txt; echo "$SHARED" post-restart` }, other),
		/\[secret:SHARED\] post-restart/,
	);
	assert.equal(await readFile(join(w.folder, "post.txt"), "utf8"), PROJECT_VAL);
	assert.ok(!(await w.sent()).includes(GLOBAL_VAL));
	assert.ok(!(await w.sent()).includes(PROJECT_VAL));
	assert.ok(!(await w.sent()).includes(SESSION_VAL));
	assert.deepEqual(w.t.errors, []);
});

it("goes into a command on the phone by what nobody sees, and not into what is shown there", TIME, async (test) => {
	const w = await start(test, [fileURLToPath(new URL("../plugins/tunnel/", import.meta.url))]);
	await w.save("ROUTER_PASSWORD", SECRET);
	const ran = { code: 0, out: `login ${SECRET} ok`, err: "", late: false, cut: false, blocked: [], ms: 1 };
	const mine = await phone(w.t.port, w.t.token(w.by), {}, { answers: (each: any) => (each.type === "run" ? ran : undefined) });
	test.after(() => mine.control.terminate());
	const run = (args: object) => w.code(`return await tools.${PHONE_RUN}(${JSON.stringify(args)})`);
	const shown = await run({ command: "sshpass -e ssh root@192.168.1.1 uptime", env: { SSHPASS: "{{secret:ROUTER_PASSWORD}}" } });
	assert.equal(mine.asked.at(-1).env.SSHPASS, SECRET);
	assert.match(shown, /login \[secret:ROUTER_PASSWORD\] ok/);
	const before = mine.asked.length;
	assert.match(await run({ command: "sshpass -p {{secret:ROUTER_PASSWORD}} ssh root@192.168.1.1" }), /can't go into `command`/);
	assert.equal(mine.asked.length, before, "it never got there");
	assert.ok(!(await w.sent()).includes(SECRET));
	assert.deepEqual(await holding(w.t.dataDir, FORMS), []);
});

it("keeps nothing of a session that is deleted, and everything of the others", TIME, async (test) => {
	const w = await start(test), other = await w.chat("Other");
	/** How many rows, of any table of secrets, have `text` in them, and how many values Pi Roam's vault has. */
	const rows = async (text: string) => {
		const found = { named: 0, values: 0 };
		for (const file of (await readdir(w.t.dataDir, { recursive: true })).filter((each) => /\.(db|sqlite)$/.test(each))) {
			const db = new DatabaseSync(join(w.t.dataDir, file), { readOnly: true, timeout: 5000 });
			for (const { name } of db.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[]) {
				if (!/vault|secret/.test(name)) continue;
				const all = db.prepare(`select * from "${name}"`).all();
				found.named += all.filter((row) => Object.values(row).includes(text)).length;
				if (!/shanhai/.test(name)) found.values += all.length;
			}
			db.close();
		}
		return found;
	};
	await w.save("KEPT", "another-secret-1", "", other);
	const before = await rows(`session:${w.session}`);
	await w.save("TOKEN", SECRET);
	const during = await rows(`session:${w.session}`);
	assert.ok(during.named > 0 && during.values > before.values, JSON.stringify({ before, during }));
	await w.person(async (ctx) => (withTicks(await ctx.get(Workspace, { workspace: w.home }), "move" as never) as any).removeWorkspace({ workspace: w.session }, ctx));
	await wait(async () => (await rows(`session:${w.session}`)).named === 0, "its secrets gone");
	await wait(async () => (await rows("")).values === before.values, async () => `its value gone: ${JSON.stringify({ before, now: await rows("") })}`);
	assert.match(await w.call("bash", { command: 'echo "<$KEPT>"' }, other), /<\[secret:KEPT\]>/);
	assert.deepEqual(w.t.errors, []);
});

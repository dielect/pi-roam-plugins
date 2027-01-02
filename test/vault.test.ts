// The secrets plugin without a server: names, durations, hiding, and the vaults' engine.
// After pi-roam-secrets-vault (MIT, Copyright (c) 2026 Vikash Loomba), see plugins/vault/LICENSE.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, type ThingId } from "@earendil-works/pi-roam/v1";
import { TTL } from "../plugins/vault/contract.ts";
import { secretName } from "../plugins/vault/names.ts";
import { fill, mentions, places, Redactor, reads } from "../plugins/vault/redact.ts";
import type { StoredEntry, StoredGone, TokenRef } from "../plugins/vault/store.ts";
import { DAY, formatDuration, formatRemaining, HOUR, MINUTE, parseCustomTtl } from "../plugins/vault/ttl.ts";
import {
	type CipherBackend,
	type MetaBackend,
	sessionOwner,
	thingOwner,
	VaultEngine,
} from "../plugins/vault/vault.ts";

/** In-memory fake backends for deterministic unit tests of `VaultEngine`. */
function fakeBackends(maxBytes = 64 * 1024) {
	let seq = 0;
	const cipherMap = new Map<string, string>();
	const unavailable = new Set<string>();
	const entries = new Map<string, StoredEntry>();
	const gone = new Map<string, StoredGone>();
	const keyOf = (owner: string, name: string) => `${owner}\0${name}`;
	const cipherKey = (thing: ThingId, token: string) => `${thing}\0${token}`;

	const cipher: CipherBackend = {
		maxBytes,
		put: async (thing, value) => {
			const token = `tok-${++seq}`;
			cipherMap.set(cipherKey(thing, token), value);
			return token;
		},
		get: async (thing, token) => {
			const k = cipherKey(thing, token);
			if (unavailable.has(k) || !cipherMap.has(k)) return { kind: "unavailable" };
			return { kind: "ok", value: cipherMap.get(k)! };
		},
		remove: async (thing, token) => {
			const k = cipherKey(thing, token);
			cipherMap.delete(k);
			unavailable.delete(k);
		},
		keepOnly: async (thing, tokens) => {
			for (const k of cipherMap.keys()) if (k.startsWith(`${thing}\0`) && !tokens.includes(k.split("\0")[1]!)) cipherMap.delete(k);
		},
	};

	const meta: MetaBackend = {
		loadAll: async () => ({ entries: [...entries.values()], gone: [...gone.values()] }),
		putEntry: async (entry) => {
			const k = keyOf(entry.owner, entry.name);
			const prev = entries.get(k);
			entries.set(k, { ...entry });
			gone.delete(k);
			return prev ? { boundThing: prev.boundThing, token: prev.token } : null;
		},
		updateExpiry: async ({ owner, name, expiresAt, ttlMs }) => {
			const k = keyOf(owner, name);
			const cur = entries.get(k);
			if (!cur) return false;
			entries.set(k, { ...cur, expiresAt, ttlMs });
			return true;
		},
		deleteEntry: async ({ owner, name, goneAt }) => {
			const k = keyOf(owner, name);
			entries.delete(k);
			if (goneAt !== null) gone.set(k, { owner, name, goneAt });
		},
		deleteOwner: async (owner) => {
			for (const [k, row] of entries) if (row.owner === owner) entries.delete(k);
			for (const [k, row] of gone) if (row.owner === owner) gone.delete(k);
		},
	};

	return {
		cipher,
		meta,
		cipherMap,
		entries,
		gone,
		lock: (ref: TokenRef) => unavailable.add(cipherKey(ref.boundThing, ref.token)),
		unlock: () => unavailable.clear(),
	};
}

const unexpected = (what: string, error: unknown) => assert.fail(`${what}: ${error}`);

it("names a secret as an environment variable", () => {
	assert.equal(secretName("sudo-password"), "SUDO_PASSWORD");
	assert.equal(secretName("githubToken"), "GITHUB_TOKEN");
	assert.equal(secretName(" GH_TOKEN "), "GH_TOKEN");
	assert.equal(secretName("2fa code"), "FA_CODE");
	for (const bad of ["", "--", "path", "LD_PRELOAD", "123", "é"]) assert.equal(secretName(bad), undefined, bad);
});

it("formats and parses TTL durations cleanly", () => {
	assert.equal(formatDuration(15 * MINUTE), "15 min");
	assert.equal(formatDuration(30 * MINUTE), "30 min");
	assert.equal(formatDuration(HOUR), "1 hr");
	assert.equal(formatDuration(4 * HOUR), "4 hr");
	assert.equal(formatDuration(DAY), "24 hr");
	assert.equal(formatDuration(7 * DAY), "7 days");
	assert.equal(formatDuration(90 * MINUTE), "1 hr 30 min");

	assert.equal(formatRemaining(45_000, TTL), "0:45");
	assert.equal(formatRemaining(35 * MINUTE, TTL), "30:00");
	assert.equal(formatRemaining(3 * HOUR + 20 * MINUTE, 4 * HOUR), "3h 20m");
	assert.equal(formatRemaining(6 * DAY + 5 * HOUR, 7 * DAY), "6d 5h");

	assert.equal(parseCustomTtl("45", "minutes"), 45 * MINUTE);
	assert.equal(parseCustomTtl("2.5", "hours"), 150 * MINUTE);
	assert.equal(parseCustomTtl("14", "days"), 14 * DAY);
	assert.equal(parseCustomTtl("0", "minutes"), undefined);
	assert.equal(parseCustomTtl("-5", "hours"), undefined);
	assert.equal(parseCustomTtl("400", "days"), undefined);
	assert.equal(parseCustomTtl("abc", "minutes"), undefined);
});

it("hides a secret as it is and as JSON, a URL and base64 write it", () => {
	const value = 'p"a ss/w+rd';
	const hide = new Redactor([{ name: "A", value }]);
	assert.equal(hide.text(`x ${value} y`), "x [secret:A] y");
	assert.equal(hide.text(JSON.stringify({ value })), '{"value":"[secret:A]"}');
	assert.equal(hide.text(`?q=${encodeURIComponent(value)}`), "?q=[secret:A]");
	assert.equal(hide.text(Buffer.from(value).toString("base64")), "[secret:A]");
	assert.deepEqual(hide.json({ a: [value, 1, null, { [value]: true }] }), {
		a: ["[secret:A]", 1, null, { "[secret:A]": true }],
	});
	assert.equal(new Redactor([]).idle, true);
});

it("takes the longest of two secrets, and doesn't search its own marks", () => {
	const hide = new Redactor([
		{ name: "SHORT", value: "secret" },
		{ name: "LONG", value: "secret-word" },
	]);
	assert.equal(hide.text("secret-word secret"), "[secret:LONG] [secret:SHORT]");
});

it("hides each long line of a key", () => {
	const key = "-----BEGIN KEY-----\nabcdefghijklmnop\nshort\n-----END KEY-----";
	const hide = new Redactor([{ name: "KEY", value: key }]);
	assert.equal(hide.text("  abcdefghijklmnop"), "  [secret:KEY]");
	assert.equal(hide.text(key), "[secret:KEY]");
	assert.equal(hide.text("short"), "short");
});

it("hides a secret however the output is cut into pieces", () => {
	const secrets = [
		{ name: "A", value: "hunter2!" },
		{ name: "B", value: "ter2!zebra" },
		{ name: "C", value: "aaab" },
	];
	const text = "x hunter2! hunter hunter2!zebra ter2!zebra aaaaab hun";
	const whole = new Redactor(secrets).text(text);
	assert.ok(!whole.includes("hunter2!"));
	for (let seed = 1; seed < 400; seed++) {
		let out = "";
		const stream = new Redactor(secrets).stream((piece) => {
			out += piece;
		});
		let at = 0;
		let random = seed;
		while (at < text.length) {
			random = (random * 1103515245 + 12345) % 2147483648;
			const size = 1 + (random % (1 + (seed % 9)));
			stream.push(text.slice(at, at + size));
			at += size;
		}
		stream.flush();
		assert.equal(out, whole, `seed ${seed}`);
	}
});

it("fills places on a copy, and finds the names a command uses", () => {
	const args = { a: "Bearer {{secret:TOKEN}}", b: ["{{ secret: TOKEN }}", 2] };
	assert.deepEqual(
		fill(args, () => "v$&"),
		{ a: "Bearer v$&", b: ["v$&", 2] },
	);
	assert.equal(args.a, "Bearer {{secret:TOKEN}}");
	assert.deepEqual([...places(args)], ["TOKEN"]);
	assert.ok(mentions("python3 -c 'import os; os.environ[\"TOKEN\"]'", "TOKEN"));
	assert.ok(!mentions("echo $TOKENS $MY_TOKEN", "TOKEN"));
	assert.ok(reads("echo $TOKEN", "TOKEN") && reads(`echo \${TOKEN:-x} \${#TOKEN}`, "TOKEN"));
	assert.ok(!reads("grep TOKEN file; echo $TOKENS", "TOKEN"));
});

it("manages TTLs, renewal by custom TTL, expiry adjustments, sleep sweeps, and long clamped timers", async (test) => {
	test.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const { cipher, meta, cipherMap } = fakeBackends();
	const vault = new VaultEngine(cipher, meta, unexpected);
	const seed = "global-thing" as ThingId;
	const one = sessionOwner("one");
	const two = sessionOwner("two");
	const told: string[][] = [];
	const stop = vault.follow((owner) => owner === one && told.push(vault.shown(one).secrets.map((each) => each.name)));

	await vault.save(
		one,
		seed,
		[
			{ name: "A", purpose: "a", value: "aaaa", ttlMs: 2 * HOUR },
			{ name: "B", purpose: "", value: "bbbb" },
		],
		TTL,
		ctx,
	);
	assert.deepEqual(await vault.take([two], ctx), { secrets: [], gone: [] });
	assert.ok(!JSON.stringify(vault.shown(one)).includes("aaaa"));

	// B expires after 30 min; A has 2 hours and renewing A resets it to 2 hours (its custom TTL).
	test.mock.timers.tick(20 * MINUTE);
	await vault.renew(one, "A", ctx);
	test.mock.timers.tick(15 * MINUTE);
	assert.deepEqual(await vault.take([one], ctx), { secrets: [{ name: "A", value: "aaaa" }], gone: ["B"] });
	await assert.rejects(() => vault.renew(one, "B", ctx), /no longer in the vault/);

	// Shorten A's TTL to 10 minutes via setExpiry; computer sleeps past it.
	await vault.setExpiry(one, "A", 10 * MINUTE, ctx);
	test.mock.timers.setTime(Date.now() + 15 * MINUTE);
	assert.deepEqual((await vault.take([one], ctx)).secrets, []);
	assert.deepEqual(told.at(-1), []);
	assert.equal(cipherMap.size, 0, "expired cipher tokens are removed");
	stop();

	// 30-day TTL (> 2^31 - 1 ms Node timer overflow limit) does NOT fire prematurely.
	await vault.save(one, seed, [{ name: "LONG", purpose: "", value: "long-secret", ttlMs: 30 * DAY }], TTL, ctx);
	test.mock.timers.tick(2 * DAY);
	assert.deepEqual((await vault.take([one], ctx)).secrets, [{ name: "LONG", value: "long-secret" }]);
	test.mock.timers.setTime(Date.now() + 29 * DAY);
	assert.deepEqual((await vault.take([one], ctx)).secrets, []);

	// Validation: bad name, empty, oversized, invalid TTL.
	await assert.rejects(() => vault.save(one, seed, [{ name: "PATH", purpose: "", value: "aaaa" }], TTL, ctx), /name/);
	await assert.rejects(() => vault.save(one, seed, [{ name: "OK", purpose: "", value: " " }], TTL, ctx), /empty/);
	await assert.rejects(
		() => vault.save(one, seed, [{ name: "BIG", purpose: "", value: "x".repeat(70_000) }], TTL, ctx),
		/too large/,
	);
	await assert.rejects(
		() => vault.save(one, seed, [{ name: "BADTTL", purpose: "", value: "aaaa", ttlMs: 10 }], TTL, ctx),
		/expiration/,
	);
	vault.close();
});

it("persists across restarts, layers vaults farthest-to-nearest, promotes without marking gone, and handles locked values", async (test) => {
	test.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const backend = fakeBackends();
	const globalThing = "global-vault" as ThingId;
	const projectThing = "project-vault" as ThingId;
	const globalOwner = thingOwner(globalThing);
	const projectOwner = thingOwner(projectThing);
	const chatOwner = sessionOwner("s1");

	const v1 = new VaultEngine(backend.cipher, backend.meta, unexpected);
	await v1.save(
		globalOwner,
		globalThing,
		[
			{ name: "SHARED", purpose: "global", value: "from-global" },
			{ name: "GLOBAL_ONLY", purpose: "g", value: "g-val" },
		],
		null,
		ctx,
	);
	await v1.save(
		projectOwner,
		projectThing,
		[{ name: "SHARED", purpose: "project", value: "from-project" }],
		null,
		ctx,
	);
	await v1.save(
		chatOwner,
		globalThing,
		[
			{ name: "SHARED", purpose: "session", value: "from-session", ttlMs: 2 * HOUR },
			{ name: "EPHEMERAL", purpose: "short", value: "short-val", ttlMs: 10 * MINUTE },
			{ name: "PROMOTE_ME", purpose: "keep", value: "keep-val", ttlMs: 30 * MINUTE },
		],
		TTL,
		ctx,
	);

	// Layering: session overrides project overrides global.
	const layered = await v1.take([globalOwner, projectOwner, chatOwner], ctx);
	assert.deepEqual(Object.fromEntries(layered.secrets.map(({ name, value }) => [name, value])), {
		SHARED: "from-session",
		GLOBAL_ONLY: "g-val",
		EPHEMERAL: "short-val",
		PROMOTE_ME: "keep-val",
	});

	// Promoting moves PROMOTE_ME into projectOwner as permanent without marking it gone in chatOwner.
	await v1.promote(chatOwner, "PROMOTE_ME", projectOwner, projectThing, ctx);
	assert.equal(
		v1.shown(chatOwner).secrets.some((s) => s.name === "PROMOTE_ME"),
		false,
	);
	assert.equal(v1.shown(chatOwner).gone.includes("PROMOTE_ME"), false);
	assert.equal(v1.shown(projectOwner).secrets.find((s) => s.name === "PROMOTE_ME")?.expiresAt, null);

	// Deleting session override SHARED falls back to project's SHARED (not listed in effective gone).
	await v1.remove(chatOwner, "SHARED", ctx);
	const afterFallback = await v1.take([globalOwner, projectOwner, chatOwner], ctx);
	assert.equal(afterFallback.secrets.find((s) => s.name === "SHARED")?.value, "from-project");
	assert.equal(afterFallback.gone.includes("SHARED"), false);

	// Simulate server restart + 15 minutes of downtime: EPHEMERAL expires on reload, permanent + 2h secrets survive!
	v1.close();
	test.mock.timers.setTime(Date.now() + 15 * MINUTE);

	const v2 = new VaultEngine(backend.cipher, backend.meta, unexpected);
	await v2.open(ctx);
	const afterRestart = await v2.take([globalOwner, projectOwner, chatOwner], ctx);
	assert.deepEqual(Object.fromEntries(afterRestart.secrets.map(({ name, value }) => [name, value])), {
		SHARED: "from-project",
		GLOBAL_ONLY: "g-val",
		PROMOTE_ME: "keep-val",
	});
	assert.deepEqual(afterRestart.gone, ["EPHEMERAL"]);

	// Simulate an unavailable key after restore: entry becomes locked without crashing other secrets.
	const globalRow = [...backend.entries.values()].find((r) => r.name === "GLOBAL_ONLY")!;
	backend.lock({ boundThing: globalRow.boundThing, token: globalRow.token });
	v2.close();
	const v3 = new VaultEngine(backend.cipher, backend.meta, unexpected);
	await v3.open(ctx);
	const withLocked = await v3.take([globalOwner, projectOwner], ctx);
	assert.equal(
		withLocked.secrets.find((s) => s.name === "GLOBAL_ONLY"),
		undefined,
	);
	assert.equal(withLocked.secrets.find((s) => s.name === "SHARED")?.value, "from-project");
	assert.equal(v3.shown(globalOwner).secrets.find((s) => s.name === "GLOBAL_ONLY")?.locked, true);
	// Once the key is back, so is the value, without a restart.
	backend.unlock();
	assert.ok((await v3.take([globalOwner], ctx)).secrets.some((s) => s.name === "GLOBAL_ONLY"));
	assert.equal(v3.shown(globalOwner).secrets.find((s) => s.name === "GLOBAL_ONLY")?.locked, undefined);
	v3.close();
});

it("hides a secret that base64 has in the middle of something longer", () => {
	for (const value of ["hunter2-hunter2", "pässwörd+/?~~~", "Zx9-hunter2/plus+Q"]) {
		const hide = new Redactor([{ name: "A", value }]);
		for (const user of ["", "a", "ab", "abc", "root"]) for (const end of ["", "!", "!!"]) {
			const bytes = Buffer.from(`${user}:${value}${end}`);
			for (const way of ["base64", "base64url"] as const) {
				const shown = hide.text(`Authorization: Basic ${bytes.toString(way)}`);
				assert.match(shown, /\[secret:A\]/);
				// At most two characters of it, at its ends, share a base64 character with what is beside it.
				const left = shown.replace("Authorization: Basic ", "").split("[secret:A]").map((part) => part.replace(/=+$/, ""));
				assert.ok(left.every((part, at) => part.length <= Math.ceil(((at === 0 ? Buffer.byteLength(user) + 1 : end.length) * 8) / 6) + 1), shown);
			}
		}
	}
	assert.equal(new Redactor([{ name: "A", value: "1234" }]).text("MTIzNA is short, xMjM0 too"), "MTIzNA is short, xMjM0 too");
});

it("forgets a secret only once that is written down", async () => {
	const { cipher, meta, cipherMap } = fakeBackends(), thing = "global" as ThingId, one = sessionOwner("one");
	let broken = true;
	const failing: MetaBackend = {
		...meta,
		deleteEntry: async (args, context) => (broken ? Promise.reject(new Error("disk full")) : meta.deleteEntry(args, context)),
		deleteOwner: async (owner, context) => (broken ? Promise.reject(new Error("disk full")) : meta.deleteOwner(owner, context)),
	};
	const vault = new VaultEngine(cipher, failing, unexpected);
	await vault.save(one, thing, [{ name: "A", purpose: "", value: "aaaa" }], TTL, ctx);
	await assert.rejects(vault.remove(one, "A", ctx), /disk full/);
	assert.deepEqual(vault.shown(one).secrets.map(({ name }) => name), ["A"], "still there, as after a restart");
	await assert.rejects(vault.forget(one, ctx), /disk full/, "Pi Roam tries again");
	assert.equal(cipherMap.size, 1);
	broken = false;
	await vault.forget(one, ctx);
	assert.equal(cipherMap.size, 0);
	assert.deepEqual(vault.shown(one), { secrets: [], gone: [] });
	vault.close();
});

it("gives no expired secret, also when it can't be removed, and tries that again", async (test) => {
	test.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const { cipher, meta, entries } = fakeBackends(), one = sessionOwner("one"), told: string[] = [];
	let broken = true;
	const vault = new VaultEngine(cipher, { ...meta, deleteEntry: async (args, context) => (broken ? Promise.reject(new Error("disk full")) : meta.deleteEntry(args, context)) }, (what) => told.push(what));
	const stop = vault.follow(() => void vault.shown(one));
	await vault.save(one, "global" as ThingId, [{ name: "A", purpose: "", value: "aaaa", ttlMs: MINUTE }], TTL, ctx);
	test.mock.timers.tick(2 * MINUTE);
	assert.deepEqual(await vault.take([one], ctx), { secrets: [], gone: ["A"] });
	assert.deepEqual(vault.shown(one), { secrets: [], gone: ["A"] });
	assert.ok(told.length > 0 && told.length < 10, `reported ${told.length} times`);
	broken = false;
	assert.deepEqual(await vault.take([one], ctx), { secrets: [], gone: ["A"] });
	assert.equal(entries.size, 0);
	stop();
	vault.close();
});

it("removes values that no name has, and refuses one too short to hide", async () => {
	const { cipher, meta, cipherMap } = fakeBackends(), thing = "global" as ThingId, one = sessionOwner("one");
	await cipher.put(thing, "left behind", ctx);
	const vault = new VaultEngine(cipher, meta, unexpected);
	await vault.save(one, thing, [{ name: "A", purpose: "", value: "aaaa" }], TTL, ctx);
	assert.deepEqual([...cipherMap.values()], ["aaaa"]);
	await vault.save(one, thing, [{ name: "B", purpose: "", value: "bbbb" }], TTL, ctx);
	vault.close();
	await cipher.put(thing, "left again", ctx);
	const next = new VaultEngine(cipher, meta, unexpected);
	await next.open(ctx);
	assert.deepEqual([...cipherMap.values()], ["aaaa", "bbbb"]);
	await assert.rejects(next.save(one, thing, [{ name: "C", purpose: "", value: "abc" }], TTL, ctx), /too short/);
	next.close();
});

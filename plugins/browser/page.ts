// What runs beside the browser at Kernel: fixed programs, with what they are asked as data in them. An agent never gets to
// run any of its own, since such a program reaches every tab, also the person's.

/**
 * What there is to know of something that can be pressed or filled in. `near`: what the box it is in is called; `sends`: what
 * the button of its form says; `secret`: the page shows dots there, and so does the app; `lines`: Enter begins a new line. `box`: where it is in the picture, as x, y, width and
 * height, when it was read.
 */
export type Fact = { kind: "link" | "button" | "field" | "choice"; words: string; near: string; sends: string; secret: boolean; lines: boolean; href: string; box: [number, number, number, number] };
/** `ref`: how it is found again, the same for as long as it is there. */
export type Use = { ref: string; role: string; value: string; marks: string; options: string[]; fact: Fact };
/** One line of a page. In `text` a use stands as its number between two marks. `row`: which row of a table, 0 for none. */
export type Line = { text: string; row: number };
export const MARK = "\u0001";
export type Place = { target: string; url: string; title: string; opener: string };
/** `doc` is another one for each document that was loaded. */
/** `view`: how wide and high the picture is, how far down the page it is, and how long that is. */
export type Seen = Place & { doc: string; lines: Line[]; uses: Use[]; more: boolean; view: [number, number, number, number] };
type At = { x?: number | undefined; y?: number | undefined };
export type Step =
	| { do: "fill"; ref: string; words: string; text: string }
	| ({ do: "click"; ref: string; words: string; times: number; right: boolean } & At)
	| ({ do: "hover"; ref: string; words: string } & At)
	/** `to`: the thing it is dropped on, "" for the place. */
	| ({ do: "drag"; ref: string; words: string; to: string; toX?: number | undefined; toY?: number | undefined } & At)
	| { do: "type"; ref: string; words: string; text: string }
	| { do: "upload"; ref: string; words: string; files: { name: string; type?: string | undefined; path: string }[] }
	| { do: "go"; ref: string; words: string; to: "back" | "forward" | "reload" }
	| { do: "script"; ref: string; words: string; code: string }
	| { do: "select"; ref: string; words: string; option: string }
	| { do: "check"; ref: string; words: string; on: boolean }
	| { do: "press"; ref: string; words: string; key: string }
	| { do: "scroll"; ref: string; words: string; by: number }
	| { do: "wait"; ref: string; words: string; text: string; seconds: number };
export type Asked = {
	/** The tab, by Chrome's own name of it; "" for the one the process has. */
	target: string;
	url?: string;
	steps?: Step[];
	/** The tab a person sees, which stays in front. */
	front: string;
	/** The file beside the browser that is told how far the steps are: a line `[step, done, x, y, width, height]` each time. "": nobody wants to know. */
	tell?: string;
	/** What to say to the box of the page that is open there. */
	box?: { yes: boolean; text: string };
};
export type Done = {
	gone?: true;
	/** What Chrome says of an address that did not open. */
	net?: string;
	/** How many steps were done, and why no more: `gone`, `late`, or what Playwright says. */
	done: number;
	why: string;
	/** What the page said in boxes that were closed again, and one that waits for an answer. */
	said: string[];
	dialog: string;
	/** What scripts returned, as text, and last what was wrong with the step that didn't work. */
	gave: string[];
	seen?: Seen;
	/** All tabs there are now. */
	places: Place[];
};

const TOOLS = String.raw`
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const soon = (work, ms, none) => Promise.race([Promise.resolve(work).catch(() => none), wait(ms).then(() => none)]);
const chrome = async (one) => {
	const line = await one.context().newCDPSession(one);
	try { return (await line.send("Target.getTargetInfo")).targetInfo; } finally { line.detach().catch(() => {}); }
};
// Chrome's names of tabs that were asked for already.
const names = new Map();
const nameOf = async (one) => {
	if (!names.has(one)) names.set(one, await soon(chrome(one), 3000, undefined));
	return names.get(one);
};
// Each process that is connected closes every box of any page with a no, unless it listens: so all do, from the start. Whoever
// has the page answers it, a person in the picture.
if (context.boxes === undefined) {
	context.boxes = new Map();
	context.on("dialog", (one) => { if (one.type() === "beforeunload") one.accept().catch(() => {}); else context.boxes.set(one.page(), one); });
}
// The box that is open there: one that was answered elsewhere isn't told of, but then the page answers again.
const boxOf = async (tab) => {
	const one = context.boxes.get(tab);
	if (one !== undefined && (await soon(tab.evaluate(() => 1), 700, 0)) === 1) context.boxes.delete(tab);
	return context.boxes.get(tab);
};
const says = async (tab, one, yes, text) => {
	context.boxes.delete(tab);
	await soon(yes ? one.accept(one.type() === "prompt" ? text : undefined) : one.dismiss(), 3000);
};
const find = async (target) => {
	for (const one of context.pages()) if ((await nameOf(one))?.targetId === target) return one;
};
const placeOf = async (one) => {
	const known = await nameOf(one);
	return known === undefined ? undefined : { target: known.targetId, url: one.url(), title: String(await soon(one.title(), 1000, "")).slice(0, 200), opener: known.openerId ?? "" };
};
const places = async () => (await Promise.all(context.pages().map(placeOf))).filter((one) => one !== undefined);
// What a tab still waits for. Timers in a tab at the back run once a second, so the waiting is done from out here.
const watch = (tab) => {
	const open = new Set(), now = { going: false };
	const main = (one) => { try { return one.isNavigationRequest() && one.frame() === tab.mainFrame(); } catch { return one.isNavigationRequest(); } };
	const begins = (one) => { if (main(one)) now.going = true; else if (/^(script|xhr|fetch|document)$/.test(one.resourceType())) open.add(one); };
	const ends = (one) => open.delete(one), fails = (one) => { open.delete(one); if (main(one)) now.going = false; }, loads = () => { now.going = false; };
	tab.on("request", begins); tab.on("requestfinished", ends); tab.on("requestfailed", fails); tab.on("domcontentloaded", loads);
	return { now, open, end: () => { tab.off("request", begins); tab.off("requestfinished", ends); tab.off("requestfailed", fails); tab.off("domcontentloaded", loads); } };
};
const changes = () => {
	const world = (globalThis.__roam ??= { id: Math.random().toString(36).slice(2, 8), next: 0, of: new WeakMap(), all: new Map() });
	if (world.seen !== document) { world.seen = document; world.count = 0; new MutationObserver(() => { world.count += 1; }).observe(document, { subtree: true, childList: true, characterData: true }); }
	return world.count;
};
// Until nothing changes any more: mostly a tenth of a second, and never long for a page that is never still.
const calm = async (tab, watched, most) => {
	await wait(40);
	const began = Date.now();
	while (watched.now.going && Date.now() - began < 12000) await wait(20);
	const from = Date.now();
	let last = -1, since = from;
	while (Date.now() - from < most) {
		const count = await soon(tab.evaluate(changes), 1500, -2);
		if (count !== last || watched.now.going) [last, since] = [count, Date.now()];
		else if (Date.now() - since >= (watched.open.size > 0 ? 400 : 110)) return;
		await wait(35);
	}
};
const spot = (step) => [step.x ?? 0, step.y ?? 0], GOES = { waitUntil: "domcontentloaded", timeout: 15000 };
const middle = async (part) => { await soon(part.scrollIntoViewIfNeeded({ timeout: 1000 }), 1500); const at = await part.boundingBox(); return [at.x + at.width / 2, at.y + at.height / 2]; };
const goes = (tab, url) => tab.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 }).then(() => undefined, (error) => /net::\w+/.exec(String(error?.message))?.[0] ?? (/Timeout/.test(String(error)) ? "timeout" : /Download/.test(String(error)) ? "download" : "failed"));
const docOf = (tab) => soon(tab.evaluate(() => String(performance.timeOrigin)), 2000, "");
// In the page: what is known of one part of it.
const about = (node) => {
	const tidy = (text) => String(text ?? "").replace(/\s+/g, " ").trim(), at = (name) => node.getAttribute?.(name) ?? "";
	const tag = node.tagName.toLowerCase(), type = at("type").toLowerCase(), role = at("role").toLowerCase();
	const press = tag === "button" || (tag === "input" && /^(submit|button|image|reset)$/.test(type)), choice = /^(checkbox|radio)$/.test(type) && tag === "input" || /^(checkbox|radio|switch|option|menuitemcheckbox|menuitemradio)$/.test(role);
	const field = !press && !choice && (/^(input|textarea|select)$/.test(tag) || node.isContentEditable || /^(textbox|searchbox|combobox|spinbutton)$/.test(role) && tag !== "button");
	const href = tag === "a" ? at("href") : "", link = /^(https?:|\/|\.|\?|[\w-]+[/.])/i.test(href);
	const pictures = [...node.querySelectorAll?.("img[alt],svg title") ?? []].map((one) => one.getAttribute("alt") ?? one.textContent);
	const labels = [at("aria-label"), ...[...node.labels ?? []].map((one) => one.innerText), ...at("aria-labelledby").split(/\s+/).filter(Boolean).map((id) => node.getRootNode().getElementById?.(id)?.innerText)];
	const words = tidy([...new Set([...labels, field ? at("placeholder") : tag === "input" ? (press ? node.value : "") : node.innerText, ...(field ? [] : pictures), at("title")].map(tidy).filter(Boolean))].join(" ") || (field ? at("name") : "")).slice(0, 160);
	const covered = field && !!getComputedStyle(node).webkitTextSecurity && getComputedStyle(node).webkitTextSecurity !== "none";
	const secret = field && (type === "password" || covered);
	const box = node.closest?.("dialog,[role=dialog],[role=alertdialog],[aria-modal=true]"), form = box ?? node.closest?.("form,fieldset");
	const near = tidy(box ? box.innerText : form?.querySelector("h1,h2,h3,h4,legend,[role=heading]")?.innerText).slice(0, 200);
	const place = node.getBoundingClientRect(), send = node.form?.querySelector("button:not([type=button]):not([type=reset]),input[type=submit],input[type=image]");
	return { kind: field ? "field" : choice ? "choice" : link ? "link" : "button", words, near, sends: tidy(send?.innerText || send?.value || send?.getAttribute("aria-label")).slice(0, 80), secret, lines: tag === "textarea" || node.isContentEditable === true, href: link ? node.href : "", box: [place.x, place.y, place.width, place.height].map(Math.round) };
};
// In the page: all of it in one go. A look at every single part from out here takes seconds on a large page, this some
// milliseconds. What it numbers is kept in a world of its own, of which the page knows nothing, so a number stays the same.
const reads = ({ about }) => {
	const world = (globalThis.__roam ??= { id: Math.random().toString(36).slice(2, 8), next: 0, of: new WeakMap(), all: new Map() }), describe = (0, eval)("(" + about + ")");
	const lines = [], uses = [], frames = [], USED = /^(button|link|textbox|searchbox|combobox|spinbutton|slider|checkbox|radio|switch|option|tab|menuitem|menuitemcheckbox|menuitemradio|treeitem)$/, OWN = "a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=''],[contenteditable=true]";
	let text = "", row = 0, rows = 0, size = 0, more = false;
	const clean = (some) => String(some ?? "").replace(/[\u0000-\u0008\u000b\u000e-\u001f\u200b\ufeff]/g, ""), tidy = (some) => clean(some).replace(/\s+/g, " ").trim();
	const ends = () => {
		const line = text.replace(/\s+/g, " ").trim();
		text = "";
		if (line === "" || /^#+$/.test(line)) return;
		size += line.length;
		lines.push({ text: line.slice(0, 4000), row });
	};
	const number = (node) => {
		let own = world.of.get(node);
		if (own === undefined) { world.of.set(node, (own = String(world.next += 1))); world.all.set(own, new WeakRef(node)); }
		return own;
	};
	const use = (node, role) => {
		const fact = describe(node), on = (name) => node.getAttribute(name) === "true", tag = node.localName, field = fact.kind === "field";
		// A picture nobody named, that merely looks as if it could be pressed.
		if (fact.words === "" && role === "" ) return;
		let value = "";
		if (field) value = tag === "select" ? [...node.selectedOptions].map((one) => tidy(one.label)).join("、") : tidy(node.value ?? node.innerText);
		const marks = [[node.checked === true || on("aria-checked"), "checked"], [node.disabled === true || on("aria-disabled"), "disabled"], [on("aria-expanded"), "expanded"], [on("aria-selected"), "selected"], [on("aria-pressed"), "pressed"]].filter((one) => one[0]).map((one) => one[1]).join(" ");
		text += " \u0001" + uses.length + "\u0001 ";
		uses.push({ ref: world.id + "." + number(node), role, value: value.slice(0, 2000), marks, options: tag === "select" ? [...node.options].map((one) => tidy(one.label).slice(0, 80)) : [], fact });
	};
	const roleOf = (node) => {
		const said = (node.getAttribute("role") ?? "").split(" ")[0], type = (node.getAttribute("type") ?? "").toLowerCase();
		if (USED.test(said)) return said;
		if (node.localName === "a") return node.hasAttribute("href") ? "link" : "";
		if (node.localName === "button" || node.localName === "summary") return "button";
		if (node.localName === "select") return "combobox";
		if (node.localName === "textarea") return "textbox";
		if (node.localName === "input") return /^(checkbox|radio)$/.test(type) ? type : /^(submit|button|image|reset|file|color)$/.test(type) ? "button" : type === "range" ? "slider" : "textbox";
		return node.isContentEditable && !node.parentElement?.isContentEditable ? "textbox" : "";
	};
	const walk = (node, hand, mute, level) => {
		if (size > 150000 || uses.length >= 1500) { more = true; return; }
		if (node.nodeType === 3) { if (!mute) text += clean(node.data); return; }
		if (node.nodeType !== 1) return;
		const tag = node.localName;
		if (/^(script|style|noscript|template|head|svg|canvas|video|audio|datalist)$/.test(tag)) return;
		if (tag === "br") { text += " "; return; }
		const style = getComputedStyle(node), bare = style.display === "contents";
		if (style.display === "none" || (!bare && !node.checkVisibility()) || (style.opacity === "0" && style.pointerEvents === "none")) return;
		const place = bare ? undefined : node.getBoundingClientRect(), shown = style.visibility === "visible";
		// Folded together, or there for a screen reader alone.
		if (place && style.overflow !== "visible" && (place.height < 2 || place.width < 2)) return;
		const inline = bare || style.display.startsWith("inline"), cell = style.display === "table-cell", line = style.display === "table-row", before = row, points = style.cursor === "pointer";
		if (tag === "iframe" || tag === "frame") {
			if (place && place.width > 30 && place.height > 30) { ends(); frames.push({ at: lines.length, ref: number(node) }); }
			return;
		}
		if (line) { ends(); row = rows += 1; } else if (!inline) { if (row === 0 || cell) ends(); else text += " "; }
		if (tag === "img") { if (!mute && tidy(node.alt) !== "") text += " (图 " + tidy(node.alt).slice(0, 80) + ") "; }
		else {
			const role = roleOf(node), inner = role === "" || role === "treeitem" || role === "option" ? node.querySelector(OWN) : null;
			if (shown && (role !== "" ? inner === null : (node.hasAttribute("onclick") || (points && !hand)) && inner === null && tag !== "label" && tag !== "body" && tag !== "html")) use(node, role);
			else {
				const head = /^h[1-6]$/.test(tag) ? Number(tag[1]) : (node.getAttribute("role") === "heading" ? 2 : 0);
				if (head > 0) text += "#".repeat(Math.min(head, 4)) + " ";
				const quiet = mute || !shown || (tag === "label" && node.control != null && node.control.checkVisibility());
				const kids = tag === "slot" && node.assignedNodes().length > 0 ? node.assignedNodes() : (node.shadowRoot ?? node).childNodes;
				for (const kid of kids) walk(kid, hand || points, kid.nodeType === 1 && getComputedStyle(kid).visibility === "visible" && !(mute || tag === "label") ? false : quiet, level + 1);
			}
		}
		if (line) { ends(); row = before; } else if (!inline) { if (row === 0 || cell) ends(); else text += " "; }
	};
	if (document.body) walk(document.body, false, false, 0);
	ends();
	return { lines, uses, frames, more, view: [innerWidth, innerHeight, scrollY, (document.scrollingElement ?? document.documentElement).scrollHeight].map(Math.round) };
};
const holds = ({ ref }) => { const world = globalThis.__roam, [id, own] = ref.split("."), node = world?.id === id ? world.all.get(own)?.deref() : undefined; return node?.isConnected ? node : null; };
// The part with this number, in whichever frame it is.
const partOf = async (tab, ref) => {
	for (const frame of tab.frames()) {
		const held = await soon(frame.evaluateHandle(holds, { ref }), 2000, undefined), part = held?.asElement?.();
		if (part) return part;
	}
};
const seeFrame = async (frame, dx, dy, depth) => {
	const got = await soon(frame.evaluate(reads, { about: about.toString() }), 6000, undefined);
	if (got === undefined) return { lines: [], uses: [], more: true, view: [0, 0, 0, 0] };
	for (const use of got.uses) { use.fact.box[0] += dx; use.fact.box[1] += dy; }
	if (got.frames.length === 0 || depth > 2) return got;
	const inner = await Promise.all(frame.childFrames().slice(0, 12).map(async (child) => {
		const place = await soon(child.frameElement().then((node) => node.evaluate((node) => { const at = node.getBoundingClientRect(); return { ref: globalThis.__roam?.of.get(node), x: at.x, y: at.y }; })), 1500, undefined);
		return place === undefined ? undefined : { place, seen: await seeFrame(child, dx + place.x, dy + place.y, depth + 1) };
	}));
	// From the last to the first, so that the places before stay right.
	for (const { at, ref } of [...got.frames].reverse()) {
		const one = inner.find((one) => one?.place.ref === ref);
		if (one === undefined) continue;
		const from = got.uses.length;
		got.uses.push(...one.seen.uses);
		got.lines.splice(at, 0, ...one.seen.lines.map((line) => ({ ...line, text: line.text.replace(/\u0001(\d+)\u0001/g, (_, n) => "\u0001" + (Number(n) + from) + "\u0001") })));
		got.more ||= one.seen.more;
	}
	return got;
};
const see = async (tab) => {
	const doc = await docOf(tab), { lines, uses, more, view } = await seeFrame(tab.mainFrame(), 0, 0, 0);
	return { ...(await placeOf(tab)), doc, lines, uses, more, view };
};
// The one at the front stays there, whatever opened meanwhile.
const keep = async (front, before) => {
	if (front === "" || context.pages().every((one) => before.has(one))) return;
	await (await find(front))?.bringToFront().catch(() => {});
};
`;

const program = (asked: object, body: string) => `const args = ${JSON.stringify(asked)};\n${TOOLS}${body}`;

/** Opens an address, does steps, and reads what is there then. */
export const working = (asked: Asked): string => program(asked, String.raw`
const tab = args.target === "" ? page : await find(args.target), before = new Set(context.pages()), out = { done: 0, why: "", said: [], dialog: "", gave: [], places: [] };
if (tab === undefined) return { ...out, gone: true, places: await places() };
const file = (args.tell ?? "") === "" ? undefined : process.getBuiltinModule("node:fs");
const tell = (step, at) => { try { file?.appendFileSync(args.tell, JSON.stringify([step, out.done, ...(at ? [at.x, at.y, at.width, at.height].map(Math.round) : [0, 0, 0, 0])]) + "\n"); } catch {} };
let stands;
const box = new Promise((_, stop) => { stands = stop; });
box.catch(() => {});
const heard = (one) => {
	if (one.type() === "beforeunload") return;
	if (one.type() === "alert") {
		out.said.push(one.message().slice(0, 500));
		return void one.accept().catch(() => {});
	}
	out.dialog = one.message().slice(0, 500) || "?";
	stands(new Error("dialog"));
};
tab.on("dialog", heard);
const or = (work) => Promise.race([work, box]), began = Date.now(), time = { timeout: 8000 }, watched = watch(tab);
try {
	const open = await boxOf(tab);
	if (open !== undefined) {
		if (args.box !== undefined) await says(tab, open, args.box.yes, args.box.text);
		// It came while nobody was at work here. Who goes elsewhere has no answer for it.
		else if (open.type() === "alert") { heard(open); await wait(50); } else if (args.url !== undefined) await says(tab, open, false);
		else heard(open);
		await or(calm(tab, watched, 1500));
	}
	if (args.url !== undefined) {
		const net = await or(goes(tab, args.url));
		if (net !== undefined) out.net = net;
		await or(calm(tab, watched, 3000));
	}
	for (const [at, step] of (args.steps ?? []).entries()) {
		if (Date.now() - began > 75000) { out.why = "late"; break; }
		const part = step.ref === "" ? undefined : await or(partOf(tab, step.ref));
		if (step.ref !== "") {
			const now = part && await or(part.evaluate(about).catch(() => undefined));
			// It is there no more, or a page made something else of it, as lists do: that isn't what was meant.
			if (now === undefined || now.words !== step.words) { out.why = "gone"; break; }
			// Always the same way, so that it is known beforehand where it comes to be (planned, below).
			await or(soon(part.scrollIntoViewIfNeeded({ timeout: 1000 }), 1500));
		}
		if (file !== undefined) tell(at, part && await or(soon(part.boundingBox({ timeout: 300 }), 400)));
		try {
			if (step.do === "fill") await or(part.fill(step.text, time));
			else if (step.do === "click") await or(part === undefined ? tab.mouse.click(...spot(step), { clickCount: step.times, button: step.right ? "right" : "left" }) : part.click({ ...time, clickCount: step.times, button: step.right ? "right" : "left" }));
			else if (step.do === "hover") await or(part === undefined ? tab.mouse.move(...spot(step)) : part.hover(time));
			else if (step.do === "drag") {
				const on = step.to === "" ? undefined : await or(partOf(tab, step.to)), from = part === undefined ? spot(step) : await or(middle(part)), to = on === undefined ? [step.toX ?? from[0], step.toY ?? from[1]] : await or(middle(on));
				await tab.mouse.move(...from);
				await tab.mouse.down();
				try { await or(tab.mouse.move(...to, { steps: 15 })); } finally { await soon(tab.mouse.up(), 2000); }
			} else if (step.do === "type") await or(tab.keyboard.type(step.text));
			else if (step.do === "upload") {
				const disk = process.getBuiltinModule("node:fs");
				const files = step.files.map((one) => ({ name: one.name, mimeType: one.type ?? "application/octet-stream", buffer: disk.readFileSync(one.path) }));
				for (const { path } of step.files) try { disk.unlinkSync(path); } catch {}
				if (await part.evaluate((node) => node.localName === "input" && node.type === "file")) await or(part.setInputFiles(files, time));
				else {
					const [asks] = await or(Promise.all([tab.waitForEvent("filechooser", time), part.click(time)]));
					await or(asks.setFiles(files, time));
				}
			} else if (step.do === "go") await or(step.to === "reload" ? tab.reload(GOES) : step.to === "back" ? tab.goBack(GOES) : tab.goForward(GOES));
			else if (step.do === "script") {
				let clock;
				const late = new Promise((_, stop) => { clock = setTimeout(() => stop(new Error("Timeout: the script took too long")), 60000); });
				const ran = await or(Promise.race([tab.evaluate("(async () => {" + step.code + "\n})().then((it) => typeof it === 'string' ? it : JSON.stringify(it) ?? '')"), late])).finally(() => clearTimeout(clock));
				out.gave.push(ran.slice(0, 8000000));
			}
			else if (step.do === "select") await or(part.selectOption({ label: step.option }, time).catch(() => part.selectOption({ value: step.option }, { timeout: 1000 })));
			else if (step.do === "check") await or(part.setChecked(step.on, time));
			else if (step.do === "press") await or(part === undefined ? tab.keyboard.press(step.key) : part.press(step.key, time));
			else if (step.do === "scroll") await or(part === undefined ? tab.evaluate((by) => window.scrollBy(0, by * innerHeight), step.by) : part.scrollIntoViewIfNeeded(time));
			else if (step.text !== "") await or(tab.getByText(step.text).first().waitFor({ timeout: step.seconds * 1000 }));
			else await or(wait(step.seconds * 1000));
		} catch (error) {
			if (out.dialog !== "") throw error;
			// Where it went on to another page meanwhile, that is what the script was for.
			if (step.do === "script" && /context was destroyed|navigat/i.test(String(error))) {
				await or(calm(tab, watched, 3000));
				out.gave.push("");
				out.done += 1;
				continue;
			}
			// What exactly is wrong helps to find another way.
			out.gave.push(String(error?.message ?? error).replace(/\u001b\[\d+m/g, "").slice(0, 1000));
			out.why = /Timeout/.test(String(error)) ? "timeout" : "failed";
			break;
		}
		out.done += 1;
		if (file !== undefined) tell(at);
		if (step.do !== "fill" && step.do !== "scroll" && step.do !== "wait") await or(calm(tab, watched, 1500));
	}
	// Something may open a moment later than it was pressed.
	await keep(args.front, before);
	out.seen = await or(see(tab));
} catch (error) {
	if (out.dialog === "") {
		if (tab.isClosed()) out.gone = true;
		else throw error;
	}
}
tab.off("dialog", heard);
watched.end();
out.places = await places();
return out;
`);

/**
 * A picture of one tab, wherever it is: not of the screen, on which the person's own may be. Chrome takes seconds to draw a
 * tab at the back and hardly any time for the one in front, so it comes there for a blink. `front` goes back there after
 * that; "?" where nothing may come before it, since a person is typing.
 */
export const looking = (asked: Pick<Asked, "target" | "front">): string => program({ ...asked, look: true }, String.raw`
const tab = await find(args.target);
if (tab === undefined) return { gone: true, places: await places() };
const open = await boxOf(tab);
if (open?.type() === "alert") await says(tab, open, true);
const comes = args.front !== "?" && args.front !== args.target;
if (comes) await tab.bringToFront();
try {
	const picture = await tab.screenshot({ type: "jpeg", quality: 70, scale: "css", timeout: 15000 });
	return { data: picture.toString("base64"), ...(await placeOf(tab)) };
} finally {
	if (comes && args.front !== "") await (await find(args.front))?.bringToFront().catch(() => {});
}
`);

/** Where a step is done, in the points of the picture; no width where that is nowhere. `view`: the same as long as nothing scrolls. */
export type Spot = { x: number; y: number; width: number; height: number; view: number };
/** Where steps will be done, as far as the page as it was read tells: what is out of sight is scrolled into it first. */
export function planned(steps: readonly { by: number; box?: Fact["box"] | undefined }[], [, high, top, tall]: Seen["view"]): Spot[] {
	let now = top, view = 0;
	const to = (place: number) => {
		const next = Math.max(0, Math.min(place, tall - high));
		if (Math.round(next) !== Math.round(now)) view += 1;
		now = next;
	};
	return steps.map(({ by, box }) => {
		if (box === undefined || box[2] === 0) {
			to(now + by * high);
			return { x: 0, y: 0, width: 0, height: 0, view };
		}
		const [x, from, width, height] = box, at = from + top, y = at - now;
		// As Chrome does it: to the middle, or to the edge if some of it is seen already.
		if (y + height <= 0 || y >= high) to(at - (high - height) / 2);
		else if (y < 0) to(at);
		else if (y + height > high) to(at + height - high);
		return { x, y: Math.round(at - now), width, height, view };
	});
}

export type Chore =
	| { do: "places" }
	/** A tab of the person's own, in the empty one there is at first, or a new one. `known`: those that are somebody's. */
	| { do: "new"; url: string; known: string[] }
	| { do: "go"; target: string; url: string }
	| { do: "back" | "forward" | "reload" | "front" | "shut"; target: string };
export type Chored = { gone?: true; net?: string; target: string; places: Place[] };
/** What a person asks for beside what they do in the picture itself. */
export const chore = (asked: Chore): string => program(asked, String.raw`
let tab, net;
const at = args.target ?? "";
if (args.do === "new") {
	for (const one of context.pages()) if (one.url() === "about:blank" && !args.known.includes((await nameOf(one))?.targetId)) { tab = one; break; }
	tab ??= await context.newPage();
	await tab.bringToFront();
	net = await goes(tab, args.url);
} else if (at !== "") {
	tab = await find(at);
	if (tab === undefined) return { gone: true, target: at, places: await places() };
	const open = args.do === "front" ? undefined : await boxOf(tab);
	if (open !== undefined) await says(tab, open, false);
	if (args.do === "go") net = await goes(tab, args.url);
	else if (args.do === "back") await tab.goBack(GOES).catch(() => {});
	else if (args.do === "forward") await tab.goForward(GOES).catch(() => {});
	else if (args.do === "reload") await tab.reload(GOES).catch(() => {});
	else if (args.do === "front") await tab.bringToFront();
	else if (args.do === "shut") await tab.close();
}
return { ...(net === undefined ? {} : { net }), target: tab === undefined || tab.isClosed() ? at : (await nameOf(tab))?.targetId ?? "", places: await places() };
`);

const CALLED: Record<string, string> = { button: "按钮", link: "链接", textbox: "输入框", searchbox: "输入框", combobox: "选择框", spinbutton: "输入框", slider: "滑块", checkbox: "勾选框", radio: "单选", switch: "开关", option: "选项", tab: "标签", menuitem: "菜单项", menuitemcheckbox: "菜单项", menuitemradio: "菜单项", treeitem: "节点" };
const MARKS: Record<string, string> = { checked: "已勾选", disabled: "不能用", expanded: "已展开", selected: "已选中", pressed: "已按下" };
/** As much of a page as goes into one answer. */
const PART = 12_000;

export type Found = { ref: string; fact: Fact };
export type Text = { doc: string; lines: string[]; refs: Map<number, Found> };
/**
 * A page as an agent reads it: `[12 按钮 查询]` is what it can press or fill in. What was there `before` in the same document
 * keeps its number, so that only what changed has to be told.
 */
export function written({ doc, lines, uses, more }: Pick<Seen, "doc" | "lines" | "uses" | "more">, before?: Text): Text {
	const same = before?.doc === doc && doc !== "" ? before : undefined, known = new Map([...(same?.refs ?? [])].map(([number, { ref }]) => [ref, number])), refs = new Map<number, Found>();
	let next = Math.max(0, ...known.values());
	const named = uses.map(({ ref, role, value, marks, options, fact }) => {
		const number = known.get(ref) ?? (next += 1), told = marks.split(" ").map((mark) => MARKS[mark]).filter((mark) => mark !== undefined);
		refs.set(number, { ref, fact });
		const has = fact.kind !== "field" ? "" : ` = ${JSON.stringify(value)}`;
		// So few that they are told with it, which saves asking.
		const choice = options.length === 0 ? "" : options.length > 15 ? `，共 ${options.length} 项` : `，可选 ${options.join("/")}`;
		return `[${number} ${fact.secret ? "密码框" : (CALLED[role] ?? "可点")}${fact.words === "" ? "" : ` ${fact.words}`}${has}${choice}${told.length === 0 ? "" : `，${told.join("，")}`}]`;
	});
	const all: string[] = [];
	let row = 0;
	for (const line of lines) {
		const text = line.text.replace(/\u0001(\d+)\u0001/g, (_, at) => named[Number(at)] ?? "").trim();
		if (text === "") continue;
		if (line.row !== 0 && line.row === row) all[all.length - 1] += ` | ${text}`;
		else all.push(text);
		row = line.row;
	}
	if (more) all.push("（这一页太长，后面的没有读）");
	return { doc, lines: all, refs };
}
/** In parts that fit into an answer each. */
export function parted(lines: readonly string[]): string[] {
	const parts = [""];
	for (const line of lines) {
		if (parts.at(-1) !== "" && parts.at(-1)!.length + line.length > PART) parts.push("");
		parts[parts.length - 1] += `${line.slice(0, PART)}\n`;
	}
	return parts.map((part) => part.trimEnd());
}
/** What is new on a page and what went, or nothing if that is no shorter than all of it. */
export function changed(before: Text | undefined, now: Text): string | undefined {
	if (before === undefined || before.doc !== now.doc) return undefined;
	const count = (lines: readonly string[]) => {
		const all = new Map<string, number>();
		for (const line of lines) all.set(line, (all.get(line) ?? 0) + 1);
		return all;
	};
	const missing = (from: readonly string[], than: Map<string, number>, sign: string) => from.filter((line) => {
		const left = than.get(line) ?? 0;
		if (left > 0) than.set(line, left - 1);
		return left === 0;
	}).map((line) => `${sign} ${sign === "-" && line.length > 120 ? `${line.slice(0, 120)}…` : line}`);
	const text = [...missing(now.lines, count(before.lines), "+"), ...missing(before.lines, count(now.lines), "-")].join("\n");
	return text.length > now.lines.join("\n").length * 0.6 || text.length > PART ? undefined : text;
}
/** The lines with these words, each with those beside it. */
export function around(lines: readonly string[], words: string): string[] {
	const wanted = words.toLowerCase(), near = new Set<number>();
	for (const [at, line] of lines.entries()) if (line.toLowerCase().includes(wanted)) for (const one of [at - 1, at, at + 1]) near.add(one);
	return lines.filter((_line, at) => near.has(at));
}

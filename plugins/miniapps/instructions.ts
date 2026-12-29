// What agents are told of mini apps. The scripts in it are tried by the tests, as any mini app is.

export const DESCRIPTION =
	"Mini apps (小应用, which people may also call cards): small native interfaces on the person's iPhone, to look at (key figures, a trend, a comparison, pictures) or to use (a to-do list, " +
	"a calculator, a tracker, a form). Make one when something is easier to see than to read, or when the person wants something to use, " +
	"change or come back to. They live in the conversation, and are no project with code of its own; for prose, code, steps or a single number, just write.";

const LOOK = `export default {
	title: "本周开销", icon: "yensign.circle",
	view: () => App([
		Stats({ items: [
			{ label: "合计", value: "¥1,284", change: "比上周少 12%", tone: "good" },
			{ label: "日均", value: "¥183" },
			{ label: "最多", value: "餐饮" },
		] }),
		Chart({ label: "每天（元）", kind: "bar", points: [["一", 96], ["二", 142], ["三", 88], ["四", 205], ["五", 310], ["六", 268], ["日", 175]].map(([x, y]) => ({ x, y })) }),
		Section({ title: "花在哪里", children: [
			List({ children: [["餐饮", "fork.knife", "¥612", "48%"], ["交通", "tram.fill", "¥231", "18%"], ["日用", "basket", "¥441", "34%"]].map(([title, icon, detail, note]) => Row({ key: title, title, icon, detail, note })) }),
		] }),
	]),
}`;

const USE = `export default {
	title: "待办", icon: "checklist",
	data: { lists: { todos: { name: "text", day: "date", done: "bool" } }, values: { goal: { type: "number", start: 5 } } },
	local: { part: "未完成", name: "" },
	view: ({ lists, values, local }) => {
		const done = lists.todos.filter((t) => t.done).length, shown = lists.todos.filter((t) => local.part === "全部" || !t.done);
		return App([
			Gauge({ value: done, max: values.goal, label: \`已完成 \${done} 项，目标 \${values.goal} 项\` }),
			Segments({ value: local.part, options: ["未完成", "全部"], set: "part" }),
			List({ empty: "没有待办", children: shown.map((t) => Row({ key: t.id, title: t.name, note: t.day, check: t.done, tap: ["toggle", t.id], remove: ["remove", t.id] })) }),
			Field({ value: local.name, hint: "添加待办", set: "name", submit: ["add"] }),
		]);
	},
	tile: ({ lists }) => ({ value: \`还剩 \${lists.todos.filter((t) => !t.done).length} 项\` }),
	actions: {
		toggle: ({ lists }, id) => { const t = lists.todos.get(id); t.done = !t.done; },
		add: ({ lists, local, now }) => { if (local.name.trim() === "") return; lists.todos.add({ name: local.name.trim(), day: now.slice(0, 10), done: false }); local.name = ""; },
		remove: ({ lists }, id) => lists.todos.delete(id),
	},
}`;

const PICTURES = `export default {
	title: "周末去哪儿", icon: "map",
	view: () => App([
		Image({ picture: "lake", about: "湖边的步道", shape: "wide" }),
		Stack({ across: true, children: [Text({ text: "东湖绿道", style: "title" }), Badge({ text: "推荐", tone: "good" })] }),
		Text({ text: "地铁 40 分钟，全程平路，下午四点以后光线最好。" }),
		Divider(),
		List({ children: [
			Row({ key: "hill", title: "北山", note: "爬升 300 米，约 3 小时", detail: "22 km", picture: "hill" }),
			Row({ key: "town", title: "老城", note: "适合下雨天", detail: "8 km", picture: "town" }),
		] }),
	]),
}`;

/** Each with the pictures it names. */
export const EXAMPLES: readonly { readonly source: string; readonly pictures?: readonly string[] }[] = [{ source: LOOK }, { source: USE }, { source: PICTURES, pictures: ["lake", "hill", "town"] }];

/** All it takes to write one: with the tool that makes them, as the model has that before it at all times. */
export const MAKING = [
	"A mini app is a script, `export default { title, icon?, data?, local?, view, tile?, actions? }`: `view(state)` gives what to show, an action changes the data when the person taps. One only to look at needs no `data`, `local` or `actions`. It shows in the conversation by itself, so don't open it. Write in the person's language, and only real data. Other clients don't show it: say the conclusion in your answer, too, without repeating the figures.",
	`To look at:\n\`\`\`js\n${LOOK};\n\`\`\``,
	`To use (\`icon\` is an SF Symbol; \`tile\` is its line among the mini apps the person keeps):\n\`\`\`js\n${USE};\n\`\`\``,
	`With pictures, made with \`pictures: { lake: "out/lake.jpg", hill: "out/hill.jpg", town: "out/town.jpg" }\`:\n\`\`\`js\n${PICTURES};\n\`\`\``,
	"`data` is kept on the server and shared with you: `lists` of rows (each gets an `id`), and single `values`. Types: text, number, bool, date (\"2026-01-31\", or with \"T09:00\"); any may be null. `local` is this phone's alone and not kept: tabs, what is being typed. In `view` everything is read only and lists are plain arrays; in actions a list has get(id), add(fields), delete(id), move(id, beforeId), all(). `now`, beside `lists`, `values` and `local`, is the time as text, \"2026-01-31T09:00:00+08:00\". There is no network, no timer and no import.",
	"Pictures are files of the session, a PNG, JPEG, WebP or GIF: `pictures: { id: path }` in make, edit, rewrite or change puts them into the mini app, `id: null` takes one out. The mini app has its own copy, so the file may go. Name one by its id, in `Image` or a `Row`; a row's own field may hold the id. One from the web you download into a file first. What is written in a picture is too small to read: say it in Text.",
	[
		"Components are called with one object of fields; `[…]` alone means children. What is false or null among children is left out.",
		"- App([…]) is the outermost. Stack({ across?, align?, children }), Grid({ columns: 1-6, children }), Section({ title?, note?, children }), Bar([…]) stays at the foot, Divider()",
		'- Text({ text, style?: "body"|"title"|"note"|"display"|"code", tone?, align? }), Image({ picture, about?, shape?: "own"|"wide"|"square"|"round" }), Icon({ name, size?: "small"|"medium"|"large", tone?, motion? }), Badge({ text, tone?, motion? }), Stats({ items: [{ label, value, change?, tone? }] }) (1-4), Chart({ label?, kind?: "line"|"bar", points: [{ x, y }], limit? }), Table({ columns, rows }), Gauge({ value, min?, max?, label? }), Progress({ value?: 0-1, label? })',
		'- Button({ title, icon?, style?: "plain"|"glass"|"prominent", tone?: "bad", on?, disabled?, tap })',
		"- Toggle({ title, note?, icon?, value }), Slider({ title?, value, min, max, step?, unit? }), Stepper({ title, value, min?, max?, step?, unit? }), Segments({ value, options: 2-5 }), Menu({ title, value?, options }), DatePicker({ title, value, time? }): each with `tap: [action, …args]`, whose action gets the new value last, or `set: \"name\"`, which puts it into `local`",
		'- Field({ value, set, hint?, title?, kind?: "text"|"number"|"long", submit? }): what is typed goes into `local`, as text',
		"- List({ empty?, move?: action, children: Rows }), Row({ key, title, note?, detail?, icon?, picture?, tone?, check?, tap?, remove? }); `move`'s action gets (id, beforeId)",
		'tone: "plain", "good", "warn", "bad", "quiet". motion: "pulse", "bounce", "spin", "breathe", which goes on for as long as it is said. Whatever comes, goes or changes is animated by itself. Colours, sizes and spacing are the phone\'s.',
	].join("\n"),
	[
		"How a good one looks:",
		"- One thing it is for. What the person looks for first is at the top and the largest: a figure (Stats, or one Text of style \"display\"), the picture, or what they press. The conversation shows about one screen of it.",
		"- Three levels are enough: what counts, what belongs to it, and notes. Put what belongs together into a Section with a short title; a Divider only between unlike things. No Section around everything, none within another.",
		"- Few kinds of things: figures, one chart, one list do more than a bit of everything. The same kind of thing looks the same everywhere: many things are a List, not a Stack of Texts; numbers to compare are a Chart or a Table, not sentences.",
		"- Leave room. A Grid is for keys, small pictures and choices of a word or two; whatever has a sentence in it takes the full width.",
		"- Short words: a label is one or two, a number has its unit (\"1.24 s\"), a chart's unit is in its label. No emoji, no title in `view` (the phone shows it).",
		"- Tone says something: good, bad, late. Most is plain. At most one prominent button, for what is done most; `bad` for what can't be undone. An icon in every row, or in none.",
		"- Say what is there when nothing is: `empty` in words that tell what to do.",
		"Compute in `view` rather than keep what follows from other data.",
	].join("\n"),
	"The person watches it being drawn: write `title` and `icon` first, `view` before `tile` and `actions`, and in `view` what stands on top first. What is told in one piece (a List of rows from data, a Chart) comes once it is whole.",
	"A mini app is tried before it is kept: empty, with data, with every control tapped, and for what won't fit a phone. What is wrong comes back in words, and nothing is kept: correct it and call again. Put the first data in `ops`, not in the script. Then look at it once, in a step of its own, with `tools.shanhai__miniapps__miniapp__look({ app })` in code mode: if the person has the iPhone app open you get a picture of how it looks there. Improve what is crowded, cut off or out of balance, once or twice, not more. What changes a mini app is in code mode, too, in the namespace `shanhai__miniapps__miniapp`: `edit` (exact replacements; its data stays, and a field keeps its type), `rewrite`, `change` (data and pictures: do that, too, when the person tells you something the mini app should have).",
].join("\n\n");

/** Of the tools that go on with one, behind code mode. */
export const INSTRUCTIONS =
	"Mini apps are made with `shanhai__miniapps__miniapp__make`, whose description says how a mini app's script is written; that holds for edit and rewrite, too. " +
	"What is wrong with a change comes back in words, and the mini app stays as it was. After a change that shows, look at it once.";

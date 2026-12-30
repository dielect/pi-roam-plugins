// How a mini app is written: what an agent reads once it is to make one, and only as much of it as that one needs. The scripts
// in it are tried by the tests, as any mini app is.

const LOOK = `export default {
	title: "本周开销", icon: "yensign.circle",
	view: () => App([
		Stack({ children: [Text({ text: "¥1,284", style: "display" }), Text({ text: "比上周少 12%，日均 ¥183", style: "note", tone: "good" })] }),
		Chart({ label: "每天（元）", kind: "bar", points: [["一", 96], ["二", 142], ["三", 88], ["四", 205], ["五", 310], ["六", 268], ["日", 175]].map(([x, y]) => ({ x, y })) }),
		Section({ title: "花在哪里", children: [
			List({ children: [["餐饮", "fork.knife", "¥612", "48%"], ["交通", "tram.fill", "¥231", "18%"], ["日用", "basket", "¥441", "34%"]].map(([title, icon, detail, note]) => Row({ key: title, title, icon, detail, note })) }),
		] }),
	]),
}`;

const USE = `export default {
	title: "待办", icon: "checklist",
	data: { lists: { todos: { name: "text", day: "date", done: "bool" } }, values: { goal: { type: "number", start: 5 } } },
	local: { name: "" },
	view: ({ lists, values, local }) => {
		const open = lists.todos.filter((t) => !t.done), done = lists.todos.filter((t) => t.done);
		const row = (t) => Row({ key: t.id, title: t.name, note: t.day, check: t.done, tap: ["toggle", t.id], remove: ["remove", t.id] });
		return App([
			Gauge({ value: done.length, max: values.goal, label: \`已完成 \${done.length} 项，目标 \${values.goal} 项\` }),
			List({ empty: "都做完了，在下面添加新的", children: open.map(row) }),
			Field({ value: local.name, hint: "添加待办", set: "name", submit: ["add"] }),
			done.length > 0 && Section({ title: "已完成", children: [List({ children: done.map(row) })] }),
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

const NOTES = `export default {
	title: "京都散步", icon: "camera",
	data: { lists: { liked: {} } },
	view: ({ lists }) => App([Notes({ style: "stroll", like: "like", liked: lists.liked.map((one) => one.id), children: [
		Note({ key: "yasaka", title: "八坂塔下，等一束斜阳", note: "东山", icon: "mappin.and.ellipse", pictures: ["yasaka", "alley"],
			text: "傍晚从二年坂慢慢走上来，别急着站到街心。屋檐的影子爬过石路，塔尖还亮着，这时候再按快门。\\n\\n沿八坂通往西走，回头看一次。" }),
		Note({ key: "matcha", title: "打一碗薄茶", note: "宇治", icon: "mappin.and.ellipse", pictures: ["matcha"], text: "先把茶碗捧一会儿。苦味过去，是很长的回甘。" }),
	] })]),
	actions: { like: ({ lists }, key) => { if (lists.liked.get(key)) lists.liked.delete(key); else lists.liked.add({ id: key }); } },
}`;

/** The layouts, each a component that has the App to itself, and when to take it. */
export const LAYOUTS: Readonly<Record<string, string>> = {
	Notes: "图文笔记: two columns of photographs, each opening into a short text of its own, and a heart for those the person likes. For places, outfits, recipes, finds: when each thing has a good picture and a few sentences.",
};

type Guide = { readonly text: string; readonly examples: readonly { readonly source: string; readonly pictures: readonly string[] }[] };
const js = (source: string) => `\`\`\`js\n${source};\n\`\`\``, points = (...lines: string[]) => lines.map((line) => `- ${line}`).join("\n");

/** Of any of them. */
const BASICS = [
	"A mini app is a script, `export default { title, icon?, data?, local?, view, tile?, actions? }`: `view(state)` gives what to show, an action changes the data when the person taps. One only to look at needs no `data`, `local` or `actions`. It shows in the conversation by itself, so don't open it. Write in the person's language, and only real data. Other clients don't show it: say the conclusion in your answer, too, without repeating the figures.",
	"`data` is kept on the server and shared with you: `lists` of rows (each gets an `id`), and single `values`. Types: text, number, bool, date (\"2026-01-31\", or with \"T09:00\"); any may be null. `local` is this phone's alone and not kept: what is being typed, what is unfolded. In `view` everything is read only and lists are plain arrays; in actions a list has get(id), add(fields), delete(id), move(id, beforeId), all(). `now`, beside `lists`, `values` and `local`, is the time as text, \"2026-01-31T09:00:00+08:00\". There is no network, no timer and no import.",
	"Pictures are files of the session, a PNG, JPEG, WebP or GIF: `pictures: { id: path }` in make, edit, rewrite or change puts them into the mini app, `id: null` takes one out. The mini app has its own copy, so the file may go. A component names one by its id, and a row's own field may hold it. One from the web you download into a file first. What is written in a picture is too small to read: say it in words.",
	"A mini app is tried before it is kept: empty, with data, with every control tapped, and for what won't fit a phone. What is wrong comes back in words, and nothing is kept: correct it and call again. Put the first data in `ops`, not in the script. Then look at it once, in a step of its own, with `tools.shanhai__miniapps__miniapp__look({ app })` in code mode: if the person has the iPhone app open you get a picture of how it looks there. Improve what is crowded, cut off or out of balance, once or twice, not more. What changes a mini app is in code mode, too, in the namespace `shanhai__miniapps__miniapp`: `edit` (exact replacements; its data stays, and a field keeps its type), `rewrite`, `change` (data and pictures: do that, too, when the person tells you something the mini app should have).",
].join("\n\n");

const COMPONENTS = [
	`To look at:\n${js(LOOK)}`,
	`To use (\`icon\` is an SF Symbol; \`tile\` is its line among the mini apps the person keeps):\n${js(USE)}`,
	`With pictures, made with \`pictures: { lake: "out/lake.jpg", hill: "out/hill.jpg", town: "out/town.jpg" }\`:\n${js(PICTURES)}`,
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
		"- One page, read from top to bottom, without tabs: what matters less stands further down, in a Section of its own, or is left out. Neither Segments nor a row of Buttons leads to other pages. Segments only show the same thing in another way (week or month, open or all), at most one of them, right above what it changes. Two unlike jobs are two mini apps.",
		"- Three levels are enough: what counts, what belongs to it, and notes. Put what belongs together into a Section with a short title; a Divider only between unlike things. No Section around everything, none within another.",
		"- Few kinds of things: figures, one chart, one list do more than a bit of everything. The same kind of thing looks the same everywhere: many things are a List, not a Stack of Texts; numbers to compare are a Chart or a Table, not sentences.",
		"- Leave room. A Grid is for keys, small pictures and choices of a word or two; whatever has a sentence in it takes the full width.",
		"- Short words: a label is one or two, a number has its unit (\"1.24 s\"), a chart's unit is in its label. No emoji, no title in `view` (the phone shows it).",
		"- Tone says something: good, bad, late. Most is plain. At most one prominent button, for what is done most; glass is for keys and one or two more things to do, and what is done to a single row is that row's `tap`. `bad` for what can't be undone. An icon in every row, or in none.",
		"- Say what is there when nothing is: `empty` in words that tell what to do.",
		"Compute in `view` rather than keep what follows from other data.",
	].join("\n"),
	"The person watches it being drawn: write `title` and `icon` first, `view` before `tile` and `actions`, and in `view` what stands on top first. What is told in one piece (a List of rows from data, a Chart) comes once it is whole.",
].join("\n\n");

/** `lines`: what there is to know of its component. */
const layout = (source: string, pictures: readonly string[], ...lines: string[]): Guide => ({ text: [BASICS, js(source), points(...lines)].join("\n\n"), examples: [{ source, pictures }] });

/** By what they are about: a layout, or all that is put together. Each is all it takes. */
export const GUIDES: Readonly<Record<string, Guide>> = {
	components: { text: `${BASICS}\n\n${COMPONENTS}`, examples: [{ source: LOOK, pictures: [] }, { source: USE, pictures: [] }, { source: PICTURES, pictures: ["lake", "hill", "town"] }] },
	Notes: layout(NOTES, ["yasaka", "alley", "matcha"],
		"`Notes({ style?, like?, liked?, empty?, children })` stands alone in the App: the phone draws the title, the columns, the page of each note and the way to those liked. Add nothing for that.",
		'`style`: "stroll" lets the pictures be as high as they are, "compact" is closer together, for food and things, "airy" leaves more room, for few and tall ones.',
		"`Note({ key, title, note?, icon?, pictures?, text? })`: the first of `pictures` is its cover, all of them are on its page. `title` is what makes one want to open it, up to about 16 letters. `note` is a word or two, a place or a price, with an SF Symbol as its `icon`, the same for all. `text` is what you would tell a friend, two to six sentences, with an empty line between paragraphs.",
		"`like` names the action that gets the key of a note as its heart is tapped, and `liked` are the keys that are; leave both out where liking says nothing.",
		"Four to twenty notes. The two best stand first: the conversation shows about four.",
		"It lives from its pictures: get one for every note yourself, before you make it. Search the web and download them, or have them made if you can make pictures: photographs of what the note is about, in one mood, some upright and some wide, no logos and no text in them. A note without one shows the first letter of its title."),
};

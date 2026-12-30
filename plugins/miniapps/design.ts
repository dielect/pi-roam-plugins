// What makes a mini app hard to read on a phone, said to its author before anybody sees it. It only holds against a mini app what is
// sure to look wrong; the rest is told in the instructions and seen in the picture `look` gives.

/** How wide a mini app is within, in points, on the narrowest phone there is. */
const WIDE = 320, GAP = 10;
/** About how wide words are: a Chinese letter is as wide as it is high, a Latin one about half of that. */
export const wide = (text: string, size: number): number => [...text].reduce((sum, letter) => sum + (letter.codePointAt(0)! > 0x2e7f ? size : size * 0.55), 0);
const short = (text: string) => JSON.stringify(text.length > 24 ? `${text.slice(0, 24)}…` : text);

type Part = { readonly component: string; readonly children?: readonly Part[]; readonly [field: string]: any };

/** `bare`: with no data, when all it says is its author's own words and not what people wrote. */
export function flaws(app: Part, title: string, bare: boolean): string[] {
	const found = new Set<string>(), all: Part[] = [];
	const no = (text: string) => void found.add(text);
	const walk = (part: Part, room: number, parents: readonly string[]) => {
		all.push(part);
		const children = part.children ?? [], own = parents.at(-1);
		switch (part.component) {
			case "Button": {
				const keys = own === "Grid" || own === "Bar", needs = wide(part.title, 15.5) + (part.icon === undefined ? 0 : 24) + (keys ? 12 : part.style === undefined || part.style === "plain" ? 0 : 36);
				if (needs > room * 1.15) no(`the button ${short(part.title)} has about ${Math.round(room)} points and needs ${Math.round(needs)}: a shorter word, or fewer columns`);
				break;
			}
			case "Segments": {
				const each = room / part.options.length - 14, long = part.options.find((option: string) => wide(option, 13) > each * 1.1);
				if (long !== undefined) no(`the segment ${short(long)} is too long for one of ${part.options.length}: shorter words, or a Menu`);
				break;
			}
			case "Stats":
				for (const { label, value } of part.items) {
					if (wide(value, 21) > 290) no(`the figure ${short(value)} is too long: a number and its unit, the rest in \`label\` or \`change\``);
					if (wide(label, 12) > 170) no(`the label ${short(label)} is too long: a word or two`);
				}
				if (parents.includes("Grid")) no("Stats lays its figures out by itself: take it out of the Grid");
				break;
			case "Table":
				if (part.columns.length > 4) no(`a table of ${part.columns.length} columns is wider than a phone: 4 at most, or a List with \`note\` and \`detail\``);
				break;
			case "Badge":
				if (wide(part.text, 12.5) > 180) no(`the badge ${short(part.text)} is too long: a badge is a word or two`);
				break;
			case "Text":
				if (part.style === "display" && wide(part.text, 46) * 0.45 > room) no(`${short(part.text)} is too long for style "display", which is for one number or word`);
				if (part.style === "title" && wide(part.text, 18) > room * 2) no(`${short(part.text)} is too long for style "title"`);
				if (bare && part.style !== "code" && [...part.text].length > 280) no(`the text ${short(part.text)} has ${[...part.text].length} letters: a mini app says what counts in a sentence or two, the rest belongs in your answer`);
				break;
			case "Notes":
			case "Checklist":
			case "Slip":
			case "Posters":
			case "Journal":
			case "Story":
			case "Album":
			case "Breath":
			case "Console":
			case "Track":
				if (own !== "App" || (app.children ?? []).length > 1) no(`${part.component} is a whole page: it stands alone, directly in the App`);
				if (part.component === "Slip" && (children.length < 1 || children.length > 5)) no("a Slip has one to five things to set");
				if (part.component === "Console" && children.length > 4) no(`${children.length} faders: 4 at most`);
				if (part.component === "Console" && wide(part.preset ?? "", 15) > 150) no(`the preset ${short(part.preset)} is too long for the display: up to 8 letters`);
				if (part.component === "Track") {
					for (const end of [part.from, part.to]) if (wide(end.code, 41) > 135) no(`${short(end.code)} is too long to stand large: a code or a short name, up to 3 Chinese or 5 Latin letters; the rest in \`title\``);
					for (const { label, value } of part.details ?? []) if (wide(value, 22) > 105 || wide(label, 13) > 105) no(`the detail ${short(label)}: ${short(value)} is too long: three stand side by side`);
				}
				if (part.component === "Slip" && wide(part.value, 40) > 330) no(`the result ${short(part.value)} is too long: a number, with its unit in \`unit\``);
				break;
			case "Channel":
				if (wide(part.title, 13) > 56) no(`the channel ${short(part.title)} is too long: up to 4 letters`);
				break;
			case "Poster":
				if (wide(part.title, 15) > 200) no(`the title ${short(part.title)} is too long for a poster: up to about 12 letters, the rest in \`text\``);
				break;
			case "Scene":
				if (wide(part.title, 25) > 640) no(`the title ${short(part.title)} is too long for a picture: up to about 14 letters, the rest in \`text\``);
				if (wide(part.text ?? "", 15) > 760) no(`${short(part.text)} is too long to stand on a picture: a sentence; what is to be read is a Journal`);
				break;
			case "Item":
				if (bare && wide(part.title, 16) > 560) no(`${short(part.title)} is too long for a list to tick off: what to do in a few words`);
				break;
			case "Note":
				if (wide(part.title, 15) > 330) no(`the title ${short(part.title)} is too long for a note: up to about 16 letters, the rest in \`text\``);
				break;
			case "Section":
				if (parents.includes("Section")) no("a Section within a Section: one level of them is enough");
				break;
			case "Bar":
				if (children.length > 3) no(`${children.length} things in a Bar: 3 at most`);
				break;
			case "Stack": {
				if (part.across !== true) break;
				// Words take what is left; the rest is as wide as it is.
				const least = children.reduce((sum, child) => sum + (child.component === "Button" ? wide(child.title, 15.5) * 0.7 + (child.icon === undefined ? 0 : 22) + (child.style === undefined || child.style === "plain" ? 0 : 36) : child.component === "Badge" ? wide(child.text, 12.5) + 20 : child.component === "Icon" ? 26 : child.component === "Text" ? Math.min(60, wide(child.text, 15)) : 90), GAP * Math.max(0, children.length - 1));
				if (least > room * 1.1) no(`${children.length} things side by side need about ${Math.round(least)} points and have ${Math.round(room)}: fewer, or a Grid of 2 columns`);
				break;
			}
		}
		if (bare) for (const field of ["title", "text", "label", "note"]) if (typeof part[field] === "string" && /\p{Emoji_Presentation}/u.test(part[field]) && /[\p{L}\p{N}]/u.test(part[field])) no(`${short(part[field])}: no emoji among words, use an icon or a tone`);
		const columns = part.component === "Grid" ? part.columns : part.component === "Bar" ? Math.max(1, children.length) : 1;
		for (const child of children) walk(child, (room - GAP * (columns - 1)) / columns, [...parents, part.component]);
	};
	walk(app, WIDE, []);
	const of = (component: string, holds: (part: Part) => boolean = () => true) => all.filter((part) => part.component === component && holds(part)).length;
	if (of("Button", ({ style }) => style === "prominent") > 1) no("more than one prominent button: only what is done most is prominent");
	if (of("Text", ({ style }) => style === "display") > 2) no('more than two texts of style "display": only what counts most is that large');
	if (all.filter(({ motion }) => motion !== undefined).length > 2) no("more than two things that keep moving: motion is for what is going on right now");
	if ((app.children ?? []).length > 10) no(`${app.children!.length} things directly in the App: group what belongs together in Sections, or show less`);
	const first = app.children?.[0];
	if (first?.component === "Text" && first.text.trim() === title.trim()) no("the first line says the title again, which the phone shows above it");
	return [...found].slice(0, 6);
}

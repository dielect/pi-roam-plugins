import { checkValue } from "@earendil-works/pi-roam/v1";
import { type Card, PARTS } from "./contract.ts";

/**
 * What is wrong with a card, in words its author can act on, or nothing. Each part is held against its own schema: against
 * all of them at once, the answer would only be that none fits.
 */
export function wrong(given: unknown): string | undefined {
	const list = (given as { components?: unknown } | null)?.components;
	if (!Array.isArray(list)) return "Pass { components: [...] }.";
	if (list.length > 13) return "A card has at most 13 components, the root included.";
	const seen = new Set<string>();
	for (const [at, part] of list.entries()) {
		const name = part?.component, where = `components[${at}]${typeof name === "string" ? ` (${name})` : ""}`;
		if (!Object.hasOwn(PARTS, name)) return `${where}: component must be one of ${Object.keys(PARTS).join(", ")}.`;
		if ((at === 0) !== (name === "Card")) return "The first component, and only that one, is the Card with id \"root\".";
		const problem = checkValue(PARTS[name as keyof typeof PARTS], part);
		if (problem !== undefined) return `${where}: ${JSON.stringify(problem)}`;
		if (seen.has(part.id)) return `${where}: the id "${part.id}" is taken.`;
		seen.add(part.id);
		if (name === "Table") {
			const short = part.rows.findIndex((row: string[]) => row.length !== part.columns.length);
			if (short >= 0) return `${where}: rows[${short}] has ${part.rows[short].length} cells for ${part.columns.length} columns.`;
		}
	}
	if (list.length === 0) return "The first component is the Card with id \"root\".";
	const { children } = list[0] as { children: string[] };
	const missing = children.find((id) => id === "root" || !seen.has(id)), again = children.find((id, at) => children.indexOf(id) !== at);
	if (missing !== undefined) return `children names "${missing}", which no component has.`;
	if (again !== undefined) return `children names "${again}" twice.`;
	const left = [...seen].find((id) => id !== "root" && !children.includes(id));
	return left === undefined ? undefined : `"${left}" is in no children, so it would not show.`;
}

export const asCard = (given: unknown): Card => {
	const problem = wrong(given);
	if (problem !== undefined) throw new Error(problem);
	return given as Card;
};

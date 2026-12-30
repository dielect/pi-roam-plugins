// A patch for Pi Roam (1.12.0), not a part of the image model; when and how it goes is in the README, 临时补丁.
//
// The pictures of a conversation go to its model again with every request. Pi Roam lets each be 4.5 MB, however many there
// are, so that two large ones may be more than a server takes at once (413). It then makes the conversation shorter by its
// words, to which a picture is a small thing, and so may well keep both. Here a heavy one becomes a JPEG, and where they
// are too much together, the oldest stay behind. That is so on the way to the model alone: the
// conversation keeps them as they came, which is what a person sees, and so do their files.
import { createHash } from "node:crypto";
import { defineExtension, GenerationTask, hook, type ImageProcessor, imageLimits, type Message } from "@earendil-works/pi-roam/v1/worker";
import { images } from "./plugin.ts";

/** What one picture may weigh, in bytes of base64: at full size, a painted one is about half of it as a JPEG. */
export const LIGHT = 1_000_000;
/** What all of a request may: four of them, which is what Pi Roam reads of one message. */
export const TOGETHER = 4 * LIGHT;
/** Once it is too much, this much stays, so that not every new picture changes how the request begins, which the provider remembers. */
const AFTER = TOGETHER / 2;
/** How many it remembers as they became: the same ones go with every request. */
const KEPT = 24;

type Limits = ReturnType<typeof imageLimits>;
type Picture = { type: "image"; data: string; mimeType: string };
export const GONE = "(A picture stood here. It is left out now, to keep the request small enough. If you need it again, read its file again.)";

/** Makes a heavy picture light, and remembers it. One that can't be read stays as it is. */
export function lightens(processor: () => ImageProcessor) {
	const known = new Map<string, Picture>();
	return async (picture: Picture, limits: Limits): Promise<Picture> => {
		if (picture.data.length <= LIGHT) return picture;
		const key = `${limits.maxWidth}x${limits.maxHeight} ${createHash("sha256").update(picture.data).digest("base64")}`;
		let light = known.get(key);
		if (light === undefined) {
			const made = await processor().prepare(Buffer.from(picture.data, "base64"), picture.mimeType, { ...limits, maxBytes: Math.min(limits.maxBytes, LIGHT) }).catch(() => undefined);
			if (made === undefined) return picture;
			light = { type: "image", data: made.data, mimeType: made.mimeType };
		}
		known.delete(key);
		known.set(key, light);
		if (known.size > KEPT) known.delete(known.keys().next().value!);
		return light;
	};
}

/** Which of them stay behind, each by its weight; `turn`: those of one turn are new to the model together, and go last. */
export function leaves(all: readonly { weight: number; turn: number }[]): Set<number> {
	const gone = new Set<number>();
	let from = 0, sum = 0;
	const drop = () => {
		gone.add(from);
		sum -= all[from++]!.weight;
	};
	// From the first on, as they came: so what stayed behind once does so in every request after.
	for (const [at, { turn }] of all.entries()) {
		sum += all[at]!.weight;
		if (sum <= TOGETHER) continue;
		while (sum > AFTER && all[from]!.turn < turn) drop();
		while (sum > TOGETHER && from < at) drop();
	}
	return gone;
}

/** The messages as they go to the model, or nothing where they may go as they are. */
export async function lightened(messages: readonly Message[], light: (picture: Picture) => Promise<Picture>): Promise<Message[] | undefined> {
	const found: { weight: number; turn: number; was: Picture; is: Picture }[] = [];
	let turn = 0;
	for (const { role, content } of messages) {
		if (role === "assistant") turn++;
		if ((role !== "user" && role !== "toolResult") || typeof content === "string") continue;
		for (const one of content) if (one.type === "image") {
			const is = await light(one);
			found.push({ weight: is.data.length, turn, was: one, is });
		}
	}
	const gone = leaves(found);
	if (gone.size === 0 && found.every(({ was, is }) => was === is)) return undefined;
	let at = 0;
	const next = <T extends { type: string }>(one: T) => {
		if (one.type !== "image") return one;
		const place = at++;
		return gone.has(place) ? { type: "text" as const, text: GONE } : found[place]!.is;
	};
	return messages.map((one) => ((one.role !== "user" && one.role !== "toolResult") || typeof one.content === "string" ? one : { ...one, content: one.content.map(next) }) as Message);
}

export function lighter(processor: () => ImageProcessor) {
	const light = lightens(processor);
	return defineExtension({
		name: images.id("lighter"),
		hooks: [
			hook(GenerationTask, {
				beforeRequest: async ({ messages }, api, context) => {
					const { model: chosen } = await api.agent(context), model = chosen === undefined ? undefined : api.models.getModel(chosen.provider, chosen.modelId);
					// A model that sees none gets none.
					if (model !== undefined && !model.input.includes("image")) return undefined;
					const limits = imageLimits(model), now = await lightened(messages, (picture) => light(picture, limits));
					return now === undefined ? undefined : { messages: now };
				},
			}),
		],
	});
}

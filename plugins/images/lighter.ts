// The pictures that an agent looks at go to its model again with every request. Pi Roam lets each be 4.5 MB, however many
// there are, so that two large ones may be more than a server takes at once (413). It then makes the conversation
// shorter by its words, to which a picture is a small thing, and so may well keep both.
import { defineExtension, hook, type ImageProcessor, imageLimits, fitImages, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { images } from "./plugin.ts";

/** What one picture may weigh there, in bytes of base64: at full size, a painted one is about half of it as a JPEG. */
export const LIGHT = 1_000_000;

/**
 * Before Pi Roam's own fitting, which is always the last. As large as the model takes it, only that a heavy PNG becomes a
 * JPEG; what is light enough stays as it is, and so does the file it was read from.
 */
export const lighter = (processor: () => ImageProcessor) =>
	defineExtension({
		name: images.id("lighter"),
		hooks: [
			hook(ToolTask, {
				afterTool: async (call, result, api, context) => {
					// What a script asked for is the script's; the model gets what the script gives.
					if (call.parent !== undefined || !result.output?.some((one) => one.type === "image" && one.data.length > LIGHT)) return undefined;
					const { model } = await api.agent(context), limits = imageLimits(model === undefined ? undefined : api.models.getModel(model.provider, model.modelId));
					const fitted = await fitImages(result.output, { ...limits, maxBytes: Math.min(limits.maxBytes, LIGHT) }, processor());
					if (fitted.kind === "unchanged") return undefined;
					const told = fitted.notes.length === 0 ? [] : [{ severity: "info" as const, code: "image", message: fitted.notes.join(" ") }];
					return { ...result, output: fitted.content, diagnostics: [...(result.diagnostics ?? []), ...told] };
				},
			}),
		],
	});

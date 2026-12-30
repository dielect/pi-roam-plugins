import { contribute, defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { ImageModel, PROVIDER } from "./contract.ts";
import { lighter } from "./lighter.ts";
import { generateImages } from "./openai.ts";
import { images } from "./plugin.ts";

const nothing = (): never => {
	throw new Error("shanhai.images: there is no model for sessions here");
};

export default defineFacet((host, self) => {
	thingHarness(self, ImageModel);
	// In every session, whichever model painted.
	contribute(host, images.id("lighter"), (own) => {
		const runtime = own.registry(WorkerRuntime);
		own.contribute(HarnessPlugins, [lighter(() => runtime.value.images)]);
	});
	// Pi Roam's own tool asks here, with the address and the key that the server gives for each request.
	self.contribute(ModelProviderCode, [
		{ kind: ImageModel.name, load: async (): Promise<Provider> => ({ id: PROVIDER, name: "Image model", auth: { apiKey: { name: "API key", resolve: async () => undefined } }, getModels: () => [], stream: nothing, streamSimple: nothing, generateImages }) },
	]);
});

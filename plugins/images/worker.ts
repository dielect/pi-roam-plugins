import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { ImageModel, PROVIDER } from "./contract.ts";
import { generateImages } from "./openai.ts";

const nothing = (): never => {
	throw new Error("shanhai.images: there is no model for sessions here");
};

export default defineFacet((_host, self) => {
	thingHarness(self, ImageModel);
	// Pi Roam's own tool asks here, with the address and the key that the server gives for each request.
	self.contribute(ModelProviderCode, [
		{ kind: ImageModel.name, load: async (): Promise<Provider> => ({ id: PROVIDER, name: "Image model", auth: { apiKey: { name: "API key", resolve: async () => undefined } }, getModels: () => [], stream: nothing, streamSimple: nothing, generateImages }) },
	]);
});

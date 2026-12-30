import { method, nul, obj, opt, Server, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { images } from "./plugin.ts";

export const VERSION = "0.3.1";

/** Which version of the plugin answers: how the app finds out that it can offer this. For whoever is signed in. */
export const About = images.remote("about", { version: 1, params: {}, hostAddress: () => Server(), state: {}, methods: { version: method(obj({}), str()) } });

/**
 * A model provider with one image model and none for sessions, so that Pi Roam's own `generate-images` finds it among the
 * others. There while one is chosen; to delete it is to choose none.
 */
export const ImageModel = images.thing("model", { implements: ModelProvider, version: 1, ticks: {}, input: obj({}) });
export const PROVIDER = "shanhai-images" as ProviderTypeId;

const Address = str({ min: 1, max: 2000 });
/** `source`: the provider it was chosen from, which is the app's to know; nothing here goes there. */
export const Chosen = obj({ model: str({ min: 1, max: 200 }), name: str({ min: 1, max: 200 }), address: Address, source: str({ max: 200 }) });
export type Chosen = Static<typeof Chosen>;

/** The one image model, for owners alone. A key goes in and never comes out again. */
export const Choice = images.remote("choice", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { chosen: union([Chosen, nul()]) },
	methods: {
		/**
		 * `key`: "" where the server wants none. Without it the one there is stays, which is refused with `key-needed` where
		 * there is none, or where it is for another address.
		 */
		choose: method(obj({ ...{ model: str({ min: 1, max: 200 }), name: str({ min: 1, max: 200 }), address: Address, source: str({ max: 200 }) }, key: opt(str({ max: 4000 })) })),
		none: method(),
	},
});

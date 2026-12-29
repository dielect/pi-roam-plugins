import { constant, type Context, defineFacet, eq, forbidden, invalid, method, nul, obj, PluginError, query, str, ThingId, union } from "@earendil-works/pi-roam/v1";
import { DEFAULT_PROMPT_CACHE, type ModelId, type ModelsRefreshedAt, PromptCache } from "@earendil-works/pi-roam/v1/providers";
import { admitOwner, makeThing, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelDefinitions, ModelRows, modelRows, setPromptCache } from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { About, Choice, Chosen, ImageModel, PROVIDER, VERSION } from "./contract.ts";
import { images } from "./plugin.ts";

/** The one that is chosen, if any. `token`: its key's in Pi Roam's vault, "" where the server wants none. */
const Rows = images.table("models", {
	version: 1,
	columns: { slot: str(), thing: ThingId, token: str(), model: str(), name: str(), address: str(), source: str() },
	key: ["slot"],
});
const SLOT = "one", KEY = "model";

const Keeper = images.local("keeper", {
	version: 1,
	params: {},
	members: {
		chosen: union([Chosen, nul()]),
		choose: method(obj({ chosen: Chosen, key: union([str(), nul()]) })),
		none: method(),
		/** Its thing was deleted. Safe to do again. */
		gone: method(obj({ thing: ThingId })),
		/** What a request goes with: the key, and in one piece with it the only address that it is for. */
		auth: method(obj({ thing: ThingId }), obj({ address: str(), key: str() })),
	},
});
const PromptCacheValue = images.thingValue(ImageModel, "prompt-cache", { version: 1, schema: PromptCache, empty: DEFAULT_PROMPT_CACHE });
/** None of its models is for sessions. */
const NoRows = images.local("no-rows", { version: 1, params: {}, members: { rows: ModelRows } });

const no = (code: string, message: string) => new PluginError(images.id(code), message);
/** With nothing in it that the key would go elsewhere for, or that is no address of an API. */
const plainAddress = (text: string): string => {
	const url = URL.canParse(text) ? new URL(text) : undefined;
	if (url === undefined || !["http:", "https:"].includes(url.protocol) || url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") throw invalid("args", "the address must be an http or https address, without a name, password or query in it");
	return url.href.replace(/\/+$/, "");
};

export default defineFacet((host, self) => {
	host.serve(About, (_params, principal) => {
		if (principal.kind !== "person") throw forbidden("images: for people only");
		return { version: async () => VERSION };
	});
	host.serve(NoRows, (_params, object) => ({ rows: modelRows(object, constant([])) }));

	host.serve(Keeper, (_params, object) => {
		const rows = object.table(Rows), secrets = object.get(Secrets, {}), things = object.get(Things, {});
		const kept = object.query(rows, query(Rows).where((row) => eq(row.slot, SLOT)), 1);
		const now = (ctx: Context) => object.tx((tx) => tx.get(rows, { slot: SLOT }), ctx as never);
		object.open(async (ctx) => {
			// What a restart in the middle of a change left in the vault.
			const row = await now(ctx);
			if (row !== undefined) await secrets.keepOnly({ thing: row.thing, tokens: row.token === "" ? [] : [row.token] }, ctx);
		}, () => {});
		// One after another: of two that come at once, the last one counts, whole.
		let last: Promise<unknown> = Promise.resolve();
		const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
			const next = last.then(run, run);
			last = next.catch(() => {});
			return next;
		};
		const drop = async (thing: ThingId, ctx: Context) => {
			await object.tx(async (tx) => {
				if ((await tx.get(rows, { slot: SLOT }))?.thing === thing) tx.delete(rows, { slot: SLOT });
			}, ctx as never);
			await secrets.keepOnly({ thing }, ctx);
		};
		return {
			chosen: object.derive([kept], ([[row]]) => (row === undefined ? null : { model: row.model, name: row.name, address: row.address, source: row.source })),
			choose: ({ chosen, key }, ctx) =>
				inTurn(async () => {
					const address = plainAddress(chosen.address), before = await now(ctx);
					if (key === null && before?.address !== address) throw no("key-needed", "there is no key for this address yet");
					const thing = before?.thing ?? (await makeThing(things, ImageModel, { workspace: await things.pi({}, ctx), by: { kind: "plugin", plugin: images.name }, key: KEY, name: "Image model", input: {} }, ctx)).thing;
					let token = key === null ? before!.token : "";
					if (key !== null && key !== "") {
						const value = new TextEncoder().encode(key);
						try {
							token = await secrets.put({ thing, value }, ctx);
						} finally {
							value.fill(0);
						}
					}
					await object.tx(async (tx) => {
						if (before !== undefined) tx.delete(rows, { slot: SLOT });
						tx.put(rows, { slot: SLOT, thing, token, model: chosen.model, name: chosen.name, address, source: chosen.source });
					}, ctx);
					if (before !== undefined && before.token !== "" && before.token !== token) await secrets.remove({ thing, token: before.token }, ctx);
					return null;
				}),
			none: (ctx) =>
				inTurn(async () => {
					const row = await now(ctx);
					if (row === undefined) return null;
					await things.remove({ thing: row.thing }, ctx);
					await drop(row.thing, ctx);
					return null;
				}),
			gone: async ({ thing }, ctx) => {
				await drop(thing, ctx);
				return null;
			},
			auth: async ({ thing }, ctx) => {
				const row = await now(ctx);
				if (row === undefined || row.thing !== thing) throw no("none", "no image model is chosen");
				return { address: row.address, key: row.token === "" ? "" : await withSecret(secrets, { thing, token: row.token }, (value) => Buffer.from(value).toString(), ctx) };
			},
		};
	});

	host.serve(Choice, (_params, _principal, _admitted, object) => {
		const keeper = object.get(Keeper, {});
		return { chosen: keeper.chosen, choose: ({ key, ...chosen }, ctx) => keeper.choose({ chosen, key: key ?? null }, ctx), none: (ctx) => keeper.none(ctx) };
	}, { admit: admitOwner });

	thingServer(host, ImageModel, {
		// Nobody makes a second one: this plugin alone makes it, as a model is chosen.
		policy: { restrict: {} },
		values: [PromptCacheValue],
		implement: ({ thing, self: object }) => {
			const promptCache = PromptCacheValue.at(object, thing);
			return {
				info: constant({ providerType: PROVIDER, providerName: "Image model", method: "api_key" as const, status: "signedIn" as const, catalog: { kind: "listed" as const } }),
				models: object.list("models", object.get(NoRows, {}).rows).value,
				authorize: async (_args, ctx) => {
					const { address, key } = await (await ctx.get(Keeper, {})).auth({ thing }, ctx);
					return { auth: { baseUrl: address, ...(key === "" ? {} : { apiKey: key }) } };
				},
				signInAgain: async () => {
					throw invalid("args", "images: its key is given where the model is chosen, in the iPhone app");
				},
				modelsRefreshedAt: constant<ModelsRefreshedAt>({ kind: "none" }),
				refreshModels: async () => {
					throw invalid("args", "images: there is nothing to refresh");
				},
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
			};
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(Keeper, {})).gone({ thing }, ctx);
		},
	});

	self.contribute(ModelDefinitions, [
		{
			kind: ImageModel.name,
			definition: async (_thing, model, ctx) => {
				const row = (await ctx.get(Keeper, {})).chosen.value;
				return row?.model !== model ? undefined : { type: "image", id: model, name: row.name, api: "openai-images", provider: PROVIDER, baseUrl: row.address, input: ["text", "image"], output: ["image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
			},
			typed: async (_thing, ctx) => {
				const row = (await ctx.get(Keeper, {})).chosen.value;
				return row === null ? [] : [{ type: "image", model: row.model as ModelId, name: row.name, input: ["text", "image"], output: ["image"] }];
			},
		},
	]);
});

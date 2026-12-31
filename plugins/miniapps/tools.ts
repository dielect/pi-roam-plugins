// The agents' tools for mini apps. Code is checked before it is kept, and what is wrong goes back in words.
import { readFile } from "node:fs/promises";
import { pluginFile } from "@earendil-works/chord/plugins";
import { arr, bool, contribute, forbidden, type JsonObject, lit, map, nullable, obj, opt, str, unknown, until, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { chord, type ToolOutcome, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { againWhen, answered, defineTool, getThingWith, MAKER_NOTE, makeAsAgents, managedPart, thingHarness, WORKSPACE_FROM } from "@earendil-works/pi-roam/v1/worker/harness";
import { checker, WASM } from "./check.ts";
import { MiniAppsKind, NAMESPACE, SWITCHES } from "./contract.ts";
import { misfits, Refusal } from "./data.ts";
import { CHANGE, DESCRIPTION, DESIGN, EDIT, GUIDE, INSTRUCTIONS, LOOK, MAKING, NAMED } from "./instructions.ts";
import { type Asked, AppId, type Definition, Edit, type Links, LiveApp, MOST, Net, type Now, type PictureAbout, type Reading, type Survey } from "./live.ts";
import { prepared } from "./pictures.ts";
import { miniapps } from "./plugin.ts";

const about = (_args: object, outcome: ToolOutcome | undefined): JsonObject => {
	const answer = outcome?.structuredOutput;
	return answer !== null && typeof answer === "object" && !Array.isArray(answer) && typeof answer.app === "string" ? { app: answer.app } : {};
};
const onApp = ({ app }: { readonly app: AppId }): JsonObject => ({ app });
const Code = str({ min: 1, max: MOST.source }), Title = str({ min: 1, max: 60 }), Icon = str({ min: 1, max: 60 });
const Pictures = opt(map(nullable(str({ min: 1, max: 4096 }))));
type Paths = Readonly<Record<string, string | null>>;
type All = { readonly now: Now; readonly survey: Survey; readonly net: Net; readonly reads: readonly Reading[]; readonly pictures: readonly PictureAbout[] };
/** How long an agent that looks at what it just made waits for the phone's picture of it, and how long that is likely. */
const COMES = 7000, NEW = 60_000;
/** One for this worker: to make it ready takes longer than a check. */
const checks = checker(() => readFile(pluginFile(WASM)));

export function appTools(host: any): void {
	contribute(host, miniapps.id("app-tools"), (self) => gives(self));
}
function gives(self: any): void {
	const runtime = self.registry(WorkerRuntime), made = new Map<string, number>();
	const using = <T>(app: AppId, tick: "read" | "use" | "write", work: (ref: any, ctx: any) => Promise<T>, context: any): Promise<T> => chord(async (ctx: any) => work(await getThingWith(LiveApp, app, tick, ctx), ctx), context);
	const linked = async (ref: any, ctx: any) => { await until(ref.links, (now: any) => now !== undefined, ctx); return ref.links.value as Links; };
	const put = async (ref: any, paths: Paths, ready: Awaited<ReturnType<typeof prepared>>, ctx: any) => {
		for (const picture of ready) await ref.putPicture(picture, ctx);
		for (const [id, path] of Object.entries(paths)) if (path === null) await ref.removePicture({ id }, ctx);
	};
	const toolsOf = (here: any) => [
		defineTool({
			name: "guide",
			direct: true,
			description: GUIDE,
			parameters: obj({}),
			structuredOutputSchema: obj({ guide: str() }),
			replay: "safe",
			execute: async () => { const guide = `${MAKING}\n\n${DESIGN}`; return { output: [{ type: "text" as const, text: guide }], structuredOutput: { guide } } as never; },
		}),
		// Offered to the model itself: what it writes reaches the app as it writes it, and the person sees the mini app come. A
		// script's call would come at once, at its end. The code stands before all that is long, so that there is something to see soonest.
		defineTool({
			name: "make",
			direct: true,
			description: `${DESCRIPTION}\n\nIt is made in your session, or in a place (\`workspace\`, ${WORKSPACE_FROM}). \`icon\`: an SF Symbol. Answers \`{ app, version }\`. ${MAKER_NOTE}`,
			parameters: obj({ title: Title, icon: Icon, source: Code, network: opt(Net), pictures: Pictures, workspace: opt(WorkspaceId) }),
			structuredOutputSchema: obj({ app: AppId, version: unknown() }),
			subject: about,
			execute: async ({ title, icon, source, network, pictures = {}, workspace }, api, context) => {
				const survey = await checks(source, { net: network ?? {}, pictures: new Set(Object.keys(pictures)) });
				const ready = await prepared(pictures, api.env as never, runtime.value.images, context), definition: Definition = { source, title, icon, survey, ...(network === undefined ? {} : { net: network }) };
				const app = await chord((ctx) => makeAsAgents(here, workspace, LiveApp, { name: title, input: {} }, ctx), context);
				const { version } = await using(app, "write", async (ref, ctx) => {
					await put(ref, pictures, ready, ctx);
					return ref.writeVersion(definition, ctx);
				}, context) as { version: number };
				made.set(app, Date.now());
				// A script's calls keep their subject; the model's own say it here.
				return { ...answered({ app, version }), details: { subject: { app } } };
			},
		}),
		defineTool({
			name: "edit",
			subject: onApp,
			description: EDIT,
			parameters: obj({ app: AppId, edits: opt(arr(obj({ old: str({ min: 1 }), new: str() }), { min: 1, max: 100 })), source: opt(Code), title: opt(Title), icon: opt(Icon), network: opt(Net), pictures: Pictures }),
			structuredOutputSchema: obj({ version: unknown() }),
			execute: async ({ app, edits = [], source: whole, title, icon, network, pictures = {} }, api, context) => {
				const all = await using(app, "read", (ref, ctx) => ref.readAll(ctx), context) as All;
				if (all.now.version === 0) throw new Refusal("this mini app is of an older kind that is no more: make it anew");
				const source = edits.reduce((text, { old, new: to }, at) => {
					const times = text.split(old).length - 1;
					if (times !== 1) throw new Refusal(`edits[${at}]: \`old\` occurs ${times} times, and has to exactly once`);
					return text.replace(old, () => to);
				}, whole ?? all.now.source);
				const names = new Set<string>(all.pictures.map(({ id }) => id));
				for (const [id, path] of Object.entries(pictures)) if (path === null) names.delete(id); else names.add(id);
				const net = network ?? all.net, survey = await checks(source, { net, pictures: names }), ready = await prepared(pictures, api.env as never, runtime.value.images, context);
				const done = await using(app, "write", async (ref, ctx) => {
					await put(ref, pictures, ready, ctx);
					return ref.writeVersion({ source, title: title ?? all.now.title, icon: icon ?? all.now.icon, survey, net }, ctx);
				}, context) as { version: number };
				made.set(app, Date.now());
				return answered(done);
			},
		}),
		defineTool({
			name: "change",
			subject: onApp,
			description: CHANGE,
			parameters: obj({ app: AppId, changes: arr(Edit, { min: 1, max: MOST.perCall }) }),
			structuredOutputSchema: obj({ ids: arr(unknown()) }),
			execute: async ({ app, changes }, _api, context) => {
				const { ids } = await using(app, "use", (ref, ctx) => ref.apply({ edits: changes, sure: true }, ctx), context) as { ids: never[] };
				return answered({ ids });
			},
		}),
		defineTool({
			name: "look",
			subject: onApp,
			description: LOOK,
			parameters: obj({ app: AppId, source: opt(bool()) }),
			structuredOutputSchema: obj({ image: opt(obj({ type: lit("image"), data: str(), mimeType: str() })), title: str(), version: unknown(), data: unknown(), shape: unknown(), pictures: arr(str()), faults: arr(str()), screen: str(), network: opt(unknown()), source: opt(str()) }),
			replay: "safe",
			execute: async ({ app, source }, _api, context) => {
				const ends = Date.now() - (made.get(app) ?? 0) < NEW ? Date.now() + COMES : 0;
				for (;;) {
					const [all, faults, screen, links] = await using(app, "read", async (ref, ctx) => [await ref.readAll(ctx), await ref.faults(ctx), await ref.screen(ctx), await linked(ref, ctx)] as [All, { text: string }[], any, Links], context);
					if (screen === null && faults.length === 0 && Date.now() < ends) {
						await new Promise((resolve) => setTimeout(resolve, 700));
						context.abortSignal?.throwIfAborted();
						continue;
					}
					const seen = screen === null ? "none: nobody has it in sight on their phone right now" : `as the person's phone shows it now, by ${screen.dark ? "night" : "day"}${screen.part ? "; the rest of it is outside the picture" : ""}`;
					const waits = links.asks.filter(({ allowed }: Asked) => !allowed).map(({ origin }: Asked) => new URL(origin).host);
					const reads = Object.fromEntries(all.reads.map(({ name, at, fault, value }) => [name, { read: at === 0 ? null : new Date(at).toISOString(), ...(fault === "" ? {} : { fault }), ...(value === undefined ? {} : { value: brief(value) }), ...((wrong) => (wrong.length === 0 ? {} : { misread: wrong }))(value === undefined ? [] : misfits(value, all.survey, name)) }]));
					const json = {
						title: all.now.title, version: all.now.version, data: all.now.values, shape: Object.fromEntries(all.survey.shared.map(({ name, about }) => [name, about])), pictures: all.pictures.map(({ id }) => id), faults: faults.map(({ text }) => text), screen: seen,
						...(links.asks.length === 0 ? {} : { network: { sources: reads, ...(waits.length === 0 ? {} : { waitsForThePerson: waits }) } }), ...(source === true ? { source: all.now.source } : {}),
					};
					const image = screen === null ? undefined : { type: "image" as const, data: screen.data as string, mimeType: screen.type as string };
					return { output: [...(image === undefined ? [] : [image]), { type: "text" as const, text: JSON.stringify(json) }], structuredOutput: { ...(image === undefined ? {} : { image }), ...json } } as never;
				}
			},
		}),
	];

	// The harness gives tools through a kind's switches one switch each, and knows nothing of where a mini app is made. Here one is
	// for all of them, and off, there is nothing of mini apps an agent would hear of.
	let inEffect: unknown;
	thingHarness(self, MiniAppsKind, (things, { here }) => {
		const held = things.at(-1), off = held?.ref.granted.has("use") === true ? (held.ref as any).disabled.value as readonly string[] : undefined;
		inEffect = held?.thing;
		if (held === undefined || off === undefined) return {};
		const namespace = { name: NAMESPACE, description: NAMED, instructions: INSTRUCTIONS }, ref = held.ref as any;
		const guarded = (tool: any) => ({
			...tool,
			name: `${NAMESPACE}__${tool.name}`,
			...(tool.direct === true ? {} : { namespace }),
			execute: async (args: any, api: any, context: any) => {
				if (ref.state.value.kind === "loading") await until(ref.state, (now: any) => now.kind !== "loading", context).catch(() => context.abortSignal?.throwIfAborted());
				if (inEffect !== held.thing || ref.state.value.kind !== "live" || !ref.granted.has("use") || ref.disabled.value.includes(SWITCHES[0])) throw forbidden("mini apps are switched off here");
				return tool.execute(args, api, context);
			},
		});
		return {
			tools: off.includes(SWITCHES[0]) ? [] : toolsOf(here).map(guarded),
			ownNamespace: NAMESPACE,
			...managedPart(off as never),
			again: againWhen([ref.disabled], (now: any) => now.join(",")),
		};
	});
}
/** What was read may be long, and what of it is needed is the shape. */
const brief = (value: unknown): unknown => { const text = JSON.stringify(value); return text.length <= 2000 ? value : `${text.slice(0, 2000)}…`; };

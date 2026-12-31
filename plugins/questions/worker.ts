// The two tools. Each raises its request, sleeps, and answers once a person has: with what they picked or wrote, so that
// the agent needs no second look. A script that calls one sleeps along with it.
import { agentTool, arr, contribute, defineFacet, described, int, type JsonValue, lit, obj, oneOf, opt, type RequestId, SessionRequestWrites, str, union } from "@earendil-works/pi-roam/v1";
import { chord, RequestSettled, raiseAsAgents, type ToolExecutionApi, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { AskSeveral, AskWords, checkAsk, FormsKind, picked, SWITCHES } from "./contract.ts";
import { questions } from "./plugin.ts";

const tool = (name: (typeof SWITCHES)[number]) => agentTool(FormsKind.name, name);

const DESCRIPTION = "Asks the person to pick several of a list, or to write an answer with suggestions to begin from. For one answer out of a few use Pi's own `ask`.";
const INSTRUCTIONS = [
	"`several`: only where more than one can be right at the same time. Labels are short, a few words each, and each stands for itself; don't add an \"all\" or \"none\". Never ask for several in `ask`, and never for one here.",
	"`write`: where they write freely. Give `suggestions` only if you can offer one or two they may well take as they are; they fill the field, and the person changes them. Leave them out otherwise.",
	"The whole question goes into `question`, as it is read: don't write it in your answer as well. Both wait until the person answers, so do first what doesn't depend on it, and ask one thing at a time.",
	'`status` other than "answered" is no answer: "declined" means they don\'t want to say. Go on without it, or stop; don\'t ask the same again.',
].join("\n\n");

const Why = opt(described(str({ max: 4000 }), "Context beyond the question, which the person can open."));
/** How it ended without an answer. */
const Unanswered = obj({ status: oneOf("declined", "expired", "closed") });
type Ended = "declined" | "expired" | "closed";

export default defineFacet((host, self) => {
	contribute(host, questions.id("agent-part"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		/** Which request this call raised, until it is settled. The call begins anew each time it wakes. */
		const wait = async (api: ToolExecutionApi, context: any, raise: () => Promise<{ request: RequestId; status: string }>) => {
			const before = (api.checkpoint as { request?: RequestId } | undefined)?.request;
			if (before !== undefined) {
				const settled = await api.readSignal(RequestSettled, before, context);
				if (settled?.kind === "value") return { status: settled.value.status, result: settled.value.result };
				return { park: before };
			}
			const { request, status } = await raise();
			// Closed at once, such as in an archived session: nothing would ever wake it.
			if (status !== "open" && status !== "resolved") return { status: status as Ended, result: undefined };
			return { park: request };
		};
		const sleeps = (request: RequestId) => ({ kind: "sleep" as const, checkpoint: { request } as JsonValue, signals: [RequestSettled.key(request)] });
		/** The person stopped the agent: nobody waits for the answer any more. */
		const cancel = async (_args: unknown, api: ToolExecutionApi, context: any) => {
			const request = (api.checkpoint as { request?: RequestId } | undefined)?.request;
			if (request !== undefined) await chord(async (ctx) => (await ctx.get(SessionRequestWrites, { session: runtime.value.session })).withdraw({ request }, ctx), context);
		};
		switchedTools(part, FormsKind, [
			defineTool({
				name: tool("several"),
				description: "Asks the person to pick several of a list, and waits for it. Answers `{ status, selected }`, `selected` in the order of the list.",
				parameters: obj({
					question: described(str({ min: 1, max: 4000 }), "What the person reads, whole."),
					options: described(arr(str({ min: 1, max: 400 }), { min: 2, max: 20 }), "What there is to pick from."),
					least: opt(described(int({ min: 1 }), "1 if left out.")),
					most: opt(described(int({ min: 1 }), "All of them if left out.")),
					why: Why,
				}),
				structuredOutputSchema: union([obj({ status: lit("answered"), selected: arr(str()) }), Unanswered]),
				execute: async ({ question, options, least, most, why }, api, context) => {
					const input = { question, options: options.map((label, at) => ({ id: String(at + 1), label })), minSelections: least ?? 1, maxSelections: most ?? options.length };
					checkAsk(input);
					const now = await wait(api as never, context, () => raiseAsAgents(AskSeveral, { input, why: why ?? "" }, context));
					if ("park" in now) return sleeps(now.park!) as never;
					if (now.status !== "resolved") return answered({ status: now.status as Ended });
					return answered({ status: "answered" as const, selected: picked(input, (now.result as { selectedIds: string[] }).selectedIds).map(({ label }) => label) });
				},
				cancel: cancel as never,
			}),
			defineTool({
				name: tool("write"),
				description: "Asks the person to write an answer, with up to two suggestions to begin from, and waits for it. Answers `{ status, text }`.",
				parameters: obj({
					question: described(str({ min: 1, max: 4000 }), "What the person reads, whole."),
					suggestions: opt(described(arr(str({ min: 1, max: 60 }), { max: 2 }), "Short ones they may take as they are.")),
					why: Why,
				}),
				structuredOutputSchema: union([obj({ status: lit("answered"), text: str() }), Unanswered]),
				execute: async ({ question, suggestions, why }, api, context) => {
					const input = { question, ...(suggestions === undefined ? {} : { suggestions }) };
					const now = await wait(api as never, context, () => raiseAsAgents(AskWords, { input, why: why ?? "" }, context));
					if ("park" in now) return sleeps(now.park!) as never;
					if (now.status !== "resolved") return answered({ status: now.status as Ended });
					return answered({ status: "answered" as const, text: (now.result as { text: string }).text });
				},
				cancel: cancel as never,
			}),
		]);
	});
	switchesTools(self, FormsKind, { description: DESCRIPTION, instructions: INSTRUCTIONS, names: SWITCHES, seed: "More questions" });
});

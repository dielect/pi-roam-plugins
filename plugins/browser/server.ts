import { allow, constant, contribute, defineFacet, deny, epochOf, forbidden, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { admitOwner, PersonsRemoved, thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { About, Account, Browser, Key, type Move, SWITCHES, Tabs, VERSION, WebKind, type Work } from "./contract.ts";
import { Keeper, serveKeeper } from "./keeper.ts";
import { browser } from "./plugin.ts";

const Switches = browser.thingValue(WebKind, "switches", { ...switchesValue(SWITCHES), version: 1 });
const only = (kind: "person" | "worker", words: string) => (_params: unknown, principal: PiRoamPrincipal) => constant(principal.kind === kind ? allow({}) : deny(words));

export default defineFacet((host) => {
	serveToolSwitches(host, WebKind, SWITCHES, Switches);
	host.serve(About, (_params, principal) => {
		if (principal.kind !== "person") throw forbidden("browser: for people only");
		return { version: async () => VERSION };
	});
	serveKeeper(host);
	thingServer(host, Account, { implement: () => ({}) });
	host.serve(Key, (_params, _principal, _admitted, self) => {
		const keeper = self.get(Keeper, {});
		return { status: keeper.status, check: (ctx) => keeper.check(ctx), keep: (asked, ctx) => keeper.keepKey(asked, ctx), remove: (asked, ctx) => keeper.removeKey(asked, ctx), spent: (ctx) => keeper.spent(ctx) };
	}, { admit: admitOwner });

	host.serve(Browser, (_params, principal, _admitted, self) => {
		// Whose it is comes from who calls, and from nothing they say.
		const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>, me = { person }, keeper = self.get(Keeper, {});
		const [one, tabs, asks, rules, pasts] = [self.liveQuery(keeper.browsers.of, me, { first: 1 }), self.liveQuery(keeper.tabs.of, me, { first: 50 }), self.liveQuery(keeper.asks.of, me, { first: 50 }), self.liveQuery(keeper.rules.of, me, { first: 500 }), self.liveQuery(keeper.pasts.of, me, { first: 50 })];
		const does = (what: "back" | "forward" | "reload" | "front") => async ({ tab }: { tab: number }, ctx: any) => {
			await keeper.does({ ...me, tab, what }, ctx);
			return null;
		};
		return {
			now: self.derive([keeper.status, one, tabs, asks], ([{ from }, { rows: [row] }, all, open]) => ({
				ready: from !== "none",
				phase: row?.phase ?? "none" as const,
				kept: row?.kept ?? false,
				unsaved: row?.unsaved ?? false,
				front: row?.front ?? 0,
				bare: row?.bare ?? false,
				width: row?.wide ?? 0,
				height: row?.high ?? 0,
				proxy: row?.through ?? "",
				tabs: all.rows.map(({ moves, work, ...tab }) => ({ ...tab, moves: moves === "" ? [] : (JSON.parse(moves) as Move[]), ...(work === "" ? {} : { work: JSON.parse(work) as Work }) })),
				asks: open.rows.map(({ words, until, ...ask }) => ({ ...ask, words: JSON.parse(words) as string[], until: epochOf(until) })),
			})),
			sites: self.derive([rules], ([{ rows }]) => rows),
			past: self.derive([pasts], ([{ rows }]) => rows.map(({ at, ...one }) => ({ ...one, at: epochOf(at) }))),
			size: (size, ctx) => keeper.size({ ...me, ...size }, ctx),
			resize: (size, ctx) => keeper.resize({ ...me, ...size }, ctx),
			proxy: (to, ctx) => keeper.route({ ...me, to }, ctx),
			noProxy: (ctx) => keeper.route({ ...me, to: null }, ctx),
			open: ({ url }, ctx) => keeper.mine({ ...me, url }, ctx),
			go: ({ tab, url }, ctx) => keeper.does({ ...me, tab, url, what: "go" }, ctx),
			back: does("back"),
			forward: does("forward"),
			reload: does("reload"),
			show: does("front"),
			refresh: (ctx) => keeper.refresh(me, ctx),
			view: (asked, ctx) => keeper.view({ ...me, ...asked }, ctx),
			take: ({ tab }, ctx) => keeper.take({ ...me, tab }, ctx),
			giveBack: ({ tab, note, keep }, ctx) => keeper.giveBack({ ...me, tab, note: note ?? "", keep: keep ?? false }, ctx),
			share: ({ tab, session }, ctx) => keeper.share({ ...me, tab, session }, ctx),
			unshare: ({ tab }, ctx) => keeper.unshare({ ...me, tab }, ctx),
			close: ({ tab }, ctx) => keeper.shut({ ...me, tab }, ctx),
			answer: (answer, ctx) => keeper.answer({ ...me, ...answer }, ctx),
			quit: ({ keep }, ctx) => keeper.quit({ ...me, keep: keep ?? false }, ctx),
			forgetLogins: (ctx) => keeper.forgetLogins(me, ctx),
			rule: (rule, ctx) => keeper.rule({ ...me, ...rule }, ctx),
		};
	}, { admit: only("person", "browser: for people only") });

	host.serve(Tabs, (_params, principal, _admitted, self) => {
		const { session } = principal as Extract<PiRoamPrincipal, { kind: "worker" }>, keeper = self.get(Keeper, {}), mine = { session };
		return {
			tabs: (ctx) => keeper.listed(mine, ctx),
			open: (asked, ctx) => keeper.open({ ...asked, ...mine }, ctx),
			read: (asked, ctx) => keeper.read({ ...asked, ...mine }, ctx),
			act: (asked, ctx) => keeper.act({ ...asked, ...mine }, ctx),
			look: (asked, ctx) => keeper.look({ ...asked, ...mine }, ctx),
			handoff: (asked, ctx) => keeper.handoff({ ...asked, ...mine }, ctx),
			close: (asked, ctx) => keeper.drop({ ...asked, ...mine }, ctx),
		};
	}, { admit: only("worker", "browser: for a session's agents only") });

	contribute(host, browser.id("forget"), (part) => {
		const keeper = part.get(Keeper, {});
		part.contribute(SessionRemoved, async (session, ctx) => void (await keeper.sessionGone({ session }, ctx)));
		part.contribute(PersonsRemoved, async (persons, ctx) => void (await keeper.personsGone({ persons: [...persons] }, ctx)));
	});
});

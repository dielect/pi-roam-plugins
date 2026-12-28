import type { Connection as Base, TransportEvents } from "@earendil-works/pi-roam/v1/server";
import { type Daemon, inSandbox, type Target } from "./e2b.ts";

/** In ms: whoever watched when a connection ended asks again after one second. */
const AGAIN = 3000;

/**
 * A connection to a sandbox that lets it sleep. Whoever watches a folder watches it again as soon as a connection ended,
 * and would wake the sandbox a second after it was let go, for as long as anybody has the folder open. Such a watch waits
 * until the sandbox was woken for something else: nothing changes in there meanwhile. A new one does wake it.
 *
 * `stir` says that another connection woke it, as a session's own does: then what is watched here goes on too.
 */
export function restingConnection(Connection: typeof Base, wake: () => Promise<Target>, daemon: () => Promise<Daemon>): { readonly connection: Base; readonly stir: () => void } {
	let awake = Promise.withResolvers<void>(), up = false, ended = 0;
	/** What is watched now, by what was asked for; and what was as the connection ended and was not asked for again yet. */
	const open: string[] = [];
	let cut: string[] = [];
	const without = (all: string[], one: string) => void all.splice(all.indexOf(one), 1);
	class Resting extends Connection {
		override async request(...asked: Parameters<Base["request"]>): ReturnType<Base["request"]> {
			const [op, what, options] = asked;
			if (op !== "watch") return super.request(...asked);
			const one = JSON.stringify(what);
			if (!up && Date.now() - ended < AGAIN && cut.includes(one)) {
				without(cut, one);
				const { signal } = options ?? {}, { promise, reject } = Promise.withResolvers<never>(), stop = () => reject(new Error("companion: the watch was stopped"));
				if (signal?.aborted === true) stop();
				signal?.addEventListener("abort", stop, { once: true });
				await Promise.race([awake.promise, promise]).finally(() => signal?.removeEventListener("abort", stop));
			}
			open.push(one);
			try {
				return await super.request(...asked);
			} finally {
				without(open, one);
			}
		}
	}
	const connection = new Resting({
		transport: async (token, events, signal) => {
			const heard: TransportEvents = {
				...events,
				end: (why) => {
					if (up) [up, awake, ended, cut] = [false, Promise.withResolvers<void>(), Date.now(), [...open]];
					events.end(why);
				},
			};
			const transport = await inSandbox(await wake(), await daemon(), token, heard, signal, wake);
			up = true;
			awake.resolve();
			return transport;
		},
	});
	return { connection, stir: () => awake.resolve() };
}

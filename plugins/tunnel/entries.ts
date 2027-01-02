// The server's end of the tunnel: ports on this computer that lead, over a person's phone, to devices in its network.
// What goes over the sockets is in `docs/phone-tunnel.md` of the app; the phone's end is its `Tunnel.swift`.
import { randomUUID } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import type { Found, Ran, Target, Why } from "./contract.ts";
import { negotiate, type Names } from "./socks.ts";

/** As much of a `ws` socket as is used here: its types don't come with Pi Roam. */
export type WebSocket = {
	readonly bufferedAmount: number;
	on(what: "message", then: (data: Buffer, binary: boolean) => void): unknown;
	on(what: "close", then: (code: number) => void): unknown;
	send(data: string | Buffer, options?: { binary: boolean }): void;
	send(data: Buffer, sent: () => void): void;
	pause(): void;
	resume(): void;
	close(code?: number, reason?: string): void;
	terminate(): void;
};
type Line = WebSocket;
type Asked = { signIn: unknown; take: (line: Line) => void; refuse: (why: Why) => void };
/** What the phone shows of whoever wants the line. */
export type Asker = { readonly session: string; readonly title: string };

const HIGH = 1 << 20, LOW = 1 << 18;
const seconds = (name: string, usual: number) => Number(process.env[name] ?? usual) * 1000;
/** The phone asks every 5 s; one that lost its network never says goodbye. */
const SILENCE = 15_000, ANSWERS = 15_000, SPARE = 10_000;
const TCP_IDLE = seconds("TUNNEL_TCP_IDLE", 600), UDP_IDLE = seconds("TUNNEL_UDP_IDLE", 60);
/** The person has a minute to say yes, and then it takes some seconds, on top of those a command has; an echo is there or not. */
const ASKS = 100_000, ECHO = 12_000;
const LONGEST = 24 * 60 * 60 * 1000;
const SAID: readonly Why[] = ["rule", "refused", "timeout", "unreachable", "denied", "silent", "busy", "broken"];

export class Refusal extends Error {
	readonly why: Why;
	constructor(why: Why) {
		super(why);
		this.why = why;
	}
}
const list = (all: unknown, most: number): any[] => (Array.isArray(all) ? all.slice(0, most) : []);
const whole = (one: unknown) => (Number.isSafeInteger(Math.trunc(Number(one))) ? Math.trunc(Number(one)) : 0);
const numbers = (all: unknown, most: number) => list(all, most).map(Number).filter(Number.isFinite);
const texts = (all: unknown) => list(all, 20).map((one) => String(one).replace(/[\p{Cc}\p{Cf}]+/gu, " ").slice(0, 80));
const OUT = 64_000, ERR = 16_000;
/** Of several lines. Cut here, it may end within a pair of surrogates. */
const prose = (one: unknown, most: number) => String(one ?? "").slice(0, most).toWellFormed().replace(/(?![\n\t])[\p{Cc}\p{Cf}]/gu, "");
/** Whatever a phone sends, an agent gets this much and nothing else. */
const CLEAN = {
	echo: (said: any) => ({ sent: whole(said.sent), times: numbers(said.times, 10) }),
	scan: (said: any) => ({
		range: String(said.range ?? "").slice(0, 60),
		found: list(said.found, 1024).map((one): Found => ({ host: String(one?.host).slice(0, 15), ports: numbers(one?.ports, 100).map(Math.trunc), names: texts(one?.names), services: texts(one?.services), router: one?.router === true })),
	}),
	run: (said: any): Ran => ({
		code: whole(said.code),
		out: prose(said.out, OUT),
		err: prose(said.err, ERR),
		late: said.late === true,
		// The phone may count characters otherwise than here.
		cut: said.cut === true || String(said.out ?? "").length > OUT || String(said.err ?? "").length > ERR,
		blocked: texts(said.blocked),
		ms: whole(said.ms),
	}),
};
type Question = keyof typeof CLEAN;
type What = { readonly seconds?: number; readonly [more: string]: unknown };
/** What a phone says of a question that needs no line. */
type Told<Q extends Question> = ReturnType<(typeof CLEAN)[Q]>;
const whyOf = (error: unknown): Why => (error instanceof Refusal ? error.why : "dropped");

/** One person's phone, and the lines asked of it. */
export class Phone {
	readonly signIn: unknown;
	until = 0;
	network = "";
	/** What else than lines it can be asked for: an older app says nothing of it. */
	can: readonly unknown[] = [];
	readonly #socket: WebSocket;
	readonly #asked = new Map<string, Asked>();
	readonly #questions = new Map<string, { tell: (said: unknown) => void; refuse: (why: Why) => void }>();
	readonly #lines = new Set<Line>();
	#left = false;

	constructor(socket: WebSocket, signIn: unknown) {
		[this.#socket, this.signIn] = [socket, signIn];
	}

	get here(): boolean {
		return !this.#left && Date.now() < this.until;
	}

	/** The line to a device that this phone was asked for. */
	data(line: Line, id: string, signIn: unknown): boolean {
		const asked = this.#asked.get(id);
		if (asked === undefined || asked.signIn !== signIn) return false;
		// Nothing is lost before somebody reads it.
		line.pause();
		this.#lines.add(line);
		line.on("close", () => this.#lines.delete(line));
		this.#answer(id)!.take(line);
		return true;
	}

	refuse(id: string, why: string): void {
		const said = SAID.find((one) => one === why) ?? "unreachable";
		this.#answer(id)?.refuse(said);
		this.#questions.get(id)?.refuse(said);
	}

	done(id: string, said: unknown): void {
		this.#questions.get(id)?.tell(said);
	}

	/** Asks what takes no line. `gone`: whoever wanted to know left, and the person is not asked any more. */
	ask<Q extends Question>(type: Q, what: What, by: Asker, gone?: AbortSignal): Promise<Told<Q>> {
		return new Promise((resolve, reject) => {
			if (!this.can.includes(type)) return reject(new Refusal("old"));
			const id = randomUUID();
			const over = () => {
				clearTimeout(clock);
				gone?.removeEventListener("abort", left);
				this.#questions.delete(id);
			};
			const left = () => {
				this.say({ type: "drop", id });
				over();
				reject(new Refusal("dropped"));
			};
			const clock = setTimeout(() => {
				this.say({ type: "drop", id });
				over();
				reject(new Refusal("timeout"));
			}, type === "echo" ? ECHO : ASKS + (what.seconds ?? 0) * 1000);
			if (gone?.aborted === true) return left();
			gone?.addEventListener("abort", left);
			this.#questions.set(id, { tell: (said) => (over(), resolve(CLEAN[type](said) as Told<Q>)), refuse: (why) => (over(), reject(new Refusal(why))) });
			this.say({ type, id, ...what, ...by });
		});
	}

	say(what: object): void {
		this.#socket.send(JSON.stringify(what));
	}

	/** Nothing more is asked of it, and all that went over it is over: out of reach, it would never say so itself. */
	leave(code?: number): void {
		this.#left = true;
		if (code !== undefined) this.#socket.close(code);
		for (const { refuse } of [...this.#asked.values()]) refuse("dropped");
		this.#asked.clear();
		for (const { refuse } of [...this.#questions.values()]) refuse("dropped");
		for (const line of this.#lines) line.terminate();
	}

	/** Asks for a line to `to`. `gone`: whoever wanted it left. */
	dial(to: Target, by: Asker, gone?: AbortSignal): Promise<Line> {
		return new Promise((resolve, reject) => {
			const id = randomUUID(), clock = setTimeout(() => this.#answer(id)?.refuse("timeout"), ANSWERS);
			const left = () => {
				this.say({ type: "drop", id });
				this.#answer(id)?.refuse("dropped");
			};
			const done = () => {
				clearTimeout(clock);
				gone?.removeEventListener("abort", left);
			};
			this.#asked.set(id, { signIn: this.signIn, take: (line) => (done(), resolve(line)), refuse: (why) => (done(), reject(new Refusal(why))) });
			gone?.addEventListener("abort", left);
			this.say({ type: "open", id, host: to.host, port: to.port, protocol: to.protocol, ...by });
		});
	}

	#answer(id: string): Asked | undefined {
		const asked = this.#asked.get(id);
		this.#asked.delete(id);
		return asked;
	}
}

/**
 * The phones there are, one to a person. `closed`: a person's tunnel is over. One that is only out of reach may be back in
 * a moment, and what leads to it is kept until its time is up: a browser has its proxy for life.
 */
export class Phones {
	readonly #of = new Map<string, Phone>();
	readonly #tunnels = new Map<string, { readonly network: string; readonly clock: ReturnType<typeof setTimeout> }>();
	readonly #closed: (person: string) => void;
	constructor(closed: (person: string) => void) {
		this.#closed = closed;
	}

	of(person: string): Phone | undefined {
		const phone = this.#of.get(person);
		return phone?.here === true ? phone : undefined;
	}
	people(): string[] {
		return [...this.#of.keys()].filter((person) => this.of(person) !== undefined);
	}

	/** A phone's own line. A newer one of the same person takes the place of the last. */
	control(socket: WebSocket, person: string, signIn: unknown): void {
		const mine = new Phone(socket, signIn);
		let heard = Date.now();
		const beat = setInterval(() => Date.now() - heard > SILENCE && socket.terminate(), 1000);
		socket.on("message", (data) => {
			heard = Date.now();
			const said = JSON.parse(String(data));
			if (said.type === "ping") mine.say({ type: "pong" });
			if (said.type === "refuse") mine.refuse(String(said.id), String(said.why));
			if (said.type === "done") mine.done(String(said.id), said);
			if (said.type !== "ready") return;
			mine.can = Array.isArray(said.can) ? said.can : [];
			// How long, not until when: the two clocks need not agree.
			const left = Math.min(Math.max(Number(said.left) || 0, 0), LONGEST);
			[mine.until, mine.network] = [Date.now() + left, String(said.network).slice(0, 100)];
			const before = this.#of.get(person), last = this.#tunnels.get(person);
			if (before !== undefined && before !== mine) before.leave(4000);
			// The same addresses are other devices in another network.
			if (last !== undefined && last.network !== mine.network) this.#end(person);
			clearTimeout(last?.clock);
			this.#of.set(person, mine);
			this.#tunnels.set(person, { network: mine.network, clock: setTimeout(() => this.#end(person), left) });
			mine.say({ type: "pong" });
		});
		socket.on("close", (code) => {
			clearInterval(beat);
			mine.leave();
			if (this.#of.get(person) !== mine) return;
			this.#of.delete(person);
			if (code === 1000) this.#end(person);
		});
	}

	data(line: Line, id: string, person: string, signIn: unknown): void {
		if (this.of(person)?.data(line, id, signIn) !== true) line.close(1008, "not asked for");
	}

	close(): void {
		for (const phone of this.#of.values()) phone.leave(1001);
		this.#of.clear();
		for (const person of [...this.#tunnels.keys()]) this.#end(person);
	}
	#end(person: string): void {
		clearTimeout(this.#tunnels.get(person)?.clock);
		this.#tunnels.delete(person);
		this.#closed(person);
	}
}

/** One session's ways to the devices of one person. Each new line is asked of the phone that is there then. */
export class Entries {
	readonly person: string;
	readonly failed: { host: string; port: number; why: Why }[] = [];
	readonly #by: Asker;
	readonly #phone: () => Phone | undefined;
	readonly #open = new Map<string, { port: number; close: () => void }>();
	/** Two calls at once make one entry. */
	readonly #making = new Map<string, Promise<number>>();
	readonly #names: Names = new Map();
	#over = false;

	constructor(person: string, by: Asker, phone: () => Phone | undefined) {
		[this.person, this.#by, this.#phone] = [person, by, phone];
	}

	ask<Q extends Question>(type: Q, what: What, gone?: AbortSignal): Promise<Told<Q>> {
		const phone = this.#phone();
		return phone === undefined ? Promise.reject(new Refusal("off")) : phone.ask(type, what, this.#by, gone);
	}

	/** One entry to each device and port, for as long as it is used. */
	connect(to: Target): Promise<number> {
		return this.#one(`${to.protocol} ${to.host} ${to.port}`, (key) => (to.protocol === "udp" ? this.#udp(to, key) : this.#tcp(to, key)));
	}

	/** One proxy for all of the phone's network, there until the tunnel ends. */
	proxy(names: readonly { readonly name: string; readonly host: string }[]): Promise<number> {
		for (const { name, host } of names) this.#names.set(name.toLowerCase().replace(/\.$/, ""), host);
		return this.#one("proxy", (key) => this.#proxy(key));
	}

	close(): void {
		this.#over = true;
		for (const { close } of [...this.#open.values()]) close();
	}

	async #one(key: string, make: (key: string) => Promise<{ port: number; close: () => void }>): Promise<number> {
		const there = this.#open.get(key);
		if (there !== undefined) return there.port;
		const making = this.#making.get(key) ?? make(key).then((entry) => {
			// The tunnel may have ended while the phone was asked.
			if (this.#over) {
				entry.close();
				throw new Refusal("dropped");
			}
			this.#open.set(key, entry);
			return entry.port;
		}).finally(() => this.#making.delete(key));
		this.#making.set(key, making);
		return making;
	}

	async #dial(to: Target, gone?: AbortSignal): Promise<Line> {
		try {
			const phone = this.#phone();
			if (phone === undefined) throw new Refusal("off");
			return await phone.dial(to, this.#by, gone);
		} catch (error) {
			if (gone?.aborted !== true) {
				this.failed.push({ host: to.host, port: to.port, why: whyOf(error) });
				if (this.failed.length > 10) this.failed.shift();
			}
			throw error;
		}
	}

	/** A port of this computer alone. `serve` has each program that comes; `idle`: closed once none was there for so long. */
	async #listen(key: string, idle: number, serve: (program: Socket, gone: AbortSignal) => Promise<void>, closed = () => {}) {
		const programs = new Set<Socket>();
		let clock: ReturnType<typeof setTimeout> | undefined;
		const quiet = () => {
			clearTimeout(clock);
			if (idle < Infinity) clock = setTimeout(close, idle);
		};
		const listener = createServer({ allowHalfOpen: true, pauseOnConnect: true, noDelay: true }, (program) => {
			clearTimeout(clock);
			programs.add(program);
			const gone = new AbortController();
			program.on("error", () => {});
			program.on("close", () => {
				gone.abort();
				programs.delete(program);
				if (programs.size === 0 && listener.listening) quiet();
			});
			serve(program, gone.signal).catch(() => program.destroy());
		});
		const close = () => {
			clearTimeout(clock);
			closed();
			listener.close();
			for (const program of programs) program.destroy();
			this.#open.delete(key);
		};
		listener.listen(0, "127.0.0.1");
		await once(listener, "listening");
		quiet();
		return { port: (listener.address() as { port: number }).port, close };
	}

	async #tcp(to: Target, key: string) {
		// Tried before anything is promised, so the agent hears why not. The first program gets this very line: a device
		// may hold it against somebody who connects and says nothing.
		let spare: Line | undefined = await this.#dial(to);
		const drop = () => (spare?.terminate(), (spare = undefined)), clock = setTimeout(drop, SPARE);
		return this.#listen(key, TCP_IDLE, async (program, gone) => {
			const first = spare;
			spare = undefined;
			join(program, first ?? (await this.#dial(to, gone)));
		}, () => (clearTimeout(clock), drop()));
	}

	#proxy(key: string) {
		return this.#listen(key, Infinity, async (program, gone) => {
			const asked = await negotiate(program, this.#names);
			if (asked === undefined) return;
			if (asked.kind === "direct") return asked.join();
			let line: Line;
			try {
				line = await this.#dial({ host: asked.host, port: asked.port, protocol: "tcp" }, gone);
			} catch (error) {
				return asked.refuse(whyOf(error));
			}
			asked.accept();
			join(program, line);
		});
	}

	/** Each program that sends has a line of its own, so the answers find their way back. */
	async #udp(to: Target, key: string) {
		if (this.#phone() === undefined) throw new Refusal("off");
		const socket = createSocket("udp4"), lines = new Map<number, { line?: Line; early: Buffer[] }>();
		let idle: ReturnType<typeof setTimeout> | undefined, open = true;
		const close = () => {
			if (!open) return;
			open = false;
			clearTimeout(idle);
			socket.close();
			for (const { line } of lines.values()) line?.terminate();
			this.#open.delete(key);
		};
		const busy = () => (clearTimeout(idle), (idle = setTimeout(close, UDP_IDLE)));
		socket.on("error", close);
		socket.on("message", async (packet, { port }) => {
			busy();
			const there = lines.get(port);
			if (there !== undefined) {
				// Later than it can be used, a packet is as good as lost, which its program is made for.
				if (there.line === undefined) there.early.length < 64 && there.early.push(packet);
				else if (there.line.bufferedAmount < HIGH) there.line.send(packet, { binary: true });
				return;
			}
			const mine: { line?: Line; early: Buffer[] } = { early: [packet] };
			lines.set(port, mine);
			try {
				const line = await this.#dial(to);
				if (!open) return line.terminate();
				mine.line = line;
				line.on("message", (answer: Buffer) => open && (busy(), socket.send(answer, port, "127.0.0.1")));
				line.on("close", () => lines.delete(port));
				for (const early of mine.early) line.send(early, { binary: true });
				line.resume();
			} catch {
				lines.delete(port);
			}
		});
		socket.bind(0, "127.0.0.1");
		await once(socket, "listening");
		busy();
		return { port: socket.address().port, close };
	}
}

/** Carries both ways. Whoever reads slowly slows down the other, and nothing piles up here. */
function join(program: Socket, line: Line): void {
	if (program.destroyed) return line.terminate();
	program.on("data", (bytes: Buffer) => {
		line.send(bytes, () => line.bufferedAmount < LOW && program.resume());
		if (line.bufferedAmount > HIGH) program.pause();
	});
	program.on("end", () => line.send("end"));
	program.on("close", () => line.close());
	line.on("message", (bytes: Buffer, binary: boolean) => {
		if (!binary) return void program.end();
		if (program.write(bytes)) return;
		line.pause();
		program.once("drain", () => line.resume());
	});
	// 1000 alone is a proper end: anything else must not look like one to the program.
	line.on("close", (code: number) => (code === 1000 ? program.destroySoon() : program.destroy()));
	line.resume();
	program.resume();
}

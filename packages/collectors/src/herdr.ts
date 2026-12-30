#!/usr/bin/env bun
/**
 * herdr collector.
 *
 * herdr 0.9.1's socket seam speaks newline-delimited JSON over a Unix domain
 * socket: one object per line with a string `id`. A connection may carry only
 * one `events.subscribe`. Pushes are triggers, not truth: every push and the
 * 5 s timer mark one debounced pass that snapshots, reconciles and emits.
 *
 *   bun packages/collectors/src/herdr.ts --once
 *   bun packages/collectors/src/herdr.ts --watch
 *   bun packages/collectors/src/herdr.ts --session <name>
 */
import { createConnection, type Socket } from "node:net";
import { isRecord } from "../../cli/src/guards.ts";
import { drainEventSpool, postEvent, SPOOL_DRAIN_MS, type EmitOutcome } from "./emit.ts";
import { spoolConfig } from "./spool.ts";
import { branchFor, repoSlug } from "./git-context.ts";
import { setApprovedAgents, type HerdrPane } from "./herdr-map.ts";
import { collectorHost, httpPlane, mirrorCheckpoint, reportSessions, restoreCheckpoint, SourceLease, syncIdentities, type Plane, type Positions } from "./plane.ts";
import {
	commitReconcile,
	defaultHerdrStatePath,
	loadHerdrState,
	reconcile,
	saveHerdrState,
	type HerdrStateFile,
	type TransitionOutcome,
} from "./herdr-state.ts";

export const POLL_MS = 5000;
export const DEBOUNCE_MS = 150;
const CALL_TIMEOUT_MS = 5000;
const JOURNAL_INTERVAL_MS = 60_000;

/** Repo and branch for a pane, from its working directory. Runs Git: call it only where a transition needs it. */
export function attributePane(pane: HerdrPane): { repo?: string | undefined; branch?: string | undefined } {
	const cwd = pane.cwd ?? pane.foreground_cwd;
	if (!cwd) return {};
	return { repo: repoSlug(cwd), branch: branchFor(cwd) };
}

/** Global lifecycle types. One subscribe, no pane id. */
export const GLOBAL_SUBSCRIPTIONS = [
	{ type: "pane.created" },
	{ type: "pane.closed" },
	{ type: "pane.exited" },
	{ type: "pane.agent_detected" },
] as const;

/** The only per-pane subscription. `pane.output_matched` is intentionally absent. */
export function paneSubscription(paneId: string): [{ type: "pane.agent_status_changed"; pane_id: string }] {
	return [{ type: "pane.agent_status_changed", pane_id: paneId }];
}

/**
 * `--session`, then `HERDR_SOCKET_PATH`, then `HERDR_SESSION`, then
 * `$HOME/.config/herdr/herdr.sock`. HOME falls back to `/root`.
 */
export function resolveSocketPath(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): string {
	const home = env.HOME && env.HOME.length > 0 ? env.HOME : "/root";
	const sessionIdx = argv.indexOf("--session");
	const sessionArg = sessionIdx >= 0 ? argv[sessionIdx + 1] : undefined;
	if (sessionArg) return `${home}/.config/herdr/sessions/${sessionArg}/herdr.sock`;
	if (env.HERDR_SOCKET_PATH) return env.HERDR_SOCKET_PATH;
	if (env.HERDR_SESSION) return `${home}/.config/herdr/sessions/${env.HERDR_SESSION}/herdr.sock`;
	return `${home}/.config/herdr/herdr.sock`;
}

/** Split newline-delimited JSON off a growing buffer. */
export function makeLineReader(onLine: (line: string) => void): (chunk: Buffer | string) => void {
	let buf = "";
	return (chunk) => {
		buf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
		let idx = buf.indexOf("\n");
		while (idx >= 0) {
			const line = buf.slice(0, idx);
			buf = buf.slice(idx + 1);
			if (line.trim()) onLine(line);
			idx = buf.indexOf("\n");
		}
	};
}

/** What one request resolves to; `error` is read straight off the reply and only tested for presence. */
interface RpcReply {
	result?: unknown;
	error?: unknown;
}

export interface HerdrCollectorOptions {
	socketPath: string;
	statePath: string;
	debounceMs?: number;
	pollMs?: number;
	post?: (event: Parameters<typeof postEvent>[0], source: string) => Promise<EmitOutcome>;
	attribute?: (pane: HerdrPane) => { repo?: string | undefined; branch?: string | undefined };
	now?: () => string;
	/**
	 * The spool replay run on a tick while watching. Defaults to `drainEventSpool` when
	 * `SUBSTRATE_EVENT_SPOOL=on` and to nothing otherwise (no timer is created).
	 */
	drain?: () => Promise<unknown>;
	drainMs?: number;
	/** The data plane duties of this collector; null or absent runs as before. */
	duties?: HerdrDuties | null;
}

export interface HerdrDuties {
	readonly plane: Plane;
	readonly lease: SourceLease;
}

interface LiveSocket {
	socket: Socket;
	role: "global" | "pane";
	paneId?: string;
	subscribed: boolean;
}

/**
 * One collector loop. Safe to import: nothing connects until `runPass` or
 * `startWatch`.
 */
export class HerdrCollector {
	readonly socketPath: string;
	readonly statePath: string;
	private readonly debounceMs: number;
	private readonly pollMs: number;
	private readonly post: (event: Parameters<typeof postEvent>[0], source: string) => Promise<EmitOutcome>;
	private readonly attribute: (pane: HerdrPane) => { repo?: string | undefined; branch?: string | undefined };
	private readonly now: () => string;
	private readonly drain: (() => Promise<unknown>) | null;
	private readonly drainMs: number;
	private drainTimer: ReturnType<typeof setInterval> | undefined;
	private draining: Promise<unknown> | null = null;
	private readonly duties: HerdrDuties | null;
	private readonly registered = new Set<string>();
	private seq = 0;
	private dirty = false;
	private stopped = false;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private poll: ReturnType<typeof setInterval> | undefined;
	private pumping: Promise<void> | null = null;
	private global: LiveSocket | undefined;
	private readonly paneSockets = new Map<string, LiveSocket>();
	private lastJournal = 0;

	constructor(options: HerdrCollectorOptions) {
		this.socketPath = options.socketPath;
		this.duties = options.duties ?? null;
		this.statePath = options.statePath;
		this.debounceMs = options.debounceMs ?? DEBOUNCE_MS;
		this.pollMs = options.pollMs ?? POLL_MS;
		this.post = options.post ?? ((event, source) => postEvent(event, { timeoutMs: 3000, collector: "herdr", source }));
		this.attribute = options.attribute ?? attributePane;
		this.now = options.now ?? (() => new Date().toISOString());
		this.drain = options.drain ?? (spoolConfig().mode === "on" ? () => drainEventSpool({ budgetMs: 10_000 }) : null);
		this.drainMs = options.drainMs ?? SPOOL_DRAIN_MS;
	}

	static fromArgs(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): HerdrCollector {
		const socketPath = resolveSocketPath(argv, env);
		const plane = httpPlane(env.SUBSTRATE_HERDR_SURFACE?.trim() || "omp", env);
		return new HerdrCollector({
			duties: plane === null ? null : { plane, lease: new SourceLease(plane, collectorHost(env), "herdr", socketPath) },
			socketPath,
			statePath: defaultHerdrStatePath(env),
		});
	}

	/** A push or the poll timer. Coalesced; never runs two passes at once. */
	markDirty(): void {
		if (this.stopped) return;
		this.dirty = true;
		if (this.timer) return;
		this.timer = setTimeout(() => {
			this.timer = undefined;
			void this.pump();
		}, this.debounceMs);
	}

	/** Run the scheduled pass now. Tests use this to avoid the debounce wait. */
	async flush(): Promise<void> {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = undefined;
		}
		if (!this.dirty && this.pumping === null) return;
		this.dirty = true;
		await this.pump();
	}

	private pump(): Promise<void> {
		if (this.pumping !== null) return this.pumping;
		this.pumping = (async () => {
			while (this.dirty && !this.stopped) {
				this.dirty = false;
				try {
					await this.runPass();
				} catch (cause) {
					// The pass did not happen: stay dirty, and let the next push or poll retry.
					this.dirty = true;
					this.journal(`pass failed: ${String(cause)}`);
					return;
				}
			}
		})().finally(() => {
			this.pumping = null;
		});
		return this.pumping;
	}

	startWatch(): void {
		this.stopped = false;
		this.dirty = true;
		void this.pump();
		this.poll = setInterval(() => this.markDirty(), this.pollMs);
		this.startDrain();
	}

	/**
	 * Replay the spool on its own tick, single-flight: a pass that is still running is
	 * never overlapped, the timer is `unref`'d so it cannot keep the process alive, and
	 * `stop()` clears it on every exit path.
	 */
	private startDrain(): void {
		const drain = this.drain;
		if (drain === null || this.drainTimer) return;
		this.drainTimer = setInterval(() => {
			if (this.stopped || this.draining !== null) return;
			this.draining = drain()
				.catch(() => undefined)
				.finally(() => {
					this.draining = null;
				});
		}, this.drainMs);
		this.drainTimer.unref();
	}

	stop(): void {
		this.stopped = true;
		if (this.timer) clearTimeout(this.timer);
		if (this.poll) clearInterval(this.poll);
		clearInterval(this.drainTimer);
		this.timer = undefined;
		this.poll = undefined;
		this.drainTimer = undefined;
		this.global?.socket.destroy();
		this.global = undefined;
		for (const live of this.paneSockets.values()) live.socket.destroy();
		this.paneSockets.clear();
	}

	/**
	 * Snapshot, reconcile, emit, then open or close subscriptions.
	 * A snapshot outage counts as failed and does not advance pane state.
	 */
	async runPass(): Promise<{ emitted: number; failed: number }> {
		const panes = await this.fetchPanes();
		if (!panes) {
			this.noteOutage();
			return { emitted: 0, failed: 1 };
		}
		const duties = this.duties;
		if (duties !== null && (await duties.lease.tick()) === "refused") {
			this.journal("another instance holds the source lease; nothing emitted");
			return { emitted: 0, failed: 0 };
		}
		const loaded = loadHerdrState(this.statePath);
		const result = reconcile(loaded.state, panes, { seed: loaded.firstRun, now: this.now(), attribute: this.attribute });
		// A lost state file is rebuilt with the mirrored start times, so open panes keep their session ids.
		if (duties !== null && loaded.firstRun && result.seeded) {
			const mirrored = await restoreCheckpoint(duties.plane, duties.lease);
			for (const [identity, pane] of Object.entries(result.seeded.panes)) {
				const started = Number(mirrored?.[identity]);
				if (!Number.isFinite(started)) continue;
				pane.started_at = new Date(started).toISOString();
				pane.session_id = `herdr:${pane.terminal_id}:${pane.started_at}`;
			}
		}
		let emitted = 0;
		let failed = 0;
		let next = result.seeded;
		if (!loaded.firstRun || !next) {
			const outcomes: TransitionOutcome[] = [];
			const blocked = new Set<string>();
			for (const transition of result.transitions) {
				if (blocked.has(transition.identity)) {
					outcomes.push("skipped");
					continue;
				}
				let outcome: EmitOutcome;
				try {
					// The start names the collector that may later close the session (CF-COLLECTORS-05).
					const event =
						duties === null || transition.event.kind !== "session.start"
							? transition.event
							: { ...transition.event, payload: { ...transition.event.payload, host: duties.lease.host, reporter: duties.plane.surface } };
					outcome = await this.post(event, transition.rowId);
				} catch {
					outcome = { kind: "failed", error: "post threw" };
				}
			// An event parked in the spool is owned by the spool (same key and ts on every replay);
			// re-emitting it next pass would write a second row, so it advances like a stored one.
			const spooled = outcome.kind === "failed" && outcome.spooled === true;
			outcomes.push(spooled ? "spooled" : outcome.kind);
			if (spooled) {
				continue;
			}
			if (outcome.kind === "failed") {
				failed += 1;
				blocked.add(transition.identity);
			} else {
				emitted += 1;
			}
		}
		if (failed > 0) this.journal(`emit failed (failed=${failed} emitted=${emitted})`);
		next = commitReconcile(loaded.state, result, outcomes);
		}
		if (!saveHerdrState(this.statePath, next)) this.journal("cannot persist state");
		if (duties !== null) await this.reportDuties(duties, next);
		this.syncSockets(panes);
		return { emitted, failed };
	}

	private async reportDuties(duties: HerdrDuties, state: HerdrStateFile): Promise<void> {
		const panes = Object.entries(state.panes);
		const positions: Positions = Object.fromEntries(panes.map(([identity, pane]) => [identity, String(Date.parse(pane.started_at) || 0)]));
		await mirrorCheckpoint(duties.plane, duties.lease, positions);
		await reportSessions(duties.plane, duties.lease, panes.map(([, pane]) => pane.session_id), this.registered);
		const unmapped = new Map<string, number>(Object.entries(state.counters.unmapped));
		const mappings = await syncIdentities(duties.plane, "herdr-agent", unmapped);
		if (mappings !== null) setApprovedAgents(mappings);
	}

	private noteOutage(): void {
		const loaded = loadHerdrState(this.statePath);
		// A first run that cannot see the snapshot must stay a first run.
		// Writing an empty version-2 file would make the next pass emit a start per pane.
		if (!loaded.firstRun) {
			saveHerdrState(this.statePath, {
				...loaded.state,
				counters: { ...loaded.state.counters, failed: loaded.state.counters.failed + 1 },
			});
		}
		this.journal("session.snapshot failed");
	}

	private journal(message: string): void {
		const now = Date.now();
		if (now - this.lastJournal < JOURNAL_INTERVAL_MS) return;
		this.lastJournal = now;
		try {
			process.stderr.write(`[herdr-collector] ${message}\n`);
		} catch {
			// Journaling is best-effort.
		}
	}

	private nextId(): string {
		this.seq += 1;
		return `substrate:herdr:${this.seq}`;
	}

	private call(method: string, params: unknown, timeoutMs = CALL_TIMEOUT_MS): Promise<RpcReply> {
		const { promise, resolve } = Promise.withResolvers<RpcReply>();
		let settled = false;
		const finish = (out: RpcReply) => {
			if (settled) return;
			settled = true;
			resolve(out);
		};
		const sock = createConnection(this.socketPath);
		const id = this.nextId();
		const timer = setTimeout(() => {
			sock.destroy();
			finish({ error: { code: "timeout", message: `${method} timed out` } });
		}, timeoutMs);
		sock.on("data", makeLineReader((line) => {
			let msg: unknown;
			try {
				msg = JSON.parse(line);
			} catch {
				return;
			}
			if (!isRecord(msg) || msg.id !== id) return;
			clearTimeout(timer);
			sock.end();
			finish({ result: msg.result, error: msg.error });
		}));
		sock.on("error", (cause) => {
			clearTimeout(timer);
			finish({ error: { code: "socket_error", message: String(cause) } });
		});
		sock.on("connect", () => {
			sock.write(`${JSON.stringify({ id, method, params })}\n`);
		});
		return promise;
	}

	private async fetchPanes(): Promise<HerdrPane[] | null> {
		const { result, error } = await this.call("session.snapshot", {});
		if (error || !result || typeof result !== "object") return null;
		const snapshot = (result as { snapshot?: { panes?: HerdrPane[] } }).snapshot;
		return snapshot?.panes ?? [];
	}

	private syncSockets(panes: readonly HerdrPane[]): void {
		if (this.stopped) return;
		this.ensureGlobal();
		const wanted = new Set(panes.map((pane) => pane.pane_id).filter((id) => id.length > 0));
		for (const id of [...this.paneSockets.keys()]) {
			if (!wanted.has(id)) this.closePane(id);
		}
		for (const id of wanted) {
			if (!this.paneSockets.has(id)) this.openPane(id);
		}
	}

	private ensureGlobal(): void {
		if (this.global && !this.global.socket.destroyed) return;
		const socket = createConnection(this.socketPath);
		const live: LiveSocket = { socket, role: "global", subscribed: false };
		this.global = live;
		this.arm(live, GLOBAL_SUBSCRIPTIONS);
	}

	private openPane(paneId: string): void {
		const socket = createConnection(this.socketPath);
		const live: LiveSocket = { socket, role: "pane", paneId, subscribed: false };
		this.paneSockets.set(paneId, live);
		this.arm(live, paneSubscription(paneId));
	}

	private closePane(paneId: string): void {
		const live = this.paneSockets.get(paneId);
		this.paneSockets.delete(paneId);
		live?.socket.destroy();
	}

	private arm(live: LiveSocket, subscriptions: readonly object[]): void {
		const socket = live.socket;
		socket.on("connect", () => {
			if (live.subscribed || this.stopped) return;
			live.subscribed = true;
			const id = this.nextId();
			socket.write(`${JSON.stringify({ id, method: "events.subscribe", params: { subscriptions } })}\n`);
		});
		socket.on("data", makeLineReader((line) => {
			let msg: unknown;
			try {
				msg = JSON.parse(line);
			} catch {
				return;
			}
			if (!isRecord(msg)) return;
			if (msg.error) {
				this.drop(live);
				return;
			}
			if (msg.event) this.markDirty();
		}));
		socket.on("error", () => {
			// The 5 s pass reopens a socket that died. Reconnecting here would loop.
			this.drop(live);
		});
		socket.on("close", () => {
			this.drop(live);
		});
	}

	/** Close this connection only. A dead pane must not take its siblings down. */
	private drop(live: LiveSocket): void {
		if (live.role === "global") {
			if (this.global === live) this.global = undefined;
		} else if (live.paneId && this.paneSockets.get(live.paneId) === live) {
			this.paneSockets.delete(live.paneId);
		}
		if (!live.socket.destroyed) live.socket.destroy();
	}
}

if (import.meta.main) {
	const argv = process.argv.slice(2);
	const once = argv.includes("--once");
	const watch = argv.includes("--watch");
	const collector = HerdrCollector.fromArgs(argv);
	if (watch && !once) {
		process.stdout.write(`[herdr-collector] watching ${collector.socketPath} every ${POLL_MS}ms\n`);
		collector.startWatch();
	} else {
		const result = await collector.runPass();
		await drainEventSpool({ budgetMs: 10_000 });
		process.stdout.write(`[herdr-collector] pass emitted ${result.emitted}\n`);
		collector.stop();
	}
}

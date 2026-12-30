/**
 * FR-15b (Wave 7): JetStream consumer lag monitoring and alerting.
 *
 * The flow plane's consumers fail silently: a durable consumer whose owner stopped pulling keeps
 * its cursor while its backlog grows, and nothing in the estate notices (the W2 census found 29
 * durables, most dormant; the 2026-12-27 census found the continuum.minio.> consumer holding
 * 30 pending with no live puller, and proof consumers with hundreds pending). This monitor is the
 * noticing: a periodic sweep reads every stream's consumers, computes each one's backlog, and
 * enqueues one `fabric.alert.consumer.lag` alert per lagging consumer per cooldown window
 * through the fabric outbox — the same alert path FR-18 proved for `fabric.alert.ledger`, so the
 * alert lands wherever fabric alerts are watched (the Space plane via the fabric forwarder).
 * Like every other `fabric.alert.*`, the alert carries counts only: stream and consumer names
 * can name hosts and sessions, so they stay on this host, in the log line written beside each
 * alert, and the dedupe key carries only a hash of them.
 *
 * A consumer's backlog is the work it has not finished: messages waiting for it (num_pending)
 * plus messages delivered but not yet acked (num_ack_pending). Both are the server's counts over the
 * consumer's own filter, so messages on other subjects of a shared stream never count. The stream's own retention
 * (FR-13) is the hard bound; this alert is the soft one that fires long before retention has to
 * eat a lagging consumer's messages.
 *
 * This is the JetStream durable side. The registered-consumer lag of `consumer-lag.ts` (G17
 * telemetry over the substrate's own consumer registry, surfaced on fabric_status) is a
 * different plane's measure and stays where it is.
 *
 * Off unless SUBSTRATE_CONSUMER_LAG_ALERT is on: then nothing is read and nothing is enqueued.
 */

import { createHash } from "node:crypto";
import { connect } from "@nats-io/transport-node";
import { jetstreamManager, type ConsumerInfo } from "@nats-io/jetstream";
import type { OutboxMessage } from "./fabric-outbox.ts";
import type { TimerApi } from "./metrics-history.ts";
import { natsConnectOptions } from "./planes/nats.ts";

/** One consumer's position, as the JetStream manager reports it. */
export interface ConsumerSnapshot {
	stream: string;
	consumer: string;
	/** Messages matching the consumer's filter that it has not taken yet. */
	pending: number;
	/** Messages delivered to the consumer and not yet acked (num_ack_pending). */
	ackPending: number;
}

/** The work a consumer has not finished: waiting + delivered unacked. */
export function backlogOf(snapshot: ConsumerSnapshot): number {
	return snapshot.pending + snapshot.ackPending;
}

export interface LaggingConsumer extends ConsumerSnapshot {
	backlog: number;
}

/** The consumers at or over the backlog threshold, worst first. Pure. */
export function laggingConsumers(snapshot: readonly ConsumerSnapshot[], threshold: number): LaggingConsumer[] {
	return snapshot
		.map((entry) => ({ ...entry, backlog: backlogOf(entry) }))
		.filter((entry) => entry.backlog >= threshold)
		.sort((a, b) => b.backlog - a.backlog);
}

/** The default backlog at or above which a consumer counts as lagging. */
export const CONSUMER_LAG_THRESHOLD = 500;
/**
 * One alert per consumer per cooldown. In process the cooldown runs from the last alert. The dedupe
 * key carries the fixed window floor(now / cooldown) only to stop a duplicate across a restart.
 */
export const CONSUMER_LAG_COOLDOWN_MS = 6 * 60 * 60 * 1000;
/** The sweep cadence. */
export const CONSUMER_LAG_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
/** The bound on the reader's dial, so an unreachable server fails the pass instead of stalling it. */
export const CONSUMER_LAG_CONNECT_TIMEOUT_MS = 5_000;
/**
 * The bound on each list call (one step of the stream list or of a stream's consumer list). A call that
 * never settles would otherwise hang the pass, and with it the single-flight sweep, until a restart.
 */
export const CONSUMER_LAG_LIST_TIMEOUT_MS = 10_000;

/** Where the monitor's lines go: stderr unless a test injects a sink. */
export type LogLine = (line: string) => void;

function stderrLine(line: string): void {
	process.stderr.write(`${line}\n`);
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export interface ConsumerLagDeps {
	/** False when SUBSTRATE_CONSUMER_LAG_ALERT is off: no read, no enqueue. */
	enabled: boolean;
	/** Every stream's consumers, as the manager reports them. */
	readConsumers: () => Promise<ConsumerSnapshot[]>;
	/** Enqueues one outbox message, resolving true when a row was inserted. Null when the outbox is not wired. */
	enqueue: ((message: OutboxMessage) => Promise<boolean>) | null;
	threshold?: number | undefined;
	cooldownMs?: number | undefined;
	nowMs?: (() => number) | undefined;
	log?: LogLine | undefined;
}

export type ConsumerLagOutcome =
	| { state: "off" }
	| { state: "checked"; consumers: number; lagging: number; alerted: number; failed: number };

/**
 * One monitor: `check` is one pass. It remembers the last alert per consumer in memory and anchors
 * the cooldown to it, so within one process a consumer alerts at most once per cooldown: one that
 * stays lagging re-alerts once a full cooldown has passed since its last alert, and one that flaps
 * across the threshold stays quiet until then. That memory dies with the process. After a restart
 * only the outbox dedupe key holds, and its window is fixed (floor(now / cooldown)), not anchored to
 * the last alert: a restart is suppressed only inside the same window, so an alert just before a
 * window boundary and a restart just after it can alert twice within one cooldown.
 * A failed read rejects the pass. A failed enqueue is logged and counted in `failed`, and the
 * next pass retries it. An enqueue the outbox rejects as a duplicate is skipped for the rest of
 * its dedupe window. Each enqueued alert writes one log line naming its stream and consumer; the
 * alert itself carries counts only.
 */
export function createConsumerLagMonitor(deps: ConsumerLagDeps): { check(): Promise<ConsumerLagOutcome> } {
	const threshold = deps.threshold ?? CONSUMER_LAG_THRESHOLD;
	const cooldownMs = deps.cooldownMs ?? CONSUMER_LAG_COOLDOWN_MS;
	const nowMs = deps.nowMs ?? Date.now;
	const log = deps.log ?? stderrLine;
	const lastAlertAt = new Map<string, number>();
	return {
		async check(): Promise<ConsumerLagOutcome> {
			if (!deps.enabled) return { state: "off" };
			const snapshot = await deps.readConsumers();
			const lagging = laggingConsumers(snapshot, threshold);
			const now = nowMs();
			// An entry lives for one cooldown window, so the map stays bounded by the consumers alerted in
			// the last window, and a consumer that recovers and lags again inside it is still suppressed.
			for (const [key, last] of lastAlertAt) if (now - last >= cooldownMs) lastAlertAt.delete(key);
			let alerted = 0;
			let failed = 0;
			for (const entry of lagging) {
				// JSON keeps the pair unambiguous: NATS names may contain ':', so a joined string could collide.
				const key = JSON.stringify([entry.stream, entry.consumer]);
				const last = lastAlertAt.get(key) ?? Number.NEGATIVE_INFINITY;
				if (now - last < cooldownMs) continue;
				if (deps.enqueue === null) continue;
				const window = Math.floor(now / cooldownMs);
				let sent: boolean;
				try {
					sent = await deps.enqueue({
						dedupeKey: `consumer-lag:${createHash("sha256").update(key).digest("hex")}:${window}`,
						subject: "fabric.alert.consumer.lag",
						payload: {
							backlog: entry.backlog,
							pending: entry.pending,
							unacked: entry.ackPending,
							threshold,
							at: new Date(now).toISOString(),
						},
					});
				} catch (error) {
					failed += 1;
					log(`[consumer-lag] alert for ${entry.stream}:${entry.consumer} not enqueued: ${messageOf(error)}`);
					continue;
				}
				// A false result means this window's dedupe key already exists (an alert from before a
				// restart): remember the window start, so the consumer is skipped until the window rolls
				// over and the outbox would accept a new key, rather than re-enqueued on every pass.
				if (!sent) {
					lastAlertAt.set(key, window * cooldownMs);
					continue;
				}
				lastAlertAt.set(key, now);
				alerted += 1;
				log(`[consumer-lag] alert enqueued for ${entry.stream}:${entry.consumer}: backlog ${entry.backlog} (threshold ${threshold})`);
			}
			return { state: "checked", consumers: snapshot.length, lagging: lagging.length, alerted, failed };
		},
	};
}

/**
 * The periodic sweep, on the DivergenceSweep pattern: `start` registers one unref'd interval and
 * is idempotent; `stop` clears it and resolves once a pass in flight has finished. `tick` is one
 * pass: single-flight, and it never rejects, so a timer callback cannot throw into the scheduler.
 * A failed pass writes one line to the log.
 */
export class ConsumerLagSweep {
	private readonly timers: TimerApi;
	private handle: { unref(): unknown } | null = null;
	private pass: Promise<void> | null = null;
	private readonly log: LogLine;

	constructor(private readonly deps: { check(): Promise<unknown>; timers?: TimerApi | undefined; log?: LogLine | undefined }) {
		this.log = deps.log ?? stderrLine;
		this.timers = deps.timers ?? { setInterval: (handler, ms) => setInterval(handler, ms), clearInterval: (handle) => clearInterval(handle as Parameters<typeof clearInterval>[0]) };
	}

	start(): boolean {
		if (this.handle !== null) return true;
		this.handle = this.timers.setInterval(() => void this.tick(), CONSUMER_LAG_SWEEP_INTERVAL_MS);
		this.handle.unref();
		return true;
	}

	async stop(): Promise<void> {
		if (this.handle !== null) {
			this.timers.clearInterval(this.handle);
			this.handle = null;
		}
		await this.pass;
	}

	tick(): Promise<void> {
		this.pass ??= Promise.resolve()
			.then(() => this.deps.check())
			.then(
				() => undefined,
				(error: unknown) => {
					this.log(`[consumer-lag] pass failed: ${messageOf(error)}`);
				},
			)
			.finally(() => {
				this.pass = null;
			});
		return this.pass;
	}
}

/** What the reader needs from one connection: the stream names, each stream's consumers, and a close. */
export interface ConsumerListing {
	streamNames(): AsyncIterable<string>;
	consumers(stream: string): AsyncIterable<Pick<ConsumerInfo, "name" | "num_pending" | "num_ack_pending">>;
	close(): Promise<void>;
}

/** Dials with the fabric port's options, bounded by CONSUMER_LAG_CONNECT_TIMEOUT_MS and without reconnects. */
async function openJetStreamListing(servers: string): Promise<ConsumerListing> {
	const nc = await connect({ ...natsConnectOptions(servers), timeout: CONSUMER_LAG_CONNECT_TIMEOUT_MS, reconnect: false });
	const close = () => nc.close().catch(() => undefined);
	try {
		const manager = await jetstreamManager(nc);
		return {
			async *streamNames() {
				for await (const stream of manager.streams.list()) yield stream.config.name;
			},
			consumers: (stream) => manager.consumers.list(stream),
			close,
		};
	} catch (error) {
		await close();
		throw error;
	}
}

/**
 * Rejects with a timeout once `ms` has passed. The loser is not cancelled; the pass closes its connection.
 * The timer is unref'd, so a step that never settles does not hold the process open for the deadline.
 */
function withDeadline<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
	const { promise, resolve, reject } = Promise.withResolvers<T>();
	const timer = setTimeout(() => reject(new Error(`${what} exceeded its ${ms}ms deadline`)), ms);
	timer.unref();
	work.then(
		(value) => {
			clearTimeout(timer);
			resolve(value);
		},
		(cause: unknown) => {
			clearTimeout(timer);
			reject(cause);
		},
	);
	return promise;
}

/**
 * Iterates `source`, bounding each step by `ms`: a step that does not settle in time throws. However the
 * iteration ends early (a failed or timed-out step, or the caller leaving the loop), the source iterator is
 * returned so it can release its subscription. The return is not awaited: after a timeout it may queue
 * behind the step that never settled.
 */
async function* bounded<T>(source: AsyncIterable<T>, ms: number, what: string): AsyncGenerator<T> {
	const iterator = source[Symbol.asyncIterator]();
	let done = false;
	try {
		while (true) {
			const step = await withDeadline(iterator.next(), ms, what);
			if (step.done === true) {
				done = true;
				return;
			}
			yield step.value;
		}
	} finally {
		if (!done) iterator.return?.().catch(() => undefined);
	}
}

/**
 * The production reader: one short-lived connection per pass. Lists every stream's consumers through
 * the JetStream manager, and closes. Each list step is bounded by `listTimeoutMs`
 * (CONSUMER_LAG_LIST_TIMEOUT_MS), so a call that never settles fails like any other listing error.
 * A stream whose consumers cannot be listed is logged and skipped
 * whole (none of its consumers are reported, even those listed before the failure), so one bad stream
 * does not hide the others. A failure listing the streams themselves leaves no census to report, so it
 * rejects the pass (the connection still closes). A null URL (NATS off) reads as an empty census.
 */
export function jetStreamConsumerReader(
	servers: string | null,
	deps: {
		open?: ((servers: string) => Promise<ConsumerListing>) | undefined;
		log?: LogLine | undefined;
		listTimeoutMs?: number | undefined;
	} = {},
): () => Promise<ConsumerSnapshot[]> {
	const open = deps.open ?? openJetStreamListing;
	const log = deps.log ?? stderrLine;
	const listTimeoutMs = deps.listTimeoutMs ?? CONSUMER_LAG_LIST_TIMEOUT_MS;
	return async () => {
		if (servers === null) return [];
		const listing = await open(servers);
		try {
			const snapshot: ConsumerSnapshot[] = [];
			for await (const stream of bounded(listing.streamNames(), listTimeoutMs, "stream list")) {
				const rows: ConsumerSnapshot[] = [];
				try {
					for await (const info of bounded(listing.consumers(stream), listTimeoutMs, "consumer list")) {
						rows.push({ stream, consumer: info.name, pending: info.num_pending, ackPending: info.num_ack_pending });
					}
				} catch (error) {
					log(`[consumer-lag] stream ${stream} skipped: consumers not listed: ${messageOf(error)}`);
					continue;
				}
				snapshot.push(...rows);
			}
			return snapshot;
		} finally {
			await listing.close();
		}
	};
}

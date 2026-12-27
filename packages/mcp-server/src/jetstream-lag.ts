/**
 * FR-15b (Wave 7): JetStream consumer lag monitoring and alerting.
 *
 * The flow plane's consumers fail silently: a durable consumer whose owner stopped pulling keeps
 * its cursor while its backlog grows, and nothing in the estate notices (the W2 census found 29
 * durables, most dormant; the 2026-12-27 census found the continuum.minio.> consumer holding
 * 30 pending with no live puller, and proof consumers with hundreds pending). This monitor is the
 * noticing: a periodic sweep reads every stream's consumers, computes each one's backlog, and
 * enqueues one `fabric.alert.consumer-lag` alert per lagging consumer per cooldown window
 * through the fabric outbox — the same alert path FR-18 proved for `fabric.alert.ledger`, so the
 * alert lands wherever fabric alerts are watched (the Space plane via the fabric forwarder).
 *
 * A consumer's backlog is the work it has not finished: messages waiting for it (num_pending)
 * plus messages delivered but not yet acked (delivered − ack floor). The stream's own retention
 * (FR-13) is the hard bound; this alert is the soft one that fires long before retention has to
 * eat a lagging consumer's messages.
 *
 * This is the JetStream durable side. The registered-consumer lag of `consumer-lag.ts` (G17
 * telemetry over the substrate's own consumer registry, surfaced on fabric_status) is a
 * different plane's measure and stays where it is.
 *
 * Off unless SUBSTRATE_CONSUMER_LAG_ALERT is on: then nothing is read and nothing is enqueued.
 */

import { connect } from "@nats-io/transport-node";
import { jetstreamManager } from "@nats-io/jetstream";
import type { OutboxMessage } from "./fabric-outbox.ts";
import type { TimerApi } from "./metrics-history.ts";
import { natsConnectOptions } from "./planes/nats.ts";

/** One consumer's position, as the JetStream manager reports it. */
export interface ConsumerSnapshot {
	stream: string;
	consumer: string;
	/** Messages matching the consumer's filter that it has not taken yet. */
	pending: number;
	/** Highest stream sequence delivered to the consumer. */
	delivered: number;
	/** Highest stream sequence the consumer has acked. */
	ackFloor: number;
}

/** The work a consumer has not finished: waiting + out for redelivery + delivered unacked. */
export function backlogOf(snapshot: ConsumerSnapshot): number {
	return snapshot.pending + Math.max(0, snapshot.delivered - snapshot.ackFloor);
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
/** One alert per consumer per cooldown window; the dedupe key carries the window. */
export const CONSUMER_LAG_COOLDOWN_MS = 6 * 60 * 60 * 1000;
/** The sweep cadence. */
export const CONSUMER_LAG_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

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
}

export type ConsumerLagOutcome =
	| { state: "off" }
	| { state: "checked"; consumers: number; lagging: number; alerted: number };

/**
 * One monitor: `check` is one pass. It remembers the last alert per consumer in memory, so a
 * consumer that stays lagging re-alerts once per cooldown window, and a consumer that recovers
 * and lags again alerts again. A failed read or enqueue skips that alert for the pass; the next
 * pass retries.
 */
export function createConsumerLagMonitor(deps: ConsumerLagDeps): { check(): Promise<ConsumerLagOutcome> } {
	const threshold = deps.threshold ?? CONSUMER_LAG_THRESHOLD;
	const cooldownMs = deps.cooldownMs ?? CONSUMER_LAG_COOLDOWN_MS;
	const nowMs = deps.nowMs ?? Date.now;
	const lastAlertAt = new Map<string, number>();
	return {
		async check(): Promise<ConsumerLagOutcome> {
			if (!deps.enabled) return { state: "off" };
			const snapshot = await deps.readConsumers();
			const lagging = laggingConsumers(snapshot, threshold);
			const now = nowMs();
			let alerted = 0;
			for (const entry of lagging) {
				const key = `${entry.stream}:${entry.consumer}`;
				const last = lastAlertAt.get(key) ?? Number.NEGATIVE_INFINITY;
				if (now - last < cooldownMs) continue;
				lastAlertAt.set(key, now);
				if (deps.enqueue === null) continue;
				const window = Math.floor(now / cooldownMs);
				const sent = await deps.enqueue({
					dedupeKey: `consumer-lag:${entry.stream}:${entry.consumer}:${window}`,
					subject: "fabric.alert.consumer-lag",
					payload: {
						stream: entry.stream,
						consumer: entry.consumer,
						backlog: entry.backlog,
						pending: entry.pending,
						unacked: Math.max(0, entry.delivered - entry.ackFloor),
						threshold,
						at: new Date(now).toISOString(),
					},
				}).catch(() => false);
				if (sent) alerted += 1;
			}
			return { state: "checked", consumers: snapshot.length, lagging: lagging.length, alerted };
		},
	};
}

/**
 * The periodic sweep, on the DivergenceSweep pattern: `start` registers one unref'd interval and
 * is idempotent; `stop` clears it. `tick` is one pass: single-flight, and it never rejects, so a
 * timer callback cannot throw into the scheduler.
 */
export class ConsumerLagSweep {
	private readonly timers: TimerApi;
	private handle: { unref(): unknown } | null = null;
	private pass: Promise<void> | null = null;

	constructor(private readonly deps: { check(): Promise<unknown>; timers?: TimerApi | undefined }) {
		this.timers = deps.timers ?? { setInterval: (handler, ms) => setInterval(handler, ms), clearInterval: (handle) => clearInterval(handle as Parameters<typeof clearInterval>[0]) };
	}

	start(): boolean {
		if (this.handle !== null) return true;
		this.handle = this.timers.setInterval(() => void this.tick(), CONSUMER_LAG_SWEEP_INTERVAL_MS);
		this.handle.unref();
		return true;
	}

	stop(): void {
		if (this.handle === null) return;
		this.timers.clearInterval(this.handle);
		this.handle = null;
	}

	tick(): Promise<void> {
		this.pass ??= Promise.resolve()
			.then(() => this.deps.check())
			.then(() => undefined)
			.catch(() => undefined)
			.finally(() => {
				this.pass = null;
			});
		return this.pass;
	}
}

/**
 * The production reader: one short-lived connection per pass. Dials with the same options the
 * fabric port uses, lists every stream's consumers through the JetStream manager, and closes.
 * A null URL (NATS off) reads as an empty census.
 */
export function jetStreamConsumerReader(servers: string | null): () => Promise<ConsumerSnapshot[]> {
	return async () => {
		if (servers === null) return [];
		const nc = await connect(natsConnectOptions(servers));
		try {
			const manager = await jetstreamManager(nc);
			const streams = await manager.streams.list().next();
			const snapshot: ConsumerSnapshot[] = [];
			for (const stream of streams) {
				const consumers = await manager.consumers.list(stream.config.name).next();
				for (const info of consumers) {
					snapshot.push({
						stream: stream.config.name,
						consumer: info.name,
						pending: info.num_pending,
						delivered: info.delivered.stream_seq,
						ackFloor: info.ack_floor.stream_seq,
					});
				}
			}
			return snapshot;
		} finally {
			await nc.close().catch(() => undefined);
		}
	};
}

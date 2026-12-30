/**
 * FR-27 (Wave 7): Hindsight consolidation watch — bounded retry and a terminal-failure alarm.
 *
 * Hindsight consolidates memory units per bank on its own schedule. Its worker retries a failed
 * consolidation operation internally, and a unit that still fails is marked permanently failed
 * (memory_units.consolidation_failed_at) inside an operation that completes — the W2 finding:
 * the run reads "completed" while its consolidation failed, and nothing in the estate notices,
 * retries, or alarms. The endpoint leg that caused the original failures has healed (W5: 8 of 20
 * units consolidated, 0 failed in its window), but the silent-failure shape remains for the whole
 * failure class. This watch is the noticing, on the FR-15b pattern:
 *
 * - A sweep reads each configured bank's consolidation state (failed units, failed operations,
 *   pending units) through the Hindsight plane's stats and operations reads, one bank at a time:
 *   a bank whose read fails is counted and logged, keeps its open episode, and does not stop the
 *   sweep from checking the rest.
 * - A bank with failures gets bounded recovery: failed operations are re-queued through the
 *   operations retry endpoint, and failed units are reset through the consolidation recover
 *   endpoint and re-run through the consolidate endpoint. At most CONSOLIDATION_WATCH_MAX_ATTEMPTS
 *   recovery rounds per failure episode, separated by a doubling backoff, so a bank whose
 *   consolidation is broken is not hammered and a transient failure heals on the first round. A
 *   round whose retry, recover or consolidate call throws still consumes one attempt, so a bank
 *   whose recovery endpoint keeps failing reaches the terminal alert instead of retrying forever.
 * - A bank whose failures survive the last round is terminal for this episode: one
 *   `fabric.alert.consolidation.failed` alert per episode goes through the fabric outbox, counts
 *   only (bank names can name surfaces, so they stay in the log line beside the alert and out of
 *   the payload, whose dedupe key carries only a hash of the bank). The watch never reports a
 *   bank clear while its failure counts are non-zero: its outcome carries the failing banks by
 *   name, so a caller reading the sweep sees the failure, not a status lie.
 * - A bank with a large pending backlog and no failures gets a consolidate trigger on the same
 *   cadence (the trigger also runs whatever recovery reset), because pending units that never
 *   consolidate are the same silence in a slower shape.
 *
 * Off unless SUBSTRATE_CONSOLIDATION_WATCH is on: then nothing is read and nothing is enqueued.
 */

import { createHash } from "node:crypto";
import type { OutboxMessage } from "./fabric-outbox.ts";
import type { TimerApi } from "./metrics-history.ts";

/** One bank's consolidation position, as the Hindsight stats and operations reads report it. */
export interface BankConsolidationState {
	bank: string;
	/** Memory units marked permanently failed by consolidation (consolidation_failed_at set). */
	failedUnits: number;
	/** Async operations in a failed state. */
	failedOperations: number;
	/** Ids of the failed operations, for the retry endpoint. */
	failedOperationIds: readonly string[];
	/** Memory units awaiting consolidation. */
	pendingUnits: number;
}

/** Recovery rounds per failure episode before the episode is terminal. */
export const CONSOLIDATION_WATCH_MAX_ATTEMPTS = 3;
/** The first backoff between recovery rounds; each later round waits twice the previous. */
export const CONSOLIDATION_WATCH_BASE_BACKOFF_MS = 10 * 60 * 1000;
/** Pending units at or over which a bank with no failures still gets a consolidate trigger. */
export const CONSOLIDATION_WATCH_PENDING_THRESHOLD = 10;
/** How often the sweep runs. */
export const CONSOLIDATION_WATCH_SWEEP_INTERVAL_MS = 15 * 60 * 1000;

export const CONSOLIDATION_ALERT_SUBJECT = "fabric.alert.consolidation.failed";

export type ConsolidationWatchOutcome =
	| { state: "off" }
	| {
			state: "checked";
			banks: number;
			/** Banks with any failure count non-zero at the end of the pass. */
			failing: number;
			/** Recovery rounds run in this pass. */
			recovered: number;
			/** Terminal alerts enqueued in this pass. */
			alerted: number;
			/** Bank reads, recovery actions or alert enqueues that themselves failed in this pass. */
			failed: number;
	  };

export interface ConsolidationWatchDeps {
	enabled: boolean;
	/** The configured banks to check. */
	listBanks: () => Promise<string[]>;
	/** One bank's current consolidation state; a throw is counted for that bank and the sweep moves on. */
	readBank: (bank: string) => Promise<BankConsolidationState>;
	/** Resets a bank's permanently failed units so the next consolidation run picks them up. */
	recover: (bank: string) => Promise<void>;
	/** Triggers a consolidation run for a bank. */
	consolidate: (bank: string) => Promise<void>;
	/** Re-queues one failed async operation. */
	retryOperation: (bank: string, operationId: string) => Promise<void>;
	/** Enqueues one outbox message; resolves false when the dedupe key already exists. Null unwires alerting. */
	enqueue: ((message: OutboxMessage) => Promise<boolean>) | null;
	maxAttempts?: number | undefined;
	baseBackoffMs?: number | undefined;
	pendingThreshold?: number | undefined;
	nowMs?: (() => number) | undefined;
	log?: ((line: string) => void) | undefined;
}

type LogLine = (line: string) => void;

const stderrLine: LogLine = (line) => {
	process.stderr.write(`${line}\n`);
};

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

interface Episode {
	/** Recovery rounds already run for this episode. */
	attempts: number;
	/** The earliest time the next recovery round (or the terminal alert) may run. */
	nextAt: number;
	/** Whether the terminal alert has been enqueued for this episode. */
	alerted: boolean;
}

/**
 * One watch: `check` is one pass. Per bank it remembers the open failure episode in memory; the
 * memory dies with the process, and the outbox dedupe key (bank hash + episode window) keeps a
 * restart from re-alerting inside the same window. A bank leaves the map when a pass reads it
 * clean, so a later failure is a new episode with a fresh attempt budget.
 */
export function createConsolidationWatch(deps: ConsolidationWatchDeps): { check(): Promise<ConsolidationWatchOutcome> } {
	const maxAttempts = deps.maxAttempts ?? CONSOLIDATION_WATCH_MAX_ATTEMPTS;
	const baseBackoffMs = deps.baseBackoffMs ?? CONSOLIDATION_WATCH_BASE_BACKOFF_MS;
	const pendingThreshold = deps.pendingThreshold ?? CONSOLIDATION_WATCH_PENDING_THRESHOLD;
	const nowMs = deps.nowMs ?? Date.now;
	const log = deps.log ?? stderrLine;
	const episodes = new Map<string, Episode>();

	return {
		async check(): Promise<ConsolidationWatchOutcome> {
			if (!deps.enabled) return { state: "off" };
			const banks = await deps.listBanks();
			const now = nowMs();
			let recovered = 0;
			let alerted = 0;
			let failed = 0;
			const failingBanks = new Set<string>();

			for (const bank of banks) {
				let state: BankConsolidationState;
				try {
					state = await deps.readBank(bank);
				} catch (error) {
					failed += 1;
					log(`[consolidation-watch] consolidation state for ${bank} could not be read: ${messageOf(error)}`);
					continue;
				}
				const failures = state.failedUnits + state.failedOperations;
				if (failures === 0) {
					episodes.delete(state.bank);
					if (state.pendingUnits >= pendingThreshold) {
						try {
							await deps.consolidate(state.bank);
							log(`[consolidation-watch] consolidate triggered for ${state.bank}: ${state.pendingUnits} units pending`);
						} catch (error) {
							failed += 1;
							log(`[consolidation-watch] consolidate trigger for ${state.bank} failed: ${messageOf(error)}`);
						}
					}
					continue;
				}
				failingBanks.add(state.bank);
				const episode = episodes.get(state.bank) ?? { attempts: 0, nextAt: Number.NEGATIVE_INFINITY, alerted: false };
				episodes.set(state.bank, episode);
				if (now < episode.nextAt) continue;

				if (episode.attempts < maxAttempts) {
					episode.attempts += 1;
					episode.nextAt = now + baseBackoffMs * 2 ** (episode.attempts - 1);
					try {
						for (const operationId of state.failedOperationIds) await deps.retryOperation(state.bank, operationId);
						if (state.failedUnits > 0) {
							await deps.recover(state.bank);
							await deps.consolidate(state.bank);
						}
						recovered += 1;
						log(
							`[consolidation-watch] recovery round ${episode.attempts}/${maxAttempts} for ${state.bank}: ${state.failedUnits} failed units, ${state.failedOperations} failed operations`,
						);
					} catch (error) {
						failed += 1;
						log(`[consolidation-watch] recovery round ${episode.attempts}/${maxAttempts} for ${state.bank} failed: ${messageOf(error)}`);
					}
					continue;
				}

				if (!episode.alerted && deps.enqueue !== null) {
					const window = Math.floor(now / (baseBackoffMs * 2 ** maxAttempts));
					let sent: boolean;
					try {
						sent = await deps.enqueue({
							dedupeKey: `consolidation-failed:${createHash("sha256").update(state.bank).digest("hex")}:${window}`,
							subject: CONSOLIDATION_ALERT_SUBJECT,
							payload: {
								failed_units: state.failedUnits,
								failed_operations: state.failedOperations,
								attempts: episode.attempts,
								at: new Date(now).toISOString(),
							},
						});
					} catch (error) {
						failed += 1;
						log(`[consolidation-watch] terminal alert for ${state.bank} not enqueued: ${messageOf(error)}`);
						continue;
					}
					episode.alerted = true;
					if (sent) {
						alerted += 1;
						log(
							`[consolidation-watch] terminal failure for ${state.bank}: ${state.failedUnits} failed units, ${state.failedOperations} failed operations after ${episode.attempts} recovery rounds`,
						);
					}
				}
			}

			return { state: "checked", banks: banks.length, failing: failingBanks.size, recovered, alerted, failed };
		},
	};
}

/**
 * The periodic sweep, on the ConsumerLagSweep pattern: `start` registers one unref'd interval
 * and is idempotent; `stop` clears it and resolves once a pass in flight has finished. `tick` is
 * one pass: single-flight, and it never rejects, so a timer callback cannot throw into the
 * scheduler. A failed pass writes one line to the log.
 */
export class ConsolidationWatchSweep {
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
		this.handle = this.timers.setInterval(() => void this.tick(), CONSOLIDATION_WATCH_SWEEP_INTERVAL_MS);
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
					this.log(`[consolidation-watch] pass failed: ${messageOf(error)}`);
				},
			)
			.finally(() => {
				this.pass = null;
			});
		return this.pass;
	}
}

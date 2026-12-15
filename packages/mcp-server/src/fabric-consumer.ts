/**
 * The idempotent consumer kit (v117 phase 112, MF3).
 *
 * `consume(consumer, key, handler)` applies a message once per `(consumer, key)`.
 * The claim (a row in `fabric_consumed`) and the handler run in one transaction,
 * and the handler receives that transaction: a store write it makes commits with
 * the claim or not at all. A redelivery finds the claim and runs nothing.
 *
 * A failing handler rolls its transaction back, claim included, and is retried
 * after a bounded exponential backoff (`baseDelayMs` doubling per attempt, capped
 * at `maxDelayMs`) until `maxAttempts` tries have all failed. The last failure
 * writes one dead letter in `fabric_dlq`, its error text passed through the
 * repo's redactor, and `consume` resolves `dead-lettered` rather than throwing.
 * A redelivery of a dead-lettered key tries again and, if it fails again, leaves
 * the one dead letter in place.
 *
 * Effects outside the store are not rolled back. A handler that calls an
 * external system must make that call idempotent on the key itself.
 * A store error during an attempt counts as a failed attempt.
 */
import type { FabricStore, FabricTx } from "./fabric-outbox.ts";
import { redact } from "./redact.ts";

/** Applies one message. Store writes made through `tx` commit with the consumer's claim. */
export type Handler = (tx: FabricTx) => Promise<void>;

/**
 * `applied`: this call's handler succeeded. `duplicate`: the key was already applied. `dead-lettered`: every attempt failed.
 * `attempts` counts handler invocations made by this call.
 */
export interface ConsumeResult {
	outcome: "applied" | "duplicate" | "dead-lettered";
	attempts: number;
}

export interface FabricConsumerOptions {
	/** Epoch milliseconds, stamped on the claim and on a dead letter. Defaults to `Date.now`. */
	clock?: () => number;
	/** Waits between attempts. Defaults to a `setTimeout` promise. */
	sleep?: (ms: number) => Promise<void>;
	/** Tries per message, the first included. Defaults to {@link DEFAULT_MAX_ATTEMPTS}. */
	maxAttempts?: number;
	baseDelayMs?: number;
	maxDelayMs?: number;
}

export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_BASE_DELAY_MS = 200;
export const DEFAULT_MAX_DELAY_MS = 5000;

function delay(ms: number): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

export class FabricConsumer {
	private readonly store: FabricStore;
	private readonly clock: () => number;
	private readonly sleep: (ms: number) => Promise<void>;
	private readonly maxAttempts: number;
	private readonly baseDelayMs: number;
	private readonly maxDelayMs: number;

	constructor(store: FabricStore, options: FabricConsumerOptions = {}) {
		const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
		if (!Number.isInteger(maxAttempts) || maxAttempts < 1) throw new RangeError("fabric consumer: maxAttempts must be a positive integer");
		this.store = store;
		this.clock = options.clock ?? Date.now;
		this.sleep = options.sleep ?? delay;
		this.maxAttempts = maxAttempts;
		this.baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
		this.maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
	}

	async consume(consumer: string, dedupeKey: string, handler: Handler): Promise<ConsumeResult> {
		let lastError: unknown;
		for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
			try {
				const applied = await this.store.transaction(async (tx) => {
					if (!(await this.store.claimConsumed(tx, consumer, dedupeKey, this.clock()))) return false;
					await handler(tx);
					return true;
				});
				return applied ? { outcome: "applied", attempts: attempt } : { outcome: "duplicate", attempts: attempt - 1 };
			} catch (cause) {
				lastError = cause;
				if (attempt < this.maxAttempts) await this.sleep(this.backoffMs(attempt));
			}
		}
		const message = lastError instanceof Error ? lastError.message : String(lastError);
		const letter = { consumer, dedupeKey, attempts: this.maxAttempts, error: redact(message), failedAt: this.clock() };
		await this.store.transaction((tx) => this.store.writeDeadLetter(tx, letter));
		return { outcome: "dead-lettered", attempts: this.maxAttempts };
	}

	/** The wait after failed attempt `attempt`: base × 2^(attempt−1), never above the cap. */
	private backoffMs(attempt: number): number {
		return Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** (attempt - 1));
	}
}

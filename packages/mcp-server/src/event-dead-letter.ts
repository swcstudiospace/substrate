/**
 * Compatibility shim (F-2): the durable dead-letter store for events that
 * never reached the ledger now lives in `event-buffer.ts` (`DeadLetterStore`).
 * This module re-exports it so existing importers keep working, including the
 * legacy names (`DEAD_LETTER_REASONS`, `StoredDeadLetter`, `DeadLetterRecord`,
 * `DeadLetterCandidate`) and the legacy `record(candidate, reason)` /
 * `records()` methods. Durability requires a configured path
 * (`SUBSTRATE_LEDGER_DEAD_LETTER_PATH` → `DeadLetterStore({ path })`, 0600
 * JSONL via OutboxFile); the store is bounded
 * (`SUBSTRATE_LEDGER_DEAD_LETTER_MAX`, default 10000) and evictions are named
 * on stderr and counted (`evicted()` / health), never silent.
 * See docs/runbooks/loop-dlq.md.
 */
import {
	DeadLetterStore as CanonicalDeadLetterStore,
	DEAD_LETTER_CAUSES,
	type DeadLetter,
	type DeadLetterCause,
	type DeadLetterStoreOptions,
} from "./event-buffer.ts";
import type { SubstrateEvent } from "./types.ts";

export { DEAD_LETTER_CAUSES, DEFAULT_DEAD_LETTER_MAX, type DeadLetter, type DeadLetterCause, type DeadLetterStoreOptions } from "./event-buffer.ts";

/** Legacy alias: the old module named the cause set `DEAD_LETTER_REASONS`. */
export const DEAD_LETTER_REASONS: readonly DeadLetterCause[] = DEAD_LETTER_CAUSES;
export type DeadLetterReason = DeadLetterCause;
/** Legacy names for the canonical record type. */
export type StoredDeadLetter = DeadLetter;
export type DeadLetterRecord = DeadLetter;

/** What the legacy `record(candidate, reason)` accepted: a whole dead letter, a buffered entry, or a bare event. */
export interface DeadLetterCandidate {
	id?: string;
	hash?: string;
	session_id?: string | null;
	cause?: DeadLetterCause;
	reason?: string;
	attempts?: number;
	last_reason?: string;
	dead_at?: number;
	event?: SubstrateEvent;
	[key: string]: unknown;
}

function asDeadLetter(candidate: DeadLetterCandidate, reason?: string): DeadLetter {
	if (typeof candidate.hash === "string" && typeof candidate.cause === "string" && candidate.event !== undefined) return candidate as unknown as DeadLetter;
	const event = candidate.event as SubstrateEvent;
	const cause: DeadLetterCause = (DEAD_LETTER_CAUSES as readonly string[]).includes(candidate.cause ?? "") ? (candidate.cause as DeadLetterCause) : (DEAD_LETTER_CAUSES as readonly string[]).includes(reason ?? "") ? (reason as DeadLetterCause) : "exhausted";
	return {
		id: candidate.id ?? event.id,
		hash: candidate.hash ?? event.hash,
		session_id: candidate.session_id ?? event.session_id ?? null,
		cause,
		attempts: candidate.attempts ?? 0,
		last_reason: candidate.last_reason ?? reason ?? candidate.reason ?? "",
		dead_at: candidate.dead_at ?? Date.now(),
		event,
	};
}

/** Canonical store plus the legacy `record()` / `records()` surface old importers used. */
export class DeadLetterStore extends CanonicalDeadLetterStore {
	constructor(options: DeadLetterStoreOptions & { deadLetterPath?: string | null } = {}) {
		super({ path: options.path ?? options.deadLetterPath ?? null, max: options.max });
	}

	/** Legacy: store one candidate under a reason. */
	record(candidate: DeadLetterCandidate, reason?: string): DeadLetter {
		const record = asDeadLetter(candidate, reason);
		this.add(record);
		return record;
	}

	/** Legacy: every stored record, oldest first. */
	records(): DeadLetter[] {
		return this.list();
	}
}

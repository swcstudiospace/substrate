/**
 * Compatibility shim (F-2): the durable dead-letter store for events that
 * never reached the ledger now lives in `event-buffer.ts` (`DeadLetterStore`).
 * This module re-exports it so existing importers keep working. Durability
 * requires a configured path (`SUBSTRATE_LEDGER_DEAD_LETTER_PATH` →
 * `DeadLetterStore({ path })`, 0600 JSONL via OutboxFile); the store is
 * bounded (`SUBSTRATE_LEDGER_DEAD_LETTER_MAX`, default 10000) and evictions
 * are named on stderr and counted (`evicted()` / health), never silent.
 * See docs/runbooks/loop-dlq.md.
 */
export {
	DeadLetterStore,
	DEAD_LETTER_CAUSES,
	DEFAULT_DEAD_LETTER_MAX,
	type DeadLetter,
	type DeadLetterCause,
	type DeadLetterStoreOptions,
} from "./event-buffer.ts";

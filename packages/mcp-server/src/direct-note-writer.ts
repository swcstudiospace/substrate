import type { NoteWriter } from "./cross-layer-reconcile.ts";
import { normalizeEvent } from "./event.ts";
import { type GreptimeClient, IngestNotRecorded } from "./greptime.ts";

/**
 * The ledger write for the operator runs' notes (`reconcile.plan`, `reconcile.applied`, `consistency.finding`), without a `Substrate`. A `Substrate` loads the
 * live event buffer and retain outbox from disk and starts their drain timers, and this process runs beside the server: two writers
 * over those files would erase or double-deliver what the server has parked. So the note is appended here the way `Substrate.emit`
 * appends a sessionless note: `normalizeEvent` redacts and hash-chains it, the append-mode check refuses a ledger that may drop rows
 * unless the operator accepted that, and one `insertEvent` writes it. Nothing is parked: a write that fails throws, the reconcile
 * reports the ledger as unavailable, the plan is not recorded, and nothing is repaired.
 */
export function directNoteWriter(greptime: GreptimeClient, allowDeduplicatingLedger: boolean): NoteWriter {
	return {
		async emit(input) {
			const event = normalizeEvent(input, null);
			const appendOnly = await greptime.ensureAppendMode().catch(() => null);
			if (appendOnly !== true && !allowDeduplicatingLedger) {
				throw new Error("refusing to append: agent_events is not confirmed in append_mode (SUBSTRATE_ALLOW_DEDUPLICATING_LEDGER=true appends anyway)");
			}
			try {
				await greptime.insertEvent(event);
			} catch (cause) {
				// The row is stored and only its ingest record is unconfirmed: the note exists, as `Substrate.emit` reports it.
				if (!(cause instanceof IngestNotRecorded)) throw cause;
			}
			return { stored: true, event: { id: event.id } };
		},
	};
}

/**
 * The index-backed port for the memory health scorecard (v1.18 phase 123, NF27 wires MF27). One bank is one surface's memory; the
 * counts come from the index in one read. What each number is, exactly, so the scorecard is not read as more than it knows:
 *
 * - entries and newest: the surface's live (not superseded) entries.
 * - recalls and hits: recalls the surface itself issued (`recall_issued.caller_scope`), and those that got at least one `used` or
 *   `helpful` verdict.
 * - feedback: verdicts on those recalls, and the useful ones (`used`, `helpful`).
 * - contradicted: the surface's entries that a recall verdict marked `contradicted`. This is feedback evidence, not the MF11
 *   contradiction detector (which is not stored in the index).
 * - write attempts and rejections: not measured here (admission decisions are not stored in the index), so they are reported as 0
 *   and 0, which the scorecard turns into a `null` write-rejection rate: unknown, not zero.
 */
import type { BankHealthReading, MemoryHealthPort } from "./memory-health.ts";

/** The slice of the index this port reads. */
export interface BankHealthSource {
	bankCounts(writer: string): Promise<{ entryCount: number; newestMs: number | null; recallsIssued: number; recallHits: number; feedbackTotal: number; feedbackUseful: number; contradicted: number }>;
}

/** `sub-omp` -> `omp`, using the configured prefix; a bank without the prefix is read as it is. */
export const writerOfBank = (bank: string, prefix: string): string => (bank.startsWith(prefix) ? bank.slice(prefix.length) : bank);

export function indexHealthPort(source: BankHealthSource, options: { bankPrefix: string; now: () => number }): MemoryHealthPort {
	return {
		async readBank(bank: string): Promise<BankHealthReading> {
			const c = await source.bankCounts(writerOfBank(bank, options.bankPrefix));
			return {
				nowMs: options.now(),
				entryCount: c.entryCount,
				newestEntryMs: c.entryCount === 0 ? null : c.newestMs,
				contradictedEntries: Math.min(c.contradicted, c.entryCount),
				recallsIssued: c.recallsIssued,
				recallHits: Math.min(c.recallHits, c.recallsIssued),
				feedbackTotal: c.feedbackTotal,
				feedbackUseful: Math.min(c.feedbackUseful, c.feedbackTotal),
				writeAttempts: 0,
				writeRejections: 0,
			};
		},
	};
}

/**
 * The `readPeriod` port over Greptime's `exportWindow` (catalog MF4, phase 112).
 *
 * One UTC day is read through `exportWindow` in keyset pages. The read is bounded three ways, and each bound
 * refuses rather than returns a partial period:
 * - a row cap: a period with more events than `maxRows` throws `truncated`, because an archive of part of a
 *   day would let a TTL delete rows that were never archived;
 * - a per-page call timeout and an overall deadline: a hung page throws `timeout`;
 * - any page failure throws `unavailable`, carrying the cause.
 *
 * Every throw is a `PeriodReadError`; `exportPeriod` turns it into a `read_refused` refusal that writes
 * nothing. The rows are mapped with `rowToEvent`, the same mapping `ledger-archive.ts` uses, so an archived
 * event hashes the way the ledger hashed it.
 */
import type { ExportCursor, ExportPage, ExportWindowQuery } from "./greptime.ts";
import { dayStartMs, type PeriodArchivePorts, PeriodReadError } from "./ledger-period-archive.ts";
import { rowToEvent } from "./service/event-query.ts";
import type { SubstrateEvent } from "./types.ts";

const DAY_MS = 86_400_000;

/** The slice of `GreptimeClient` this reader uses. */
export interface ExportWindowSource {
	exportWindow(query: ExportWindowQuery): Promise<ExportPage>;
}

export interface GreptimePeriodReadOptions {
	/** Rows per `exportWindow` page. Default 1000. */
	pageSize?: number;
	/** Refuse a period with more events than this. Default 1,000,000. */
	maxRows?: number | undefined;
	/** Milliseconds one page may take before it is abandoned. Default 10,000. */
	callTimeoutMs?: number;
	/** Milliseconds the whole period may take to read. Default 300,000. */
	deadlineMs?: number;
}

const DEFAULTS = { pageSize: 1000, maxRows: 1_000_000, callTimeoutMs: 10_000, deadlineMs: 300_000 } as const;

/** Race one page against the smaller of its call timeout and the time left; a rejection is named `unavailable`. */
async function withinPage<T>(page: () => Promise<T>, ms: number, period: string): Promise<T> {
	const { promise: bound, reject } = Promise.withResolvers<never>();
	const timer = setTimeout(() => reject(new PeriodReadError("timeout", `a page of ${period} took longer than ${ms} ms`)), ms);
	const work = Promise.resolve()
		.then(page)
		.catch((error: unknown) => {
			throw new PeriodReadError("unavailable", `a page of ${period} could not be read: ${error instanceof Error ? error.message : String(error)}`, {
				cause: error,
			});
		});
	try {
		return await Promise.race([work, bound]);
	} finally {
		clearTimeout(timer);
	}
}

/** The `readPeriod` port: all of one UTC day's events, in ascending `(ts, id)` order, or a `PeriodReadError`. */
export function greptimePeriodReader(source: ExportWindowSource, options: GreptimePeriodReadOptions = {}): PeriodArchivePorts["readPeriod"] {
	const pageSize = options.pageSize ?? DEFAULTS.pageSize;
	const maxRows = options.maxRows ?? DEFAULTS.maxRows;
	const callTimeoutMs = options.callTimeoutMs ?? DEFAULTS.callTimeoutMs;
	const deadlineMs = options.deadlineMs ?? DEFAULTS.deadlineMs;
	return async (period) => {
		const start = dayStartMs(period);
		if (Number.isNaN(start)) {
			throw new PeriodReadError("invalid_period", `a period is a UTC day YYYY-MM-DD, got ${JSON.stringify(period)}`);
		}
		const bounds = { from: new Date(start).toISOString(), to: new Date(start + DAY_MS).toISOString() };
		const deadline = Date.now() + deadlineMs;
		const events: SubstrateEvent[] = [];
		let after: ExportCursor | undefined;
		for (;;) {
			const remaining = deadline - Date.now();
			if (remaining <= 0) throw new PeriodReadError("timeout", `${period} was not read within ${deadlineMs} ms`);
			const query: ExportWindowQuery = { ...bounds, ...(after === undefined ? {} : { after }), limit: pageSize };
			const page = await withinPage(() => source.exportWindow(query), Math.min(callTimeoutMs, remaining), period);
			for (const row of page.events) events.push(rowToEvent(row));
			if (events.length > maxRows) {
				throw new PeriodReadError("truncated", `${period} holds more than ${maxRows} events; the read is refused rather than cut short`);
			}
			if (page.next === null) return events;
			if (after !== undefined && after.ts === page.next.ts && after.id === page.next.id) {
				throw new PeriodReadError("unavailable", `the export cursor for ${period} did not advance past ${after.ts}/${after.id}`);
			}
			after = page.next;
		}
	};
}

/**
 * Bounded, resumable backfill of one derived plane (v1.19 phase 132, XFD-39). Dry run by default.
 *
 * The engine owns the rules and no store: it walks the source in pages by an opaque cursor, asks the plane which content
 * hashes it already holds, and (only when applying) writes the rest and THEN saves the cursor. So a run killed between
 * the write and the save repeats that page on resume, and the hash check drops every row of it: a content hash is never
 * written twice. A dry run calls neither `write` nor `saveCursor`.
 *
 * One operator run per plane at a time: two runs over one plane could each see a hash as absent before either writes.
 */
export const BACKFILL_PLANES = ["databend", "qdrant", "clickhouse", "iceberg"] as const;
export type BackfillPlane = (typeof BACKFILL_PLANES)[number];

export const BACKFILL_DEFAULT_BATCH = 200;
export const BACKFILL_DEFAULT_MAX_ROWS = 10_000;
export const BACKFILL_MAX_ROWS = 1_000_000;

export interface BackfillItem<Row> {
	contentHash: string;
	/** The source instant, ISO: what the listed ranges are made of. */
	at: string;
	row: Row;
}

export interface BackfillPorts<Row> {
	/** The next page after `cursor` (null: the start), oldest first. An empty page is the end of the source. */
	page(cursor: string | null, limit: number): Promise<{ items: readonly BackfillItem<Row>[]; cursor: string | null }>;
	/** Which of these content hashes the plane already holds. */
	existing(items: readonly BackfillItem<Row>[]): Promise<ReadonlySet<string>>;
	/** Writes the rows and answers how many the plane took (it may refuse one for good), or throws with none of them confirmed. */
	write(items: readonly BackfillItem<Row>[]): Promise<number>;
	loadCursor(): Promise<string | null>;
	saveCursor(cursor: string): Promise<void>;
}

export interface BackfillRange {
	from: string;
	to: string;
	/** Source rows in the range, and how many of them the plane lacks. */
	rows: number;
	fresh: number;
}

export type BackfillStop = "exhausted" | "row-cap" | "source-failed" | "plane-failed" | "cursor-failed";

export interface BackfillReport {
	plane: BackfillPlane;
	mode: "dry-run" | "apply";
	/** Whether this run continued an earlier one's cursor. */
	resumed: boolean;
	ranges: BackfillRange[];
	rows: number;
	/** Rows the plane lacks: what a dry run would write. */
	fresh: number;
	/** Rows the plane took. Below `fresh` after an apply, it refused the rest. */
	written: number;
	/** Rows skipped because their content hash is already held, or repeats within the run. */
	duplicates: number;
	stopped: BackfillStop;
	complete: boolean;
}

export interface BackfillOptions {
	apply: boolean;
	batch?: number | undefined;
	/** Most source rows one run examines. The next run resumes after them. */
	maxRows?: number | undefined;
}

function bounded(name: string, value: number | undefined, fallback: number, max: number): number {
	const chosen = value ?? fallback;
	if (!Number.isSafeInteger(chosen) || chosen < 1 || chosen > max) throw new RangeError(`backfill ${name} must be an integer from 1 to ${max}`);
	return chosen;
}

/** Per-source cursor order: Azure-style `<instant>|<id>` tuples compare instant then id; bare numeric cursors compare numerically; anything else falls back to string order. */
export function compareCursors(a: string, b: string): number {
	if (a === b) return 0;
	const pa = a.indexOf("|");
	const pb = b.indexOf("|");
	if (pa > 0 && pb > 0) {
		const ha = a.slice(0, pa);
		const hb = b.slice(0, pb);
		const ta = Date.parse(ha);
		const tb = Date.parse(hb);
		if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta < tb ? -1 : 1;
		if (ha !== hb) return ha < hb ? -1 : 1;
		const ra = a.slice(pa + 1);
		const rb = b.slice(pb + 1);
		return ra < rb ? -1 : ra > rb ? 1 : 0;
	}
	if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
		const ba = BigInt(a);
		const bb = BigInt(b);
		return ba < bb ? -1 : ba > bb ? 1 : 0;
	}
	return a < b ? -1 : 1;
}

/** One bounded run. A port that throws stops the run with its reason; everything before it stands and the cursor marks it. */
export async function runBackfill<Row>(plane: BackfillPlane, ports: BackfillPorts<Row>, options: BackfillOptions): Promise<BackfillReport> {
	const batch = bounded("batch", options.batch, BACKFILL_DEFAULT_BATCH, 1000);
	const maxRows = bounded("max-rows", options.maxRows, BACKFILL_DEFAULT_MAX_ROWS, BACKFILL_MAX_ROWS);
	const report: BackfillReport = { plane, mode: options.apply ? "apply" : "dry-run", resumed: false, ranges: [], rows: 0, fresh: 0, written: 0, duplicates: 0, stopped: "row-cap", complete: false };
	const stop = (stopped: BackfillStop): BackfillReport => ({ ...report, stopped, complete: stopped === "exhausted" });
	let cursor: string | null;
	try {
		cursor = await ports.loadCursor();
	} catch {
		return stop("cursor-failed");
	}
	report.resumed = cursor !== null;
	// A dry run writes nothing, so a repeat within the run is not yet in the plane: this set stands in for it.
	const seen = new Set<string>();
	while (report.rows < maxRows) {
		let page: Awaited<ReturnType<typeof ports.page>>;
		try {
			page = await ports.page(cursor, Math.min(batch, maxRows - report.rows));
		} catch {
			return stop("source-failed");
		}
		const first = page.items[0];
		const last = page.items.at(-1);
		if (first === undefined || last === undefined) return stop("exhausted");
		// A cursor that does not advance (per-source tuple/numeric order, not raw string <=) would loop or skip rows.
		if (page.cursor !== null && cursor !== null && compareCursors(cursor, page.cursor) >= 0) return stop("source-failed");
		let fresh: BackfillItem<Row>[];
		try {
			const held = await ports.existing(page.items);
			fresh = page.items.filter((item) => {
				if (held.has(item.contentHash) || seen.has(item.contentHash)) return false;
				seen.add(item.contentHash);
				return true;
			});
			if (options.apply && fresh.length > 0) report.written += await ports.write(fresh);
		} catch {
			return stop("plane-failed");
		}
		report.rows += page.items.length;
		report.fresh += fresh.length;
		report.duplicates += page.items.length - fresh.length;
		report.ranges.push({ from: first.at, to: last.at, rows: page.items.length, fresh: fresh.length });
		if (options.apply && page.cursor !== null) {
			try {
				await ports.saveCursor(page.cursor);
			} catch {
				return stop("cursor-failed");
			}
		}
		if (page.cursor === null) return stop("exhausted");
		cursor = page.cursor;
	}
	return stop("row-cap");
}

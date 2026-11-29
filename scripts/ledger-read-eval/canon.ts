/**
 * Canonical row form for cross-store equality.
 *
 * Greptime answers TIMESTAMPs as epoch numbers and BIGINTs as numbers or
 * numeric strings; Postgres answers times as Dates and counts as strings or
 * bigints. Both are reduced here to `{ timeKeys: epoch ms, counts: Number,
 * rest: null | String }` with sorted keys, so identical stored rows compare
 * equal whatever answered them.
 */
import { epochMsAnyUnit } from "../../packages/mcp-server/src/greptime.ts";

const TIME_KEYS: Record<string, true> = { ts: true, event_ts: true, ingested_at: true, period_start: true, period_end: true, anchored_at: true };
const COUNT_KEYS: Record<string, true> = { step: true, event_count: true, slot: true, stale_hashes: true, n: true, bytes: true, rows: true };

export function canonRow(row: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const key of Object.keys(row).sort()) {
		const value = row[key];
		if (value === null || value === undefined) {
			out[key] = null;
		} else if (TIME_KEYS[key] === true) {
			const asDate = value instanceof Date ? value.getTime() : epochMsAnyUnit(value);
			out[key] = Number.isFinite(asDate) ? asDate : String(value);
		} else if (COUNT_KEYS[key] === true) {
			out[key] = typeof value === "bigint" ? Number(value) : Number(value);
		} else if (typeof value === "object") {
			out[key] = JSON.stringify(value);
		} else {
			out[key] = String(value);
		}
	}
	return out;
}

export function canonRows(rows: ReadonlyArray<Record<string, unknown>>): Array<Record<string, unknown>> {
	return rows.map(canonRow);
}

export function rowsHash(rows: ReadonlyArray<Record<string, unknown>>): string {
	return Bun.hash(JSON.stringify(canonRows(rows))).toString(16);
}

/** First differences between two canonical row arrays, for the itemized diff. */
export function diffRows(
	a: ReadonlyArray<Record<string, unknown>>,
	b: ReadonlyArray<Record<string, unknown>>,
	limit = 10,
): string[] {
	const diffs: string[] = [];
	if (a.length !== b.length) diffs.push(`row count differs: dual=${a.length} timescale=${b.length}`);
	const n = Math.min(a.length, b.length);
	for (let i = 0; i < n && diffs.length < limit; i++) {
		const ai = a[i];
		const bi = b[i];
		if (ai === undefined || bi === undefined) continue;
		const ra = JSON.stringify(ai);
		const rb = JSON.stringify(bi);
		if (ra !== rb) {
			const keys = new Set([...Object.keys(ai), ...Object.keys(bi)].sort());
			const fields: string[] = [];
			for (const k of keys) {
				if (JSON.stringify(ai[k]) !== JSON.stringify(bi[k])) {
					fields.push(`${k}: dual=${JSON.stringify(ai[k])} timescale=${JSON.stringify(bi[k])}`);
				}
			}
			diffs.push(`row ${i}: ${fields.join("; ")}`);
		}
	}
	return diffs;
}

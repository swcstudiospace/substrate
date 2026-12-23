/**
 * The Iceberg `ledger_periods` rows with their devnet anchor verdict (XFD-68). Pure: it joins ledger periods with the `anchors` rows
 * and the chain evidence already read for them. The table, its catalog and the write itself are phase 130 (XFD-12, XFD-13); until a
 * port is wired nothing is written, and `SUBSTRATE_ICEBERG` refuses to be anything but off (`plane-settings.ts`).
 */
import { assertDevnetRpcUrl, type ChainVerdict } from "@substrate/ledger";
import type { AnchorRow } from "../greptime.ts";

export const LEDGER_PERIODS_TABLE = "ledger_periods";

/** How long after an hour ends a missing anchor is still expected: the hourly job's next two ticks. */
export const ANCHOR_PENDING_MS = 2 * 3_600_000;

export const ANCHOR_VERDICTS = ["anchored", "pending", "unanchored", "reset-suspected"] as const;
export type AnchorVerdict = (typeof ANCHOR_VERDICTS)[number];

/** One closed hour as the ledger holds it. */
export interface LedgerPeriod {
	periodStart: string;
	periodEnd: string;
	root: string;
	eventCount: number;
}

export interface LedgerPeriodRow {
	period_start: string;
	period_end: string;
	root: string;
	event_count: number;
	/** The anchoring transaction, and the cluster it is on; both null when no anchor covers this root. */
	tx_sig: string | null;
	cluster: "devnet" | null;
	verdict: AnchorVerdict;
}

/** The one write the lakehouse needs from a table. Phase 130 supplies the live adapter. */
export interface IcebergTablePort {
	append(table: string, rows: readonly LedgerPeriodRow[]): Promise<void>;
}

/** An anchors row that names a cluster other than devnet; the message names the hour only. */
export class NonDevnetAnchorError extends Error {
	override name = "NonDevnetAnchorError";
}

/**
 * The verdict for one hour. A row exists only after its transaction was read back, so with no newer evidence, or a chain that did not
 * answer, it stands as `anchored`. A signature missing from the expected cluster no longer proves the hour: `unanchored`.
 */
function verdictOf(chain: ChainVerdict | undefined): AnchorVerdict {
	if (chain === "reset-suspected") return "reset-suspected";
	if (chain === "signature-missing") return "unanchored";
	// Unreachable evidence proves nothing about the anchor; the signature is retained, unverified.
	if (chain === "chain-unreachable") return "pending";
	return "anchored";
}

/** The rows for `periods`, in their order. `chain` holds the evidence verdict per `periodStart`, where one was read. Throws `RpcUrlError` for a refused RPC URL and {@link NonDevnetAnchorError} for a foreign row. */
export function ledgerPeriodRows(input: { rpcUrl: string; periods: readonly LedgerPeriod[]; anchors: readonly AnchorRow[]; chain?: ReadonlyMap<string, ChainVerdict>; nowMs: number }): LedgerPeriodRow[] {
	assertDevnetRpcUrl(input.rpcUrl);
	// Join on the whole hour, not the string: Greptime and callers may spell the same hour with different fractional/zulu forms.
	// Only an exact hour-start joins: flooring a mid-hour timestamp would falsely anchor the hour it falls in.
	const hourMs = (value: string): number => { const ms = Date.parse(value); return Number.isFinite(ms) && ms % 3_600_000 === 0 ? ms : Number.NaN; };
	const anchors = new Map<number, AnchorRow>();
	for (const row of input.anchors) {
		if (row.cluster !== "devnet") throw new NonDevnetAnchorError("an anchors row is not on devnet");
		const hour = hourMs(row.period_start);
		if (!Number.isFinite(hour)) throw new TypeError("ledgerPeriodRows: an anchors row is not a whole UTC hour");
		if (anchors.has(hour)) throw new TypeError(`ledgerPeriodRows: duplicate anchors row for hour ${hour}`);
		anchors.set(hour, row);
	}
	const chain = input.chain === undefined ? undefined : new Map<number, ChainVerdict>([...input.chain].map(([k, v]) => [hourMs(k), v] as const));
	return input.periods.map((period, index) => {
		const startMs = Date.parse(period.periodStart);
		const endMs = Date.parse(period.periodEnd);
		if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs % 3_600_000 !== 0 || endMs - startMs !== 3_600_000 || period.root === "" || !Number.isSafeInteger(period.eventCount) || period.eventCount < 0) throw new TypeError(`ledgerPeriodRows: malformed period at index ${index}`);
		const base = { period_start: period.periodStart, period_end: period.periodEnd, root: period.root, event_count: period.eventCount };
		const anchor = anchors.get(hourMs(period.periodStart));
		if (anchor === undefined) {
			const pending = input.nowMs - Date.parse(period.periodEnd) < ANCHOR_PENDING_MS;
			return { ...base, tx_sig: null, cluster: null, verdict: pending ? "pending" : "unanchored" };
		}
		// The transaction committed another root or count, so it does not anchor this one.
		if (anchor.root !== period.root || anchor.event_count !== period.eventCount) return { ...base, tx_sig: null, cluster: null, verdict: "unanchored" };
		const verdict = verdictOf(chain?.get(hourMs(period.periodStart)));
		// Unreachable chain evidence is unverified: keep the signature for reconciliation but claim no cluster, so tx_sig+cluster never reads as anchored.
		return { ...base, tx_sig: anchor.tx_sig, cluster: verdict === "pending" && chain?.get(hourMs(period.periodStart)) === "chain-unreachable" ? null : "devnet", verdict };
	});
}

/** Builds the rows and appends them once. Nothing reaches the port when the RPC URL or a row is refused, or there is nothing to write. */
export async function writeLedgerPeriods(input: Parameters<typeof ledgerPeriodRows>[0], port: IcebergTablePort): Promise<number> {
	const rows = ledgerPeriodRows(input);
	if (rows.length > 0) await port.append(LEDGER_PERIODS_TABLE, rows);
	return rows.length;
}

import { describe, expect, test } from "bun:test";
import { RpcUrlError, type ChainVerdict } from "@substrate/ledger";
import type { AnchorRow } from "../greptime.ts";
import { type LedgerPeriod, type LedgerPeriodRow, NonDevnetAnchorError, writeLedgerPeriods } from "./iceberg-ledger-periods.ts";

const HOUR = 3_600_000;
const H0 = Date.UTC(2026, 10, 27, 20);
const NOW = H0 + 6 * HOUR;
const DEVNET = "https://api.devnet.solana.com";
const iso = (ms: number): string => new Date(ms).toISOString();
const root = (n: number): string => String(n).repeat(64);
const period = (n: number): LedgerPeriod => ({ periodStart: iso(H0 + n * HOUR), periodEnd: iso(H0 + (n + 1) * HOUR), root: root(n), eventCount: n + 1 });
const anchor = (n: number, over: Partial<AnchorRow> = {}): AnchorRow => ({ period_start: iso(H0 + n * HOUR), period_end: iso(H0 + (n + 1) * HOUR), root: root(n), event_count: n + 1, memo: "m", tx_sig: `sig${n}`, signer: "s", cluster: "devnet", slot: 1, anchored_at: iso(H0 + (n + 2) * HOUR), stale_hashes: null, ...over });

function table() {
	const writes: { table: string; rows: readonly LedgerPeriodRow[] }[] = [];
	return { writes, port: { append: async (name: string, rows: readonly LedgerPeriodRow[]) => void writes.push({ table: name, rows }) } };
}

describe("ledger_periods with the devnet anchor verdict (XFD-68)", () => {
	test("an anchored hour carries its signature, devnet and the verdict its chain evidence gives", async () => {
		const { writes, port } = table();
		const chain = new Map<string, ChainVerdict>([[iso(H0 + HOUR), "reset-suspected"], [iso(H0 + 2 * HOUR), "signature-missing"], [iso(H0 + 3 * HOUR), "chain-unreachable"]]);
		expect(await writeLedgerPeriods({ rpcUrl: DEVNET, periods: [0, 1, 2, 3].map(period), anchors: [0, 1, 2, 3].map((n) => anchor(n)), chain, nowMs: NOW }, port)).toBe(4);
		expect(writes).toHaveLength(1);
		expect(writes[0]?.table).toBe("ledger_periods");
		expect(writes[0]?.rows[0]).toEqual({ period_start: iso(H0), period_end: iso(H0 + HOUR), root: root(0), event_count: 1, tx_sig: "sig0", cluster: "devnet", verdict: "anchored" });
		expect(writes[0]?.rows.map((r) => [r.tx_sig, r.cluster, r.verdict])).toEqual([["sig0", "devnet", "anchored"], ["sig1", "devnet", "reset-suspected"], ["sig2", "devnet", "unanchored"], ["sig3", null, "pending"]]);
	});
	test("an anchor whose period_start spells the hour differently still joins", async () => {
		const { writes, port } = table();
		const alt = iso(H0).replace(".000Z", "Z");
		await writeLedgerPeriods({ rpcUrl: DEVNET, periods: [period(0)], anchors: [anchor(0, { period_start: alt })], nowMs: NOW }, port);
		expect(writes[0]?.rows[0]).toMatchObject({ tx_sig: "sig0", verdict: "anchored" });
	});
	test("an hour with no anchor is pending for two hours after it ends, then unanchored, and claims no transaction", async () => {
		const { writes, port } = table();
		await writeLedgerPeriods({ rpcUrl: DEVNET, periods: [period(3), period(4)], anchors: [], nowMs: NOW }, port);
		expect(writes[0]?.rows.map((r) => [r.tx_sig, r.cluster, r.verdict])).toEqual([[null, null, "unanchored"], [null, null, "pending"]]);
	});
	test("an anchor of another root or count does not anchor this period", async () => {
		const { writes, port } = table();
		await writeLedgerPeriods({ rpcUrl: DEVNET, periods: [period(0), period(1)], anchors: [anchor(0, { root: root(9) }), anchor(1, { event_count: 99 })], nowMs: NOW }, port);
		expect(writes[0]?.rows.map((r) => [r.tx_sig, r.verdict])).toEqual([[null, "unanchored"], [null, "unanchored"]]);
	});
	test("a mainnet URL, or a row from another cluster, is refused before anything is written", async () => {
		const { writes, port } = table();
		await expect(writeLedgerPeriods({ rpcUrl: "https://api.mainnet-beta.solana.com", periods: [period(0)], anchors: [anchor(0)], nowMs: NOW }, port)).rejects.toBeInstanceOf(RpcUrlError);
		await expect(writeLedgerPeriods({ rpcUrl: DEVNET, periods: [period(0)], anchors: [anchor(0, { cluster: "mainnet-beta" })], nowMs: NOW }, port)).rejects.toBeInstanceOf(NonDevnetAnchorError);
		expect(await writeLedgerPeriods({ rpcUrl: DEVNET, periods: [], anchors: [], nowMs: NOW }, port)).toBe(0);
		expect(writes).toEqual([]);
	});
});

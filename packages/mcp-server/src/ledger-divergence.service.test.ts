/**
 * The divergence sweep at the service seam (v1.17 phase 115, MF19). The Greptime reads (anchors rows, the hour's leaves) come from
 * a fake fetch, the devnet memo from a fake RPC, the timers are injected, and the outbox is the real FabricOutbox over the in-memory
 * store: the production enqueue path, minus Postgres. No network, no real timer.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { formatMemo, merkleRootHex, type Rpc, type TransactionMemo } from "@substrate/ledger";
import { DIVERGENCE_SWEEP_INTERVAL_MS, LEDGER_DIVERGENCE_SUBJECT } from "./anchor-divergence.ts";
import { loadConfig } from "./config.ts";
import { FabricOutbox, MemoryFabricStore } from "./fabric-outbox.ts";
import { GreptimeClient } from "./greptime.ts";
import type { TimerApi } from "./metrics-history.ts";
import { Substrate } from "./service.ts";
import { TimescaleLedger } from "./timescale-ledger.ts";

const H = Date.UTC(2026, 9, 20, 10);
const PERIOD = "2026-10-20T10:00:00.000Z";
/** Three hours after H: H is closed and inside the sweep's 24-hour window. */
const NOW = H + 3 * 3_600_000;
const E1 = "evt_1";
const E2 = "evt_2";
const HA = "a".repeat(64);
const HB = "b".repeat(64);
/** The root the hour's leaves fold to, as the Greptime head reads it. */
const LEDGER_ROOT = merkleRootHex([HA, HB]);
/** The root the devnet memo commits: a different value, so exactly the Greptime head mismatches. */
const DEVNET_ROOT = "f".repeat(64);
const SIGNATURE = `5${"a".repeat(87)}`;
/** A real memo program id, so the signer check is exercised for real. */
const PUBKEY = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";

const ENV_ON = { SUBSTRATE_LEDGER_DIVERGENCE: "on", SOLANA_ANCHOR_PUBKEY: PUBKEY };
const ENV_OFF = { SOLANA_ANCHOR_PUBKEY: PUBKEY };
/** With a Postgres URL, so the service builds a Timescale index ledger that the stop path must close. It never connects in these tests. */
const ENV_ON_WITH_INDEX = { ...ENV_ON, SUBSTRATE_PG_URL: "postgres://sweep:sweep@127.0.0.1:5432/substrate" };

const ANCHOR_COLUMNS = ["period_start", "period_end", "root", "event_count", "memo", "tx_sig", "signer", "cluster", "slot", "anchored_at", "stale_hashes"];

function records(columns: string[], rows: unknown[][]) {
	return { output: [{ records: { schema: { column_schemas: columns.map((name) => ({ name })) }, rows } }] };
}

/** The one anchored hour: its row names the devnet signature the RPC fake answers for. */
function anchorRow(): unknown[] {
	return [H, H + 3_600_000, LEDGER_ROOT, 2, "memo", SIGNATURE, PUBKEY, "devnet", 42, H + 3_900_000, null];
}

/** Answers the statements the sweep's reads send: anchors, the hour's leaves, and the table probes. */
function reply(statement: string): unknown {
	if (statement.includes('SHOW CREATE TABLE "event_ingest"')) {
		return records(["Table", "Create Table"], [["event_ingest", "... WITH( append_mode = 'true' )"]]);
	}
	if (statement.includes("SHOW CREATE TABLE")) {
		return records(["Table", "Create Table"], [["t", "... WITH( append_mode = 'true', ttl = '14d' )"]]);
	}
	if (statement.includes("SELECT DISTINCT")) return records(["event_id"], []);
	if (statement.includes('FROM "agent_events"')) {
		return records(
			["id", "hash"],
			[
				[E1, HA],
				[E2, HB],
			],
		);
	}
	if (statement.includes('FROM "event_ingest"')) {
		return records(
			["event_id", "ingested_at", "event_ts"],
			[
				[E1, H + 60_000, H + 60_000],
				[E2, H + 120_000, H + 120_000],
			],
		);
	}
	if (statement.includes('FROM "anchors"')) return records(ANCHOR_COLUMNS, [anchorRow()]);
	return { output: [{ affectedrows: 1 }] };
}

/** A Greptime fetch that records every statement it is asked. */
function greptimeFetch(statements: string[]): typeof fetch {
	return (async (_url: string | URL | Request, init?: RequestInit) => {
		const statement = new URLSearchParams(String(init?.body)).get("sql") ?? "";
		statements.push(statement);
		return new Response(JSON.stringify(reply(statement)), { status: 200, headers: { "content-type": "application/json" } });
	}) as unknown as typeof fetch;
}

/** The devnet RPC fake: the anchor memo commits `DEVNET_ROOT` for the hour. */
function devnetRpc(): Rpc {
	const memo = formatMemo({ periodStartMs: H, rootHex: DEVNET_ROOT, count: 2 });
	const transaction: TransactionMemo = { memo, payer: PUBKEY, payerSigned: true, err: null, fee: null, slot: null, blockTime: null };
	return {
		transactionMemo: async () => transaction,
		addressMemos: async () => [],
		getGenesisHash: async () => "",
		balance: async () => 0,
	};
}

function substrateWith(env: Record<string, string>, statements: string[]): Substrate {
	const greptime = new GreptimeClient({ url: "http://greptime.test", user: "u", password: "p", db: "substrate" }, { fetch: greptimeFetch(statements) });
	return new Substrate(loadConfig(env), { index: null, greptime, rpc: devnetRpc() });
}

/** The injected timer seam: records each registration and each clear, and runs no timer. */
function recordingTimers(): { timers: TimerApi; registered: number[]; cleared: unknown[] } {
	const registered: number[] = [];
	const cleared: unknown[] = [];
	const timers: TimerApi = {
		setInterval: (_handler, ms) => {
			registered.push(ms);
			return { unref: () => undefined };
		},
		clearInterval: (handle) => {
			cleared.push(handle);
		},
	};
	return { timers, registered, cleared };
}

/** The production enqueue path: a real FabricOutbox over the in-memory store, on the test clock. */
function memoryOutbox(): { store: MemoryFabricStore; outbox: FabricOutbox } {
	const store = new MemoryFabricStore();
	return { store, outbox: new FabricOutbox(store, { clock: () => NOW }) };
}

describe("ledger divergence sweep at the service seam", () => {
	test("flag off: no job is registered and no head is read", async () => {
		const statements: string[] = [];
		const substrate = substrateWith(ENV_OFF, statements);
		const before = statements.length;
		const { timers, registered } = recordingTimers();
		const { store, outbox } = memoryOutbox();

		expect(substrate.startLedgerDivergenceSweep({ timers, nowMs: () => NOW, outbox })).toBe(false);
		await substrate.runLedgerDivergenceSweep();
		expect(await substrate.checkLedgerDivergence(H)).toEqual({ state: "off" });

		expect(registered).toEqual([]);
		expect(statements.length).toBe(before);
		expect(store.outboxRows()).toEqual([]);
	});

	test("production enqueue path: one job is registered, and one tick over one mismatched head enqueues exactly one alert on fabric.alert.ledger", async () => {
		const substrate = substrateWith(ENV_ON, []);
		const { timers, registered } = recordingTimers();
		const { store, outbox } = memoryOutbox();

		expect(substrate.startLedgerDivergenceSweep({ timers, nowMs: () => NOW, outbox })).toBe(true);
		expect(registered).toEqual([DIVERGENCE_SWEEP_INTERVAL_MS]);

		await substrate.runLedgerDivergenceSweep();
		const rows = store.outboxRows();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			dedupeKey: `divergence:${PERIOD}:greptime`,
			subject: LEDGER_DIVERGENCE_SUBJECT,
			payload: { period: PERIOD, kind: "greptime", heads: { greptime: LEDGER_ROOT, timescale: null, devnet: DEVNET_ROOT } },
		});
	});

	test("a second tick over the same mismatch enqueues nothing new", async () => {
		const substrate = substrateWith(ENV_ON, []);
		const { timers } = recordingTimers();
		const { store, outbox } = memoryOutbox();

		substrate.startLedgerDivergenceSweep({ timers, nowMs: () => NOW, outbox });
		await substrate.runLedgerDivergenceSweep();
		await substrate.runLedgerDivergenceSweep();

		expect(store.outboxRows()).toHaveLength(1);
	});

	test("stop clears the job and closes the Timescale ledger exactly once", async () => {
		const close = spyOn(TimescaleLedger.prototype, "close").mockImplementation(async () => undefined);
		try {
			const substrate = substrateWith(ENV_ON_WITH_INDEX, []);
			const { timers, cleared } = recordingTimers();

			substrate.startLedgerDivergenceSweep({ timers, nowMs: () => NOW, outbox: memoryOutbox().outbox });
			await substrate.stopLedgerDivergenceSweep();
			await substrate.stopLedgerDivergenceSweep();

			expect(cleared).toHaveLength(1);
			expect(close).toHaveBeenCalledTimes(1);
		} finally {
			close.mockRestore();
		}
	});

	test("stopping a sweep that never started closes nothing", async () => {
		const close = spyOn(TimescaleLedger.prototype, "close").mockImplementation(async () => undefined);
		try {
			const substrate = substrateWith(ENV_ON_WITH_INDEX, []);
			await substrate.stopLedgerDivergenceSweep();
			expect(close).toHaveBeenCalledTimes(0);
		} finally {
			close.mockRestore();
		}
	});
});

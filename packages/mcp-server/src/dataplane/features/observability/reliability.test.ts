import { describe, expect, test } from "bun:test";
import { HindsightFake } from "../../../hindsight-fake.ts";
import { clearEnsuredBanks } from "../../../planes/hindsight.ts";
import type { SubstrateEvent } from "../../../types.ts";
import { BankSink } from "../../bank-sink.ts";
import type { ToolCallReceipt } from "../../contracts.ts";
import { testHarness } from "../../engine/testing.ts";
import { CAPTURE_MODULES, type CaptureData } from "./capture.ts";
import { type DropData, dropLedgerModule } from "./drops.ts";
import { OMP, OPERATOR, at, clock, event, receipt } from "./fixtures.testkit.ts";
import { ROLLUP_MODULES } from "./rollups.ts";

const idleCounts = { dataPlaneCounts: () => ({ bankTree: null, toolReceipts: null }) };
const objective = { maxErrorRatio: 0.1, maxP95Ms: 1000, windowHours: 1 };
const ROLLUP_KEY = "bash:omp:300";

describe("tool rollups", () => {
	test("Given errors spike for one tool, when the window is evaluated, then one burn alert is raised.", async () => {
		const ledger = Array.from({ length: 10 }, (_, i) => receipt(`c${i}`, { offset: -30, outcome: i < 5 ? "error" : "ok" }));
		const h = testHarness(ROLLUP_MODULES, { ledger, now: clock().now });
		await h.create(OPERATOR, "CF-OBSERVABILITY-04", { tool: "bash", surface: "omp", objective });
		await h.sweep();
		await h.sweep();
		await h.sweep();
		expect((await h.features.get("CF-OBSERVABILITY-04", ROLLUP_KEY))?.state).toBe("breached");
		expect(h.emitted.filter((entry) => JSON.stringify(entry).includes("alert.tool.burn"))).toHaveLength(1);
	});

	test("Given late receipts, when the bucket refreshes, then the rollup converges without double counting.", async () => {
		const ledger: SubstrateEvent[] = [receipt("a", { offset: -30 }), receipt("b", { offset: -30, outcome: "error" })];
		const h = testHarness(ROLLUP_MODULES, { ledger, now: clock().now });
		await h.create(OPERATOR, "CF-OBSERVABILITY-04", { tool: "bash", surface: "omp", objective });
		const read = () => h.query(OPERATOR, "CF-OBSERVABILITY-04", "rollup", { key: ROLLUP_KEY });
		expect(await read()).toMatchObject({ ok: true, result: { rollups: [{ calls: 2, errors: 1 }] } });
		ledger.push(receipt("c", { offset: -30 }), { ...receipt("a", { offset: -30 }), id: "replayed" });
		expect(await read()).toMatchObject({ ok: true, result: { rollups: [{ calls: 3, errors: 1 }] } });
	});
});

describe("capture audit", () => {
	async function audited() {
		const ledger: SubstrateEvent[] = Array.from({ length: 8 }, (_, i) => receipt(`c${i + 1}`, { seq: i + 1 }));
		ledger.push(event("end", { kind: "session.end", ts: at(60) }));
		const h = testHarness([...CAPTURE_MODULES, dropLedgerModule()], { ledger, now: clock().now, substrate: idleCounts });
		await h.create(OMP, "CF-OBSERVABILITY-05", { sessionId: "s1", watermark: 1, harnessCalls: 10, lastSeq: 10 });
		await h.sweep();
		return { h, ledger };
	}

	test("Given ten calls and eight receipts, when reconciled, then the missing range is listed with a cause.", async () => {
		const { h } = await audited();
		const record = await h.features.get<CaptureData>("CF-OBSERVABILITY-05", "s1:1");
		expect(record?.state).toBe("gapped");
		expect(record?.data.gaps).toEqual([{ sessionId: "s1", fromSeq: 9, toSeq: 10, cause: "unknown" }]);
	});

	test("a surface cannot take over a session by writing one event into it", async () => {
		const ledger = [event("own", { ts: at(-10) }), event("intruder", { writer: "codex", surface: "omp", ts: at(-5) })];
		const h = testHarness(CAPTURE_MODULES, { ledger, now: clock().now });
		const report = { sessionId: "s1", watermark: 1, harnessCalls: 1 };
		expect((await h.create({ ...OMP, surface: "codex" }, "CF-OBSERVABILITY-05", report)).ok).toBe(false);
		expect((await h.create(OMP, "CF-OBSERVABILITY-05", report)).ok).toBe(true);
	});

	test("Given buffered receipts arrive later, when reconciled again, then the gap closes.", async () => {
		const { h, ledger } = await audited();
		ledger.push(receipt("c9", { seq: 9 }), receipt("c10", { seq: 10 }));
		await h.sweep();
		const record = await h.features.get<CaptureData>("CF-OBSERVABILITY-05", "s1:1");
		expect(record?.state).toBe("complete");
		expect(record?.data.gaps).toEqual([]);
	});
});

describe("derived write drops", () => {
	const window = at(0);
	const KEY = `tool-receipts:server:${window}`;

	test("Given a queue overflows, when the process restarts, then the drop record remains.", async () => {
		const time = clock();
		let dropped = 3;
		const h = testHarness([dropLedgerModule()], { now: time.now, substrate: { dataPlaneCounts: () => ({ bankTree: null, toolReceipts: { written: 0, failed: 0, dropped } }) } });
		await h.sweep();
		time.advance(301);
		// The process counter starts again at zero.
		dropped = 0;
		await h.sweep();
		const record = await h.features.get<DropData>("CF-OBSERVABILITY-06", KEY);
		expect(record?.state).toBe("persisted");
		expect(record?.data.count).toBe(3);
	});

	test("Given a backfill runs twice, when it completes, then no duplicate derived rows exist.", async () => {
		const time = clock();
		const rows: string[] = [];
		let failAfter = 1;
		const target = {
			// Appends blindly: only the rebuild itself keeps the rows single.
			insert: async (row: ToolCallReceipt) => {
				if (rows.length >= failAfter) throw new Error("the database is down");
				rows.push(row.receipt_id);
			},
			missing: async (ids: readonly string[]) => ids.filter((id) => !rows.includes(id)),
		};
		const h = testHarness([dropLedgerModule({ target: () => target })], { ledger: [receipt("a"), receipt("b"), receipt("c")], now: time.now, substrate: idleCounts });
		await h.create(OPERATOR, "CF-OBSERVABILITY-06", { queue: "tool-receipts", host: "server", window, reason: "full", count: 3, firstKey: "a", lastKey: "c" });
		time.advance(301);
		await h.sweep();
		await h.act(OPERATOR, "CF-OBSERVABILITY-06", KEY, "backfill");
		expect((await h.act(OPERATOR, "CF-OBSERVABILITY-06", KEY, "fail")).ok).toBe(true);
		failAfter = Number.POSITIVE_INFINITY;
		await h.act(OPERATOR, "CF-OBSERVABILITY-06", KEY, "backfill");
		expect((await h.act(OPERATOR, "CF-OBSERVABILITY-06", KEY, "settle")).ok).toBe(true);
		expect(rows).toHaveLength(3);
		expect(new Set(rows).size).toBe(3);
	});

	test("a window holding more than one ledger page is still rebuilt and settled", async () => {
		const time = clock();
		const rows = new Set<string>();
		const target = {
			insert: async (row: ToolCallReceipt) => {
				rows.add(row.receipt_id);
			},
			missing: async (ids: readonly string[]) => ids.filter((id) => !rows.has(id)),
		};
		const ledger = Array.from({ length: 600 }, (_, i) => receipt(`c${i}`));
		const h = testHarness([dropLedgerModule({ target: () => target })], { ledger, now: time.now, substrate: idleCounts });
		await h.create(OPERATOR, "CF-OBSERVABILITY-06", { queue: "tool-receipts", host: "server", window, reason: "full", count: 600, firstKey: "a", lastKey: "z" });
		time.advance(301);
		await h.sweep();
		await h.act(OPERATOR, "CF-OBSERVABILITY-06", KEY, "backfill");
		expect((await h.act(OPERATOR, "CF-OBSERVABILITY-06", KEY, "settle")).ok).toBe(true);
		expect(rows.size).toBe(600);
	});

	test("a surface that runs no service cannot file a drop", async () => {
		const h = testHarness([dropLedgerModule()], { now: clock().now, substrate: idleCounts });
		expect((await h.create(OMP, "CF-OBSERVABILITY-06", { queue: "tool-receipts", host: "laptop", window, reason: "full", count: 9, firstKey: "a", lastKey: "b" })).ok).toBe(false);
	});

	test("dropped bank retains are replayed from the ledger and settle once the banks hold them", async () => {
		const time = clock();
		// Banks another file provisioned against http://fake are still remembered; this fake has none.
		clearEnsuredBanks();
		const fake = new HindsightFake();
		const bank = new BankSink({ mode: "enforce", config: () => ({ url: "http://fake", apiKey: "test-bearer", bankPrefix: "sub-" }), prefix: "sub-", fetchImpl: fake.fetch });
		const h = testHarness([dropLedgerModule({ bank: () => bank })], { ledger: [receipt("a"), receipt("b")], now: time.now, substrate: idleCounts });
		const key = `bank-retain:server:${window}`;
		await h.create(OPERATOR, "CF-OBSERVABILITY-06", { queue: "bank-retain", host: "server", window, reason: "full", count: 2, firstKey: "a", lastKey: "b" });
		time.advance(301);
		await h.sweep();
		expect((await h.act(OPERATOR, "CF-OBSERVABILITY-06", key, "backfill")).ok).toBe(true);
		expect(fake.retains.length).toBeGreaterThan(0);
		expect((await h.act(OPERATOR, "CF-OBSERVABILITY-06", key, "settle")).ok).toBe(true);
	});
});

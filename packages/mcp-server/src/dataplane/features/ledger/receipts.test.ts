import { describe, expect, test } from "bun:test";
import { HOUR_MS } from "@substrate/ledger";
import { sha256Hex } from "../../../event.ts";
import { captureOf } from "../../receipts.ts";
import { spoolTip } from "../../contracts.ts";
import { REORDER_WINDOW_MS } from "./receipts.ts";
import { OMP, World } from "./testkit.ts";

const capture = { session_id: "s-1", call_id: "c-1", tool: "bash", outcome: "ok", started_at: "2026-12-28T10:00:00.000Z", duration_ms: 3, args_digest: sha256Hex("ls"), args_keys: ["command"] };

describe("CF-LEDGER-01", () => {
	test("Given a tool call, then one event with action tool.receipt joins the session chain with digests only.", async () => {
		const world = new World();
		const harness = world.start(["CF-LEDGER-01"]);
		const before = world.add();
		const made = await harness.create(OMP, "CF-LEDGER-01", capture);
		expect(made.ok).toBe(true);
		const receipts = world.events.filter((event) => captureOf(event) !== null);
		expect(receipts).toHaveLength(1);
		expect(receipts[0]?.prev).toBe(before.hash);
		expect(Object.keys(receipts[0]?.payload ?? {}).sort()).toEqual(["action", "args_digest", "args_keys", "call_id", "duration_ms", "outcome", "started_at", "substrate_writer", "tool"]);
		const records = await harness.features.list("CF-LEDGER-01");
		expect(records.map((record) => record.state)).toEqual(["chained"]);
		expect((await harness.create(OMP, "CF-LEDGER-01", { ...capture, call_id: "c-2", args: { command: "ls" } })).ok).toBe(false);
	});

	test("Given a retried hook delivery, then no second receipt appears.", async () => {
		const world = new World();
		const harness = world.start(["CF-LEDGER-01"]);
		await harness.create(OMP, "CF-LEDGER-01", capture);
		const again = await harness.create(OMP, "CF-LEDGER-01", capture);
		expect(again.ok && again.replayed).toBe(true);
		expect(world.events.filter((event) => captureOf(event) !== null)).toHaveLength(1);
	});

	test("another surface's event with the same call id neither chains the record nor replaces its receipt", async () => {
		const world = new World();
		world.add();
		const forged = world.receipt("c-1", { surface: "claude-code" }, { args_digest: sha256Hex("ls") }, undefined, "claude-code");
		const harness = world.start(["CF-LEDGER-01"]);
		await harness.create(OMP, "CF-LEDGER-01", capture);
		const [record] = await harness.features.list<{ eventId: string }>("CF-LEDGER-01");
		expect(record?.state).toBe("chained");
		expect(record?.data.eventId).not.toBe(forged.id);
		expect(world.events.filter((event) => captureOf(event) !== null)).toHaveLength(2);
	});

	test("a session longer than one ledger page still finds its early receipts", async () => {
		const world = new World();
		world.receipt("c-early", {}, { call_seq: 1 });
		for (let i = 0; i < 600; i++) world.add();
		world.add({ kind: "session.end" });
		const harness = world.start(["CF-LEDGER-15"]);
		await harness.create(OMP, "CF-LEDGER-15", { session_id: "s-1", client_id: "host-a", issued: 1, acknowledged: 0, tip_hash: spoolTip("c-early", sha256Hex("c-early")) });
		expect((await harness.features.list("CF-LEDGER-15"))[0]?.state).toBe("reconciled");
	});

	test("a capture made while the ledger is down is replayed, not lost", async () => {
		const world = new World();
		world.ledgerDown = true;
		const harness = world.start(["CF-LEDGER-01"]);
		expect((await harness.create(OMP, "CF-LEDGER-01", capture)).ok).toBe(true);
		expect((await harness.features.list("CF-LEDGER-01"))[0]?.state).toBe("observed");
		world.ledgerDown = false;
		await harness.sweep();
		expect((await harness.features.list("CF-LEDGER-01"))[0]?.state).toBe("chained");
	});
});

describe("CF-LEDGER-02", () => {
	test("Given receipts 1, 2 and 4, then gap 3 is open.", async () => {
		const world = new World();
		const harness = world.start(["CF-LEDGER-02"]);
		for (const seq of [1, 2, 4]) world.receipt(`c-${seq}`, {}, { call_seq: seq });
		await harness.sweep();
		const gaps = await harness.features.list("CF-LEDGER-02");
		expect(gaps.map((gap) => [gap.state, gap.data])).toEqual([["open", expect.objectContaining({ fromSeq: 3, toSeq: 3 })]]);
		const late = world.receipt("c-3", {}, { call_seq: 3 }, world.now);
		await harness.observe(late);
		expect((await harness.features.list("CF-LEDGER-02"))[0]?.state).toBe("filled");
	});

	test("Given a session ends with a missing sequence, then the gap is declared lost at once without a sweep.", async () => {
		const world = new World();
		const harness = world.start(["CF-LEDGER-02"]);
		world.receipt("c-1", { session_id: "s-end-gap" }, { call_seq: 1 });
		world.receipt("c-3", { session_id: "s-end-gap" }, { call_seq: 3 });
		await harness.observe(world.add({ kind: "session.end", session_id: "s-end-gap" }));
		const gaps = await harness.features.list<{ sessionId: string; fromSeq: number; toSeq: number }>("CF-LEDGER-02");
		expect(gaps.map((gap) => [gap.state, gap.data.sessionId, gap.data.fromSeq, gap.data.toSeq])).toEqual([["confirmed-lost", "s-end-gap", 2, 2]]);
	});

	test("Given out-of-order arrival within the window, then no gap is reported.", async () => {
		const world = new World();
		const harness = world.start(["CF-LEDGER-02"]);
		world.receipt("c-1", {}, { call_seq: 1 });
		await harness.observe(world.receipt("c-3", {}, { call_seq: 3 }, world.now - 10_000));
		expect(await harness.features.list("CF-LEDGER-02")).toEqual([]);
		await harness.observe(world.receipt("c-2", {}, { call_seq: 2 }, world.now));
		world.now += HOUR_MS;
		await harness.sweep();
		expect(await harness.features.list("CF-LEDGER-02")).toEqual([]);
	});

	test("Given the first sweep since process start, then it walks a full day of receipts.", async () => {
		const world = new World();
		const day = 24 * HOUR_MS;
		world.now += 10 * day;
		const since = world.now - day;
		const harness = world.start(["CF-LEDGER-02"]);
		world.receipt("c-1", { session_id: "s-boundary" }, { call_seq: 1 }, since + 1_000);
		world.receipt("c-3", { session_id: "s-boundary" }, { call_seq: 3 }, since);
		world.receipt("c-1", { session_id: "s-before" }, { call_seq: 1 }, since - 2_000);
		world.receipt("c-3", { session_id: "s-before" }, { call_seq: 3 }, since - 1);
		await harness.sweep();
		const gaps = await harness.features.list<{ sessionId: string; fromSeq: number; toSeq: number }>("CF-LEDGER-02");
		expect(gaps.map((gap) => [gap.data.sessionId, gap.data.fromSeq, gap.data.toSeq])).toEqual([["s-boundary", 2, 2]]);
	});

	test("Given a second sweep a minute later, then it walks from the reorder overlap and still sees a maturing gap there.", async () => {
		const world = new World();
		const day = 24 * HOUR_MS;
		world.now += 20 * day;
		const firstStart = world.now;
		const harness = world.start(["CF-LEDGER-02"]);
		world.receipt("c-1", {}, { call_seq: 1 }, firstStart - 200_000);
		world.receipt("c-3", {}, { call_seq: 3 }, firstStart - REORDER_WINDOW_MS / 2);
		await harness.sweep();
		expect(await harness.features.list("CF-LEDGER-02")).toEqual([]);
		world.now += 60_000;
		await harness.sweep();
		const gaps = await harness.features.list<{ sessionId: string; fromSeq: number; toSeq: number }>("CF-LEDGER-02");
		expect(gaps.map((gap) => [gap.state, gap.data.fromSeq, gap.data.toSeq])).toEqual([["open", 2, 2]]);
	});

	test("Given a detect throws mid-sweep, then the next sweep re-walks from the earlier floor.", async () => {
		const world = new World();
		const day = 24 * HOUR_MS;
		world.now += 30 * day;
		const harness = world.start(["CF-LEDGER-02"]);
		const broken = world.receipt("c-boom", { session_id: "s-boom" }, { call_seq: 1 }, world.now - 50_000);
		const payload = broken.payload;
		broken.action = "tool.receipt";
		Object.defineProperty(broken, "payload", {
			configurable: true,
			get() {
				throw new Error("boom");
			},
		});
		world.receipt("c-1", { session_id: "s-old" }, { call_seq: 1 }, world.now - 3 * HOUR_MS);
		world.receipt("c-3", { session_id: "s-old" }, { call_seq: 3 }, world.now - 2 * HOUR_MS);
		await harness.sweep();
		expect(await harness.features.list("CF-LEDGER-02")).toEqual([]);
		Object.defineProperty(broken, "payload", { configurable: true, writable: true, value: payload });
		world.now += 60_000;
		await harness.sweep();
		const gaps = await harness.features.list<{ sessionId: string; fromSeq: number; toSeq: number }>("CF-LEDGER-02");
		expect(gaps.map((gap) => [gap.data.sessionId, gap.data.fromSeq, gap.data.toSeq])).toEqual([["s-old", 2, 2]]);
	});
});

describe("CF-LEDGER-15", () => {
	const manifest = (issued: number, tip: string) => ({ session_id: "s-1", client_id: "host-a", issued, acknowledged: issued - 1, tip_hash: tip });

	test("Given a session ending offline, when the spool replays, then the manifest reconciles.", async () => {
		const world = new World();
		const harness = world.start(["CF-LEDGER-15"]);
		world.receipt("c-1", {}, { call_seq: 1 });
		world.add({ kind: "session.end" });
		await harness.create(OMP, "CF-LEDGER-15", manifest(2, spoolTip("c-2", sha256Hex("c-2"))));
		expect((await harness.features.list("CF-LEDGER-15"))[0]?.state).toBe("short");
		await harness.observe(world.receipt("c-2", {}, { call_seq: 2 }, world.now));
		expect((await harness.features.list("CF-LEDGER-15"))[0]?.state).toBe("reconciled");
	});

	test("Given a tip mismatch at equal counts, then it stays short and is flagged.", async () => {
		const world = new World();
		const harness = world.start(["CF-LEDGER-15"]);
		world.receipt("c-1", {}, { call_seq: 1 });
		world.add({ kind: "session.end" });
		await harness.create(OMP, "CF-LEDGER-15", manifest(1, sha256Hex("another call")));
		await harness.sweep();
		const [record] = await harness.features.list("CF-LEDGER-15");
		expect(record?.state).toBe("short");
		expect(record?.data).toMatchObject({ flag: "tip-mismatch" });
	});
});

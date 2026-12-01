/**
 * `loop-notary`: gate batching of loop transitions and the anchor record.
 *
 * Proved here on a hand-written fixture stream: batches cut at each
 * `verify`/`ship` transition with correct seq ranges (an open tail after
 * the last gate is not a batch); the canonical leaf is the stable
 * pipe-joined string; the batch root is deterministic and independent of
 * leaf order when seqs are equal; tampering one leaf changes the root; and
 * the anchor record carries every field, with `rootHex` matching
 * `gateBatchRoot`. No devnet calls — the module is pure and tests run
 * offline.
 */
import { describe, expect, test } from "bun:test";
import { anchorRecord, batchGateTransitions, canonicalLeaf, gateBatchRoot, type GateBatch, type LoopTransition } from "./loop-notary.ts";

function transition(overrides: Partial<LoopTransition> = {}): LoopTransition {
	return {
		graph_id: "graph-1",
		node_id: "node-1",
		phase: "plan",
		from_state: "ready",
		to_state: "running",
		correlation_id: "run-1",
		actor: "agent-1",
		evidence_refs: ["evidence-1"],
		idempotency_key: "loop:node-1:1",
		wall_ts: "2026-12-01T00:00:00.000Z",
		seq: 1,
		schema_version: "1",
		...overrides,
	};
}

/**
 * Fixture stream: plan, execute, verify (first gate closes at seq 3), then
 * plan, ship (second gate closes at seq 5), then a trailing plan that opens
 * a batch no gate has closed yet.
 */
const FIXTURE: LoopTransition[] = [
	transition({ phase: "plan", seq: 1, from_state: "ready", to_state: "running", idempotency_key: "loop:node-1:1" }),
	transition({ phase: "execute", seq: 2, from_state: "running", to_state: "running", idempotency_key: "loop:node-1:2" }),
	transition({ phase: "verify", seq: 3, from_state: "running", to_state: "verified", idempotency_key: "loop:node-1:3" }),
	transition({ phase: "plan", seq: 4, from_state: "verified", to_state: "running", idempotency_key: "loop:node-1:4" }),
	transition({ phase: "ship", seq: 5, from_state: "running", to_state: "shipped", idempotency_key: "loop:node-1:5" }),
	transition({ phase: "plan", seq: 6, from_state: "shipped", to_state: "running", idempotency_key: "loop:node-1:6" }),
];

describe("canonicalLeaf", () => {
	test("joins the identity fields in canonical order", () => {
		expect(canonicalLeaf(transition({ seq: 7, phase: "verify" }))).toBe(
			"graph-1|node-1|7|verify|ready|running|run-1|loop:node-1:1",
		);
	});
});

describe("batchGateTransitions", () => {
	test("cuts batches at each verify/ship with correct ranges", () => {
		const batches = batchGateTransitions(FIXTURE);
		expect(batches).toHaveLength(2);
		expect(batches[0]).toMatchObject({ graphId: "graph-1", gate: "verify", startSeq: 1, endSeq: 3 });
		expect(batches[1]).toMatchObject({ graphId: "graph-1", gate: "ship", startSeq: 4, endSeq: 5 });
		expect(batches[0]?.records).toEqual(FIXTURE.slice(0, 3).map(canonicalLeaf));
		expect(batches[1]?.records).toEqual(FIXTURE.slice(3, 5).map(canonicalLeaf));
	});

	test("does not return the open tail after the last gate", () => {
		const batches = batchGateTransitions(FIXTURE);
		for (const batch of batches) expect(batch.endSeq).not.toBe(6);
	});

	test("empty input yields no batches", () => {
		expect(batchGateTransitions([])).toEqual([]);
	});

	test("a single gate transition is a single-transition batch", () => {
		const batches = batchGateTransitions([transition({ phase: "verify", seq: 9 })]);
		expect(batches).toEqual([
			{
				graphId: "graph-1",
				gate: "verify",
				startSeq: 9,
				endSeq: 9,
				records: [canonicalLeaf(transition({ phase: "verify", seq: 9 }))],
			},
		]);
	});

	test("is idempotent and does not mutate its input", () => {
		const input = [...FIXTURE];
		const first = batchGateTransitions(input);
		const second = batchGateTransitions(input);
		expect(second).toEqual(first);
		expect(input).toEqual(FIXTURE);
	});
});

describe("gateBatchRoot", () => {
	test("is deterministic: the same input yields the same hex", () => {
		const batch = batchGateTransitions(FIXTURE)[0] as GateBatch;
		const root = gateBatchRoot(batch);
		expect(root).toMatch(/^[0-9a-f]{64}$/);
		expect(gateBatchRoot(batch)).toBe(root);
		expect(gateBatchRoot(batchGateTransitions(FIXTURE)[0] as GateBatch)).toBe(root);
	});

	test("reordered leaves with equal seqs yield the same hex (sorted by seq)", () => {
		const batch = batchGateTransitions(FIXTURE)[0] as GateBatch;
		const reordered = { ...batch, records: [...batch.records].reverse() };
		expect(gateBatchRoot(reordered)).toBe(gateBatchRoot(batch));
	});

	test("tampering one leaf changes the root", () => {
		const batch = batchGateTransitions(FIXTURE)[0] as GateBatch;
		const tampered = { ...batch, records: batch.records.map((record, i) => (i === 1 ? `${record}x` : record)) };
		expect(gateBatchRoot(tampered)).not.toBe(gateBatchRoot(batch));
	});
});

describe("anchorRecord", () => {
	test("carries every field, with rootHex matching gateBatchRoot", () => {
		const batch = batchGateTransitions(FIXTURE)[1] as GateBatch;
		const record = anchorRecord(batch);
		expect(record).toEqual({
			graphId: "graph-1",
			gate: "ship",
			startSeq: 4,
			endSeq: 5,
			rootHex: gateBatchRoot(batch),
		});
		expect(record.rootHex).toMatch(/^[0-9a-f]{64}$/);
	});
});

/**
 * `loop-standby-proofs`: the S1 hermetic standby-proof harness (ADR 0012).
 *
 * Proved here, with injected fakes only (no live stores, no network): a
 * paused firehose under loop workload is counted as not-stored-for-retry
 * with zero throw escape and zero partial apply; degraded recall returns
 * the Hindsight-only pack with the degraded label present and the LightRAG
 * absence named, empty-safe; the health surface with one store down renders
 * a degraded headline naming the store, never a hard failure; and a fake
 * consumer that throws fail-closed aborts the run and is named, with
 * nothing after it run.
 */
import { describe, expect, test } from "bun:test";
import { firehoseRecords, type GreptimeClientLike } from "./loop-firehose.ts";
import type { LoopTransitionEvent } from "./loop-event.ts";
import { proofFirehosePaused, proofHealthSurface, proofRecallDegraded, renderHealthHeadline, runStandbyProofs, type StandbyConsumer } from "./loop-standby-proofs.ts";
import type { MetricWriteResult } from "./greptime.ts";
import type { MetricSampleRow } from "./metrics-history.ts";
import type { RecallSources } from "./loop-recall.ts";

function transition(overrides: Partial<LoopTransitionEvent> = {}): LoopTransitionEvent {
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

/** A transport-refused fake: answers the real client's never-throw shape, nothing stored. */
class RefusedClient implements GreptimeClientLike {
	calls: Array<{ rows: readonly MetricSampleRow[]; ttl: string | undefined }> = [];
	applied = 0;
	constructor(private readonly result: MetricWriteResult) {}
	async recordMetricSamples(rows: readonly MetricSampleRow[], ttl?: string): Promise<MetricWriteResult> {
		this.calls.push({ rows, ttl });
		this.applied += this.result.stored;
		return this.result;
	}
}

/** A throwing fake: the transport refuses by throwing. */
class ThrowingClient implements GreptimeClientLike {
	calls = 0;
	applied = 0;
	async recordMetricSamples(): Promise<MetricWriteResult> {
		this.calls += 1;
		throw new Error("ECONNREFUSED greptime");
	}
}

/** A LightRAG source set whose every call fails: circuit open. */
function lightragDown(): RecallSources {
	const down = (): never => {
		throw new Error("lightrag circuit open");
	};
	return { priorNodes: down, lessons: down, failurePatterns: down };
}

/** A Hindsight source set with one item of each kind. */
function hindsightUp(): RecallSources {
	return {
		priorNodes: () => [
			{ nodeId: "node-2", outcome: "shipped", similarity: 0.9 },
			{ nodeId: "node-3", outcome: "stuck", similarity: 0.5 },
		],
		lessons: () => [{ id: "lesson-1", phase: "plan", text: "keep the diff small" }],
		failurePatterns: () => [{ kind: "code", pattern: "gated write without cutter" }],
	};
}

describe("proofFirehosePaused", () => {
	test("paused firehose under loop workload: verdict ok, buffered-for-retry counted, no throw, no partial apply", async () => {
		const client = new RefusedClient({ stored: 0, drops: { unavailable: 1 } });
		const records = firehoseRecords(transition(), {
			span: { name: "loop.node.execute", durationMs: 42 },
			metric: { name: "loop.node.cost", value: 7 },
			log: { level: "warn" },
		});
		const verdict = await proofFirehosePaused(client, records);
		expect(verdict).toEqual({
			store: "greptime",
			mode: "client-transport-refused",
			ok: true,
			degradedShape: "counted-not-stored-for-retry",
			detail: "transport-refused: 0 stored, 1 buffered-for-retry, 0 partial-apply, no throw escaped",
		});
		expect(client.calls).toHaveLength(1);
		expect(client.applied).toBe(0);
	});

	test("a client that throws transport-refused is contained: still ok, still counted, nothing applied", async () => {
		const client = new ThrowingClient();
		const records = firehoseRecords(transition(), { metric: { name: "loop.node.cost", value: 3 } });
		const verdict = await proofFirehosePaused(client, records);
		expect(verdict.ok).toBe(true);
		expect(verdict.degradedShape).toBe("counted-not-stored-for-retry");
		expect(verdict.detail).toContain("1 buffered-for-retry");
		expect(verdict.detail).toContain("ECONNREFUSED greptime");
		expect(client.applied).toBe(0);
	});
});

describe("proofRecallDegraded", () => {
	test("lightrag-unavailable recall: Hindsight pack returned with degraded label, lightrag absence named", () => {
		const result = proofRecallDegraded({
			graphId: "graph-1",
			nodeId: "node-7",
			phase: "plan",
			kind: "code",
			available: hindsightUp(),
			unavailable: lightragDown(),
		});
		expect(result.degraded).toBe(true);
		expect(result.degradedSources).toEqual(["lightrag"]);
		expect(result.pack?.counts).toEqual({ prior: 2, lessons: 1, patterns: 1 });
		expect(result.pack?.prior[0]?.nodeId).toBe("node-2");
		expect(result.verdict).toEqual({
			store: "lightrag",
			mode: "sources-with-lightrag-unavailable",
			ok: true,
			degradedShape: "hindsight-only-pack-with-degraded-label",
			detail: "hindsight-only pack returned (prior=2, lessons=1, patterns=1); degraded label present; lightrag unavailable named",
		});
	});

	test("empty-safe: empty hindsight sources still yield a well-formed empty degraded pack", () => {
		const empty: RecallSources = { priorNodes: () => [], lessons: () => [], failurePatterns: () => [] };
		const result = proofRecallDegraded({ graphId: "graph-1", nodeId: "node-7", phase: "discuss", kind: "code", available: empty, unavailable: lightragDown() });
		expect(result.verdict.ok).toBe(true);
		expect(result.degraded).toBe(true);
		expect(result.pack?.counts).toEqual({ prior: 0, lessons: 0, patterns: 0 });
	});
});

describe("proofHealthSurface", () => {
	test("one store down renders a degraded headline naming the store, never a hard failure", () => {
		const health = { hindsight: true, lightrag: false, greptime: true };
		expect(renderHealthHeadline(health)).toBe("degraded: lightrag down");
		const verdict = proofHealthSurface(health, "lightrag");
		expect(verdict).toEqual({
			store: "lightrag",
			mode: "store-down",
			ok: true,
			degradedShape: "degraded-headline-naming-store",
			detail: 'headline rendered degraded, naming lightrag: "degraded: lightrag down"',
		});
	});

	test("all stores up renders the healthy headline", () => {
		expect(renderHealthHeadline({ hindsight: true, greptime: true })).toBe("healthy: all stores up");
	});
});

describe("runStandbyProofs abort rule", () => {
	test("a fake consumer that throws fail-closed aborts the run and is named; nothing after it runs", async () => {
		const ran: string[] = [];
		const after: StandbyConsumer = {
			name: "later-consumer",
			store: "hindsight",
			run: () => {
				ran.push("later-consumer");
			},
		};
		const strict: StandbyConsumer = {
			name: "strict-consumer",
			store: "greptime",
			run: () => {
				ran.push("strict-consumer");
				throw new Error("write path refused");
			},
		};
		const result = await runStandbyProofs([async () => proofHealthSurface({ hindsight: true, lightrag: false }, "lightrag")], [strict, after]);
		expect(result.aborted).toBe(true);
		expect(result.abortedBy).toBe("strict-consumer");
		expect(ran).toEqual(["strict-consumer"]);
		expect(result.verdicts).toHaveLength(2);
		expect(result.verdicts[1]).toEqual({
			store: "greptime",
			mode: "consumer",
			ok: false,
			degradedShape: "fail-closed",
			detail: "consumer strict-consumer threw fail-closed: write path refused",
		});
	});

	test("a clean run completes: proofs then consumers, aborted false", async () => {
		const ran: string[] = [];
		const result = await runStandbyProofs([() => proofHealthSurface({ hindsight: true, lightrag: false }, "lightrag")], [
			{
				name: "ok-consumer",
				store: "hindsight",
				run: () => {
					ran.push("ok-consumer");
				},
			},
		]);
		expect(result.aborted).toBe(false);
		expect(result.abortedBy).toBeNull();
		expect(ran).toEqual(["ok-consumer"]);
		expect(result.verdicts.map((verdict) => verdict.ok)).toEqual([true, true]);
	});
});

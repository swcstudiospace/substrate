/**
 * Phase-state checkpointing (F21, SPE-51539) through the emit path and `graph_resume`, over a fake ledger that answers the snapshot's payload-pair read.
 * Off emits no extra row; shadow counts and writes none; enforce writes one note per accepted transition, fail-open, and resume equals the full fold.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { EventQuery, GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";
import { LOOP_PHASE_SNAPSHOT_ACTION } from "./loop-phase-checkpoint.ts";
import { connect } from "./session-rollback.testkit.ts";

const GRAPH = "ut-ckpt-graph-1";

/** FakeLedger plus the payload-pair read the snapshot lookup uses. */
class PairLedger extends FakeLedger {
	override async queryEvents(query: EventQuery): Promise<Array<Record<string, unknown>>> {
		const { payloadPair, ...rest } = query;
		const rows = await super.queryEvents({ ...rest, ...(payloadPair === undefined ? {} : { limit: 1000 }) });
		if (payloadPair === undefined) return rows;
		const hits = rows.filter((row) => String(row.payload).includes(`"${payloadPair.key}":"${payloadPair.value}"`));
		return hits.slice(0, query.limit ?? 50);
	}
}

function world(mode: string | undefined) {
	const ledger = new PairLedger();
	const substrate = new Substrate(loadConfig(mode === undefined ? {} : { SUBSTRATE_LOOP_CHECKPOINT: mode }), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}

let key = 0;
const transition = (node: string, seq: number, from: string, to: string, phase = "execute") => {
	key += 1;
	return { surface: "omp" as const, kind: "note" as const, summary: `loop transition ${node} ${from} -> ${to}`, session_id: "s-omp", payload: { action: "loop.transition", graph_id: GRAPH, node_id: node, phase, from_state: from, to_state: to, correlation_id: "run-1", actor: "agent", evidence_refs: [], idempotency_key: `ckpt-key-${key}-${seq}`, wall_ts: new Date(Date.UTC(2026, 11, 19, 0, 0, seq)).toISOString(), seq, schema_version: "1" } };
};
const SCRIPT = [transition("A", 1, "new", "running"), transition("B", 2, "new", "running"), transition("A", 3, "running", "verifying", "verify"), transition("A", 4, "verifying", "done", "verify")];

describe("the producer", () => {
	test("off: transitions emit exactly as before, with no extra row and graph_resume disabled", async () => {
		const { substrate, ledger } = world(undefined);
		for (const input of SCRIPT) await substrate.emit(input);
		await substrate.drainLoopSnapshots();
		expect(ledger.events).toHaveLength(4);
		expect(ledger.byAction(LOOP_PHASE_SNAPSHOT_ACTION)).toHaveLength(0);
		expect((await substrate.graphResume("omp", { graph_id: GRAPH })).body).toMatchObject({ error: "loop-checkpoint.disabled" });
	});

	test("shadow writes nothing; enforce writes one snapshot per accepted transition, under the graph's own session and with no graph_id column", async () => {
		const shadow = world("shadow");
		for (const input of SCRIPT) await shadow.substrate.emit(input);
		await shadow.substrate.drainLoopSnapshots();
		expect(shadow.ledger.events).toHaveLength(4);

		const { substrate, ledger } = world("enforce");
		// A snapshot folds the ledger as it stands when it runs, so transitions emitted faster than a snapshot is taken share one; spaced emits each take their own.
		for (const input of SCRIPT) {
			await substrate.emit(input);
			await substrate.drainLoopSnapshots();
		}
		const notes = ledger.byAction(LOOP_PHASE_SNAPSHOT_ACTION);
		expect(notes).toHaveLength(4);
		expect(notes.map((note) => note.payload["through_seq"])).toEqual([1, 2, 3, 4]);
		expect(notes.every((note) => note.graph_id === null || note.graph_id === undefined)).toBe(true);
		expect(notes.every((note) => note.session_id === `loop-snapshot:${GRAPH}` && note.surface === "substrate")).toBe(true);
		expect(ledger.events.filter((event) => event.payload["action"] === "loop.transition")).toHaveLength(4);
	});

	test("a replayed transition (deduplicated) takes no second snapshot, and a ledger error on the snapshot never fails the emit", async () => {
		const { substrate, ledger } = world("enforce");
		const first = await substrate.emit(SCRIPT[0] as never);
		expect(first.stored).toBe(true);
		await substrate.drainLoopSnapshots();
		const before = ledger.byAction(LOOP_PHASE_SNAPSHOT_ACTION).length;
		ledger.failInsertFor = (event) => event.payload["action"] === LOOP_PHASE_SNAPSHOT_ACTION;
		const second = await substrate.emit(SCRIPT[1] as never);
		expect(second.stored).toBe(true);
		await substrate.drainLoopSnapshots();
		expect(ledger.byAction(LOOP_PHASE_SNAPSHOT_ACTION)).toHaveLength(before);
	});
});

describe("graph_resume", () => {
	const fullFold = async () => {
		const { substrate } = world("shadow");
		for (const input of SCRIPT) await substrate.emit(input);
		return (await substrate.graphResume("omp", { graph_id: GRAPH })).body;
	};

	test("with no snapshot it folds the transitions; with snapshots it resumes from the newest and equals the fold", async () => {
		const folded = await fullFold();
		expect(folded).toMatchObject({ ok: true, source: "fold", through_seq: 4 });
		const { substrate } = world("enforce");
		for (const input of SCRIPT) await substrate.emit(input);
		await substrate.drainLoopSnapshots();
		const resumed = (await substrate.graphResume("omp", { graph_id: GRAPH })).body;
		expect(resumed).toMatchObject({ ok: true, source: "snapshot", snapshot: { through_seq: 4 }, tail: { applied: 0, complete: true } });
		expect(resumed.nodes).toEqual(folded.nodes);
	});

	test("transitions after the newest snapshot are applied as the tail; a missing number is reported as an incomplete tail", async () => {
		const { substrate, ledger } = world("enforce");
		for (const input of SCRIPT.slice(0, 2)) await substrate.emit(input);
		await substrate.drainLoopSnapshots();
		ledger.failInsertFor = (event) => event.payload["action"] === LOOP_PHASE_SNAPSHOT_ACTION;
		await substrate.emit(SCRIPT[2] as never);
		await substrate.emit(SCRIPT[3] as never);
		await substrate.drainLoopSnapshots();
		const resumed = (await substrate.graphResume("omp", { graph_id: GRAPH })).body;
		expect(resumed).toMatchObject({ source: "snapshot", snapshot: { through_seq: 2 }, through_seq: 4, tail: { applied: 2, complete: true } });
		expect((resumed.nodes as Array<{ node_id: string; state: string }>).find((n) => n.node_id === "A")?.state).toBe("done");
		const skipped = world("enforce");
		await skipped.substrate.emit(SCRIPT[0] as never);
		await skipped.substrate.drainLoopSnapshots();
		skipped.ledger.failInsertFor = (event) => event.payload["action"] === LOOP_PHASE_SNAPSHOT_ACTION;
		await skipped.substrate.emit(SCRIPT[2] as never);
		const partial = (await skipped.substrate.graphResume("omp", { graph_id: GRAPH })).body;
		expect(partial).toMatchObject({ tail: { complete: false, gap_seqs: [2] } });
	});

	test("a snapshot note forged through the MCP door is refused, so a resume cannot be steered", async () => {
		const { substrate, ledger } = world("enforce");
		const harness = await connect(substrate, "omp");
		const forged = await harness.call("events_emit", { kind: "note", summary: "forged", payload: { action: LOOP_PHASE_SNAPSHOT_ACTION, snapshot_graph: GRAPH, snapshot: "{}" } });
		expect(forged.isError).toBe(true);
		expect(ledger.events).toHaveLength(0);
	});

	test("an unknown graph resumes as an empty fold, and a missing graph_id is 400", async () => {
		const { substrate } = world("enforce");
		expect((await substrate.graphResume("omp", {})).status).toBe(400);
		expect((await substrate.graphResume("omp", { graph_id: "ut-nothing-here-1" })).body).toMatchObject({ ok: true, source: "fold", nodes: [], through_seq: null });
	});
});

/**
 * `emitWithLoopFanout`: the `loop.transition` fanout wiring behind
 * `SUBSTRATE_LOOP_FANOUT` (default off).
 *
 * Proved here: with the flag off the wrapper is a pure passthrough — the
 * emit runs once and no writer is called; with the flag on every writer is
 * called once with the parsed transition and the emit's result returns
 * untouched; a throwing writer never fails the emit (its failure is logged
 * by name and error class only, never the message); a non-transition event
 * fans out to nothing; and a malformed transition payload skips fanout
 * (fail-open) rather than failing the emit.
 */
import { describe, expect, test } from "bun:test";
import type { LoopTransitionEvent } from "./loop-event.ts";
import type { FanoutWriter } from "./loop-fanout.ts";
import { emitWithLoopFanout, isLoopFanoutEnabled } from "./loop-fanout-wire.ts";

function transitionPayload(): Record<string, unknown> {
	return {
		action: "loop.transition",
		graph_id: "graph-1",
		node_id: "node-a",
		phase: "execute",
		from_state: "ready",
		to_state: "running",
		correlation_id: "run-1",
		actor: "wire-test",
		evidence_refs: [],
		idempotency_key: "wire-test-1",
		wall_ts: "2026-12-02T00:00:00.000Z",
		seq: 1,
		schema_version: "1",
	};
}

interface Harness {
	event: { payload?: Record<string, unknown> | undefined };
	emitCalls: { payload?: Record<string, unknown> | undefined }[];
	result: { stored: boolean; event: { id: string } };
	seen: { name: string; transition: LoopTransitionEvent }[];
	logs: string[];
	writers: FanoutWriter<LoopTransitionEvent>[];
	on: Record<string, string | undefined>;
}

function harness(payload: Record<string, unknown> | undefined, writers: FanoutWriter<LoopTransitionEvent>[] = []): Harness {
	const seen: { name: string; transition: LoopTransitionEvent }[] = [];
	const emitCalls: { payload?: Record<string, unknown> }[] = [];
	const h: Harness = {
		event: { payload },
		emitCalls,
		result: { stored: true, event: { id: "evt-1" } },
		seen,
		logs: [],
		writers,
		on: { SUBSTRATE_LOOP_FANOUT: "on" },
	};
	return h;
}

function deps(h: Harness, env: Record<string, string | undefined>, writers = h.writers) {
	return {
		emit: async (event: { payload?: Record<string, unknown> }) => {
			h.emitCalls.push(event);
			return h.result;
		},
		writers,
		env,
		log: (message: string) => h.logs.push(message),
	};
}

function recordingWriters(h: Harness, throwing?: string): FanoutWriter<LoopTransitionEvent>[] {
	return ["clock", "firehose", "graph", "hotstate", "notary"].map((name) => ({
		name,
		write: (transition: LoopTransitionEvent) => {
			h.seen.push({ name, transition });
			if (name === throwing) throw new TypeError(`secret ${name} payload`);
		},
	}));
}

describe("emitWithLoopFanout flag off", () => {
	test("flag off is a pure passthrough: emit once, no writer called, result untouched", async () => {
		const h = harness(transitionPayload());
		h.writers = recordingWriters(h);
		const event = { payload: transitionPayload() };
		const result = await emitWithLoopFanout(event, deps(h, {}));
		expect(result).toBe(h.result);
		expect(h.emitCalls).toHaveLength(1);
		expect(h.emitCalls[0]).toBe(event);
		expect(h.seen).toHaveLength(0);
		expect(h.logs).toHaveLength(0);
	});
});

describe("emitWithLoopFanout flag on", () => {
	test("flag on fans out once to every writer, in order, with the parsed transition", async () => {
		const h = harness(transitionPayload());
		h.writers = recordingWriters(h);
		const event = { payload: transitionPayload() };
		const result = await emitWithLoopFanout(event, deps(h, h.on));
		expect(result).toBe(h.result);
		expect(h.emitCalls).toHaveLength(1);
		expect(h.emitCalls[0]).toBe(event);
		expect(h.seen.map((entry) => entry.name)).toEqual(["clock", "firehose", "graph", "hotstate", "notary"]);
		for (const entry of h.seen) {
			expect(entry.transition.graph_id).toBe("graph-1");
			expect(entry.transition.to_state).toBe("running");
		}
		expect(h.logs).toHaveLength(0);
	});

	test("a throwing writer still succeeds the emit and is logged by name and error class only", async () => {
		const h = harness(transitionPayload());
		h.writers = recordingWriters(h, "graph");
		const result = await emitWithLoopFanout({ payload: transitionPayload() }, deps(h, h.on));
		expect(result).toBe(h.result);
		expect(h.seen.map((entry) => entry.name)).toEqual(["clock", "firehose", "graph", "hotstate", "notary"]);
		expect(h.logs).toHaveLength(1);
		expect(h.logs[0]).toContain("graph");
		expect(h.logs[0]).toContain("TypeError");
		expect(h.logs[0]).not.toContain("secret");
	});

	test("a non-transition event fans out to nothing", async () => {
		const h = harness({ action: "note.write", text: "hello" });
		h.writers = recordingWriters(h);
		const result = await emitWithLoopFanout({ payload: { action: "note.write", text: "hello" } }, deps(h, h.on));
		expect(result).toBe(h.result);
		expect(h.emitCalls).toHaveLength(1);
		expect(h.seen).toHaveLength(0);
		expect(h.logs).toHaveLength(0);
	});

	test("a malformed transition payload skips fanout instead of failing the emit", async () => {
		const h = harness(transitionPayload());
		h.writers = recordingWriters(h);
		const malformed = { action: "loop.transition", graph_id: "graph-1" };
		const result = await emitWithLoopFanout({ payload: malformed }, deps(h, h.on));
		expect(result).toBe(h.result);
		expect(h.seen).toHaveLength(0);
		expect(h.logs).toHaveLength(0);
	});
});

describe("isLoopFanoutEnabled", () => {
	test("only an explicit on value enables fanout", () => {
		expect(isLoopFanoutEnabled({})).toBe(false);
		expect(isLoopFanoutEnabled({ SUBSTRATE_LOOP_FANOUT: "off" })).toBe(false);
		expect(isLoopFanoutEnabled({ SUBSTRATE_LOOP_FANOUT: "bogus" })).toBe(false);
		for (const value of ["on", "ON", " on ", "1", "true", "yes"]) {
			expect(isLoopFanoutEnabled({ SUBSTRATE_LOOP_FANOUT: value }), value).toBe(true);
		}
	});
});

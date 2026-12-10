import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { stampCorrelation } from "./event.ts";
import { Substrate } from "./service.ts";
import type { EventInput, SubstrateEvent } from "./types.ts";

const base: EventInput = { surface: "omp", kind: "shell", summary: "ran cargo test", session_id: "sess-1", graph_id: "ut-1" };

describe("stampCorrelation (E30)", () => {
	test("null binding returns the input unchanged", () => {
		const input = { ...base, payload: { tokens: 42 } };
		expect(stampCorrelation(input, null)).toBe(input);
	});

	test("an existing payload correlation_id is never overwritten", () => {
		const input = { ...base, payload: { correlation_id: "run-own", tokens: 42 } };
		expect(stampCorrelation(input, "run-bound")).toBe(input);
		expect(input.payload?.["correlation_id"]).toBe("run-own");
	});

	test("stamps into a copy: payload keys kept, original untouched", () => {
		const payload = { tokens: 42, note: "kept" };
		const input = { ...base, payload };
		const stamped = stampCorrelation(input, "run-bound");
		expect(stamped).not.toBe(input);
		expect(stamped.payload).toEqual({ tokens: 42, note: "kept", correlation_id: "run-bound" });
		expect(payload).toEqual({ tokens: 42, note: "kept" });
		expect(input.payload).toBe(payload);
		// Envelope fields are carried over untouched.
		expect(stamped.surface).toBe(input.surface);
		expect(stamped.kind).toBe(input.kind);
		expect(stamped.graph_id).toBe(input.graph_id);
		expect(stamped.session_id).toBe(input.session_id);
	});

	test("an absent payload gains one carrying only the stamp", () => {
		const stamped = stampCorrelation(base, "run-bound");
		expect(stamped.payload).toEqual({ correlation_id: "run-bound" });
		expect(base.payload).toBeUndefined();
	});

	test("an explicitly undefined correlation_id counts as absent", () => {
		const input = { ...base, payload: { correlation_id: undefined } };
		expect(stampCorrelation(input, "run-bound").payload?.["correlation_id"]).toBe("run-bound");
	});

	test("a non-object payload is left as given, never scrambled by a spread", () => {
		const input = { ...base, payload: ["not", "an", "object"] as unknown as Record<string, unknown> };
		expect(stampCorrelation(input, "run-bound")).toBe(input);
	});
});

describe("emit correlation stamping (E30 wiring)", () => {
	/** A ledger stub that records each stored event, as service.test.ts's emit harness does. */
	function ledger() {
		const written: SubstrateEvent[] = [];
		return {
			written,
			greptime: {
				ensureAppendMode: async () => true,
				lastHash: async () => null,
				insertEvent: async (event: SubstrateEvent) => {
					written.push(event);
				},
			},
		};
	}

	/** A fake index answering correlationForGraph, recording each graph it was asked for. */
	function fakeIndex(binding: string | null | Error) {
		const asked: string[] = [];
		return {
			asked,
			index: {
				correlationForGraph: async (graphId: string) => {
					asked.push(graphId);
					if (binding instanceof Error) throw binding;
					return binding;
				},
			},
		};
	}

	function substrateWith(index: unknown, greptime: unknown) {
		// As service.test.ts does for every fake-index construction: the steering seam answers liveSessions itself,
		// so the ctor never asks the correlation-only fake index for it.
		return new Substrate(loadConfig({}), { index: index as never, greptime: greptime as never, steering: { history: null, liveSessions: null } });
	}

	test("a graph-bound event inherits the Graph's newest binding in its payload", async () => {
		const { written, greptime } = ledger();
		const { asked, index } = fakeIndex("run-bound");
		const input = { ...base, payload: { tokens: 42 } };
		const result = await substrateWith(index, greptime).emit(input);

		expect(result.stored).toBe(true);
		expect(asked).toEqual(["ut-1"]);
		expect(written[0]?.payload).toEqual({ tokens: 42, correlation_id: "run-bound" });
		// The caller's input is never mutated.
		expect(input.payload).toEqual({ tokens: 42 });
	});

	test("no binding leaves the payload exactly as submitted", async () => {
		const { written, greptime } = ledger();
		const { index } = fakeIndex(null);
		await substrateWith(index, greptime).emit({ ...base, payload: { tokens: 42 } });
		expect(written[0]?.payload).toEqual({ tokens: 42 });
	});

	test("an existing payload correlation_id skips the lookup entirely", async () => {
		const { written, greptime } = ledger();
		const { asked, index } = fakeIndex("run-bound");
		await substrateWith(index, greptime).emit({ ...base, payload: { correlation_id: "run-own" } });
		expect(asked).toEqual([]);
		expect(written[0]?.payload).toEqual({ correlation_id: "run-own" });
	});

	test("graph-less and empty-graph events never look up a binding", async () => {
		const { written, greptime } = ledger();
		const { asked, index } = fakeIndex("run-bound");
		const substrate = substrateWith(index, greptime);
		await substrate.emit({ surface: "omp", kind: "shell", summary: "no graph" });
		await substrate.emit({ ...base, graph_id: "" });
		expect(asked).toEqual([]);
		expect(written[0]?.payload).toEqual({});
		expect(written[1]?.payload).toEqual({});
	});

	test("a failed lookup is skipped: the event still stores, unstamped", async () => {
		const { written, greptime } = ledger();
		const { index } = fakeIndex(new Error("postgres blipped"));
		const result = await substrateWith(index, greptime).emit({ ...base, payload: { tokens: 42 } });
		expect(result.stored).toBe(true);
		expect(written[0]?.payload).toEqual({ tokens: 42 });
	});

	test("without an index the emit is unchanged", async () => {
		const { written, greptime } = ledger();
		const result = await substrateWith(null, greptime).emit({ ...base, payload: { tokens: 42 } });
		expect(result.stored).toBe(true);
		expect(written[0]?.payload).toEqual({ tokens: 42 });
	});
});

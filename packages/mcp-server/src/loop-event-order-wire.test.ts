/**
 * `orderEventsGated`: the seq-ordering wire behind
 * `SUBSTRATE_LOOP_EVENTORDER` (default off).
 *
 * Proved here: with the flag off the input passes through in input order
 * and no orderer is ever built — an invalid `windowSize` that would make
 * `createEventOrderer` throw is never reached; with the flag on,
 * out-of-order input comes out in seq order, a seq beyond the window
 * dead-letters, and the still-buffered remainder dead-letters at flush;
 * an orderer throw fails open with the original input and the error's
 * class name only.
 */
import { describe, expect, test } from "bun:test";
import { isLoopEventOrderEnabled, orderEventsGated } from "./loop-event-order-wire.ts";
import type { SequencedEvent } from "./loop-event-order.ts";

const on: Record<string, string | undefined> = { SUBSTRATE_LOOP_EVENTORDER: "on" };

function events(seqs: number[]): SequencedEvent[] {
	return seqs.map((seq) => ({ seq }));
}

describe("orderEventsGated flag off", () => {
	test("flag off preserves input order and never builds the orderer", () => {
		const input = events([2, 0, 1]);
		// An invalid window makes createEventOrderer throw; with the flag off
		// the call never reaches it, which proves no orderer was created.
		const result = orderEventsGated(input, { env: {}, windowSize: -1 });
		expect(result.ordered.map((event) => event.seq)).toEqual([2, 0, 1]);
		expect(result.deadLettered).toEqual([]);
		expect(result.error).toBeUndefined();
	});

	test("unset env is off: input passes through untouched", () => {
		const input = events([5, 3, 4]);
		const result = orderEventsGated(input, { env: {} });
		expect(result.ordered.map((event) => event.seq)).toEqual([5, 3, 4]);
		expect(result.deadLettered).toEqual([]);
	});
});

describe("orderEventsGated flag on", () => {
	test("flag on returns out-of-order input in seq order", () => {
		const result = orderEventsGated(events([2, 1, 0]), { env: on });
		expect(result.ordered.map((event) => event.seq)).toEqual([0, 1, 2]);
		expect(result.deadLettered).toEqual([]);
		expect(result.error).toBeUndefined();
	});

	test("a seq beyond the window dead-letters and never blocks", () => {
		const result = orderEventsGated(events([0, 4, 1]), { env: on, windowSize: 2 });
		expect(result.ordered.map((event) => event.seq)).toEqual([0, 1]);
		expect(result.deadLettered).toEqual([4]);
	});

	test("seqs still buffered at the end dead-letter at flush", () => {
		const result = orderEventsGated(events([1]), { env: on });
		expect(result.ordered).toEqual([]);
		expect(result.deadLettered).toEqual([1]);
	});
});

describe("orderEventsGated fail-open", () => {
	test("an orderer throw passes the input through with the error name only", () => {
		const input: SequencedEvent[] = [{ seq: 0 }, { seq: 1.5 }];
		const result = orderEventsGated(input, { env: on });
		expect(result.ordered.map((event) => event.seq)).toEqual([0, 1.5]);
		expect(result.deadLettered).toEqual([]);
		expect(result.error).toBe("RangeError");
	});

	test("an invalid window fails open with the error name", () => {
		const input = events([2, 0, 1]);
		const result = orderEventsGated(input, { env: on, windowSize: -1 });
		expect(result.ordered.map((event) => event.seq)).toEqual([2, 0, 1]);
		expect(result.deadLettered).toEqual([]);
		expect(result.error).toBe("RangeError");
	});
});

describe("isLoopEventOrderEnabled", () => {
	test("matches config.ts toggleOn: 1/true/yes/on in any case, trimmed, is on", () => {
		for (const value of ["1", "true", "TRUE", "yes", "on", " On "]) {
			expect(isLoopEventOrderEnabled({ SUBSTRATE_LOOP_EVENTORDER: value })).toBe(true);
		}
	});

	test("anything else, unset included, is off", () => {
		for (const value of ["off", "0", "no", "false", "", "enabled"]) {
			expect(isLoopEventOrderEnabled({ SUBSTRATE_LOOP_EVENTORDER: value })).toBe(false);
		}
		expect(isLoopEventOrderEnabled({})).toBe(false);
	});

	test("defaults to process.env", () => {
		const previous = process.env.SUBSTRATE_LOOP_EVENTORDER;
		try {
			process.env.SUBSTRATE_LOOP_EVENTORDER = "on";
			expect(isLoopEventOrderEnabled()).toBe(true);
			expect(orderEventsGated(events([1, 0])).ordered.map((event) => event.seq)).toEqual([0, 1]);
		} finally {
			if (previous === undefined) delete process.env.SUBSTRATE_LOOP_EVENTORDER;
			else process.env.SUBSTRATE_LOOP_EVENTORDER = previous;
		}
	});
});

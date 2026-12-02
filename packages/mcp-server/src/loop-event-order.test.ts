/**
 * loop-event-order: gap-aware seq ordering. Pinned here: in-order streams
 * apply every seq; out-of-order seqs buffer and then drain in order once the
 * gap fills; a seq more than `windowSize` ahead of `nextExpected` is
 * dead-lettered and never blocks; duplicate pushes are idempotent no-ops;
 * `flush` dead-letters everything still buffered.
 */
import { describe, expect, test } from "bun:test";
import { createEventOrderer, DEFAULT_WINDOW_SIZE } from "./loop-event-order.ts";

describe("createEventOrderer", () => {
	test("in-order applies all", () => {
		const orderer = createEventOrderer();
		expect(orderer.nextExpected()).toBe(0);
		expect(orderer.push({ seq: 0 })).toEqual({ applied: [0], buffered: [], deadLettered: [] });
		expect(orderer.push({ seq: 1 })).toEqual({ applied: [1], buffered: [], deadLettered: [] });
		expect(orderer.push({ seq: 2 })).toEqual({ applied: [2], buffered: [], deadLettered: [] });
		expect(orderer.nextExpected()).toBe(3);
		expect(orderer.bufferedSeqs()).toEqual([]);
	});

	test("out-of-order buffers then applies in order", () => {
		const orderer = createEventOrderer();
		expect(orderer.push({ seq: 2 })).toEqual({ applied: [], buffered: [2], deadLettered: [] });
		expect(orderer.push({ seq: 1 })).toEqual({ applied: [], buffered: [1], deadLettered: [] });
		expect(orderer.bufferedSeqs()).toEqual([1, 2]);
		expect(orderer.push({ seq: 0 })).toEqual({ applied: [0, 1, 2], buffered: [], deadLettered: [] });
		expect(orderer.bufferedSeqs()).toEqual([]);
		expect(orderer.nextExpected()).toBe(3);
	});

	test("gap beyond window dead-letters", () => {
		const orderer = createEventOrderer(2);
		expect(orderer.push({ seq: 0 })).toEqual({ applied: [0], buffered: [], deadLettered: [] });
		// nextExpected is 1; seq 4 is 3 ahead, past window 2.
		expect(orderer.push({ seq: 4 })).toEqual({ applied: [], buffered: [], deadLettered: [4] });
		expect(orderer.bufferedSeqs()).toEqual([]);
		expect(orderer.nextExpected()).toBe(1);
		// The dead-lettered seq never blocked: the gap still applies in order.
		expect(orderer.push({ seq: 1 })).toEqual({ applied: [1], buffered: [], deadLettered: [] });
	});

	test("seq exactly window ahead buffers; one past dead-letters", () => {
		const orderer = createEventOrderer(2);
		// nextExpected is 0; seq 2 - 0 == window, still buffered.
		expect(orderer.push({ seq: 2 })).toEqual({ applied: [], buffered: [2], deadLettered: [] });
		// seq 3 - 0 > window, dead-lettered.
		expect(orderer.push({ seq: 3 })).toEqual({ applied: [], buffered: [], deadLettered: [3] });
		expect(orderer.bufferedSeqs()).toEqual([2]);
	});

	test("duplicates of applied seqs are ignored", () => {
		const orderer = createEventOrderer();
		expect(orderer.push({ seq: 0 })).toEqual({ applied: [0], buffered: [], deadLettered: [] });
		expect(orderer.push({ seq: 0 })).toEqual({ applied: [], buffered: [], deadLettered: [] });
		expect(orderer.push({ seq: 1 })).toEqual({ applied: [1], buffered: [], deadLettered: [] });
		expect(orderer.push({ seq: 0 })).toEqual({ applied: [], buffered: [], deadLettered: [] });
		expect(orderer.nextExpected()).toBe(2);
	});

	test("duplicate of a buffered seq is ignored", () => {
		const orderer = createEventOrderer();
		expect(orderer.push({ seq: 1 })).toEqual({ applied: [], buffered: [1], deadLettered: [] });
		expect(orderer.push({ seq: 1 })).toEqual({ applied: [], buffered: [], deadLettered: [] });
		expect(orderer.bufferedSeqs()).toEqual([1]);
		expect(orderer.push({ seq: 0 })).toEqual({ applied: [0, 1], buffered: [], deadLettered: [] });
	});

	test("flush dead-letters remainder", () => {
		const orderer = createEventOrderer();
		expect(orderer.push({ seq: 1 })).toEqual({ applied: [], buffered: [1], deadLettered: [] });
		expect(orderer.push({ seq: 3 })).toEqual({ applied: [], buffered: [3], deadLettered: [] });
		expect(orderer.flush()).toEqual({ applied: [], buffered: [], deadLettered: [1, 3] });
		expect(orderer.bufferedSeqs()).toEqual([]);
		expect(orderer.nextExpected()).toBe(0);
		expect(orderer.flush()).toEqual({ applied: [], buffered: [], deadLettered: [] });
	});

	test("flush on an empty buffer dead-letters nothing", () => {
		const orderer = createEventOrderer();
		expect(orderer.flush()).toEqual({ applied: [], buffered: [], deadLettered: [] });
		expect(orderer.push({ seq: 0 })).toEqual({ applied: [0], buffered: [], deadLettered: [] });
		expect(orderer.flush()).toEqual({ applied: [], buffered: [], deadLettered: [] });
	});

	test("default window is DEFAULT_WINDOW_SIZE", () => {
		const orderer = createEventOrderer();
		expect(orderer.windowSize()).toBe(DEFAULT_WINDOW_SIZE);
		// seq DEFAULT_WINDOW_SIZE - 0 == window: buffered.
		expect(orderer.push({ seq: DEFAULT_WINDOW_SIZE })).toEqual({ applied: [], buffered: [DEFAULT_WINDOW_SIZE], deadLettered: [] });
		// seq DEFAULT_WINDOW_SIZE + 1 - 0 > window: dead-lettered.
		expect(orderer.push({ seq: DEFAULT_WINDOW_SIZE + 1 })).toEqual({ applied: [], buffered: [], deadLettered: [DEFAULT_WINDOW_SIZE + 1] });
	});
});

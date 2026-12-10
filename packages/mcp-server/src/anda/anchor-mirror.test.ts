/**
 * E26: the pure guard and memory builder behind the anchor batch's Anda episodic mirror.
 * Deterministic, no service harness: what the builder accepts, what it refuses, and that
 * its text always fits the formation outbox's own cap.
 */
import { describe, expect, test } from "bun:test";
import { anchorFormationMemory } from "./anchor-mirror.ts";
import { createFormationOutbox } from "./formation.ts";

const PERIOD = "2026-12-10T00:00:00.000Z";

function anchorEvent(payload: Record<string, unknown> = {}): {
	surface: string;
	kind: string;
	payload: Record<string, unknown>;
} {
	return {
		surface: "substrate",
		kind: "note",
		payload: {
			action: "anchor",
			runtime: "anchor",
			period_start: PERIOD,
			period_end: "2026-12-10T01:00:00.000Z",
			root: "abc123",
			event_count: 7,
			tx_sig: "sigXYZ",
			cluster: "devnet",
			adopted: true,
			...payload,
		},
	};
}

describe("anchorFormationMemory", () => {
	test("an anchor note builds one accepted memory keyed by its period", () => {
		expect(anchorFormationMemory(anchorEvent())).toEqual({
			id: `anchor:${PERIOD}`,
			surface: "substrate",
			text: "anchored hour 2026-12-10T00: 7 events, root abc123, tx sigXYZ (devnet)",
			accepted: true,
		});
	});

	test("anything that is not the anchor runtime's substrate note is refused", () => {
		expect(anchorFormationMemory({ ...anchorEvent(), surface: "muse" })).toBeNull();
		expect(anchorFormationMemory({ ...anchorEvent(), kind: "warning" })).toBeNull();
		expect(anchorFormationMemory(anchorEvent({ action: "docs.ingest" }))).toBeNull();
		expect(anchorFormationMemory(anchorEvent({ runtime: "dispatcher" }))).toBeNull();
		expect(anchorFormationMemory(anchorEvent({ root: 42 }))).toBeNull();
		expect(anchorFormationMemory(anchorEvent({ period_start: 123 }))).toBeNull();
	});

	test("a missing event_count or tx_sig reads as '?', never 'undefined'", () => {
		const memory = anchorFormationMemory(anchorEvent({ event_count: undefined, tx_sig: undefined }));
		expect(memory?.text).toBe("anchored hour 2026-12-10T00: ? events, root abc123, tx ? (devnet)");
	});

	test("an oversize root is truncated so the outbox takes the memory", () => {
		const memory = anchorFormationMemory(anchorEvent({ root: "r".repeat(9_000) }));
		expect(memory).not.toBeNull();
		expect(memory?.text.length).toBeLessThanOrEqual(8_000);
		expect(createFormationOutbox().enqueue(memory as NonNullable<typeof memory>).status).toBe("queued");
	});
});

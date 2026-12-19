import { describe, expect, test } from "bun:test";
import { decideFence, fenceStamp, parseFenceMode, parsePresented } from "./lease-fence.ts";
import type { LeaseSnapshot } from "./lease.ts";

const NOW = Date.parse("2026-12-19T12:00:00.000Z");
const held = (over: Partial<LeaseSnapshot> = {}): LeaseSnapshot => ({ lease_id: "lease-1", surface: "omp", session_id: "s-1", claimed_at: "2026-12-19T11:50:00.000Z", heartbeat_at: "2026-12-19T11:59:00.000Z", expires_at: "2026-12-19T12:05:00.000Z", epoch: 4, ...over });
const writer = { surface: "omp" as const, session_id: "s-1" };

describe("mode and input", () => {
	test("off unless shadow or enforce; a presented fence needs a non-negative integer epoch and an optional string lease id", () => {
		expect(["", "on", " SHADOW", "Enforce"].map(parseFenceMode)).toEqual(["off", "off", "shadow", "enforce"]);
		expect(parsePresented({ epoch: 4 })).toEqual({ epoch: 4 });
		expect(parsePresented({ epoch: 0, lease_id: "x" })).toEqual({ epoch: 0, lease_id: "x" });
		for (const bad of [undefined, {}, { epoch: -1 }, { epoch: 1.5 }, { epoch: "4" }, { epoch: 4, lease_id: "" }, { epoch: 4, lease_id: 3 }]) expect(parsePresented(bad as never)).toBeNull();
	});
});

describe("decideFence", () => {
	test("the holder with the epoch it was granted passes, and learns how long the lease has", () => {
		expect(decideFence(held(), { epoch: 4 }, writer, NOW)).toEqual({ ok: true, epoch: 4, holder: { surface: "omp", session_id: "s-1" }, expires_in_seconds: 300 });
		expect(decideFence(held(), { epoch: 4, lease_id: "lease-1" }, writer, NOW).ok).toBe(true);
	});
	test("an epoch one behind after the node was claimed again is stale, even for the same session", () => {
		expect(decideFence(held({ epoch: 5 }), { epoch: 4 }, writer, NOW)).toMatchObject({ ok: false, reason: "epoch-stale", epoch: 5 });
	});
	test("a released or reaped node is unheld; a lapsed lease that nobody replaced is expired", () => {
		expect(decideFence(held({ lease_id: null, surface: null, session_id: null }), { epoch: 4 }, writer, NOW)).toMatchObject({ reason: "unheld", holder: null });
		expect(decideFence(held({ expires_at: "2026-12-19T11:59:59.000Z" }), { epoch: 4 }, writer, NOW)).toMatchObject({ reason: "expired" });
	});
	test("identity is decided before epoch or lease id: another surface is not-holder whatever it presents; a different session of the same surface is lost", () => {
		expect(decideFence(held(), { epoch: 99, lease_id: "wrong" }, { surface: "muse", session_id: "s-1" }, NOW)).toMatchObject({ reason: "not-holder" });
		expect(decideFence(held(), { epoch: 4 }, { surface: "omp", session_id: "s-2" }, NOW)).toMatchObject({ reason: "lost" });
		expect(decideFence(held(), { epoch: 4, lease_id: "lease-other" }, writer, NOW)).toMatchObject({ reason: "lost" });
	});
	test("no session to compare is refused; an anonymous local caller is never a stranger", () => {
		expect(decideFence(held(), { epoch: 4 }, { surface: "omp", session_id: null }, NOW)).toMatchObject({ reason: "session-required" });
		expect(decideFence(held(), { epoch: 4 }, { surface: null, session_id: "s-1" }, NOW).ok).toBe(true);
	});
	test("the verdict and the stamp never carry a lease id", () => {
		const verdict = decideFence(held(), { epoch: 4, lease_id: "lease-1" }, writer, NOW);
		expect(JSON.stringify(verdict)).not.toContain("lease-1");
		expect(fenceStamp({ epoch: 4, lease_id: "lease-1" }, verdict)).toEqual({ epoch: 4, verdict: "current" });
		expect(fenceStamp({ epoch: 3 }, decideFence(held(), { epoch: 3 }, writer, NOW))).toEqual({ epoch: 3, verdict: "epoch-stale" });
	});
});

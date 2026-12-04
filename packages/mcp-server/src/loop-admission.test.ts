/**
 * `loop-admission`: loop write-path admission under host pressure.
 *
 * Proved here: normal pressure allows every operation; high pressure allows
 * `record` (transitions recorded) but turns `recall`/`anchor` record-only with
 * recall and anchor paused; mode `off` allows everything with nothing paused;
 * mode `shadow` allows everything but marks `shadow: true`; and the pressure
 * thresholds treat boundary values (10% disk free, load 8) as normal.
 */
import { describe, expect, test } from "bun:test";
import {
	HOST_PRESSURE_DISK_FREE_PCT_THRESHOLD,
	HOST_PRESSURE_LOAD_AVG_THRESHOLD,
	hostPressure,
	laneLeaseFence,
	loopAdmission,
	recordOnlyReason,
} from "./loop-admission.ts";
import { NO_LEASE, type LeaseSnapshot } from "./lease.ts";

describe("loopAdmission", () => {
	test("normal pressure allows record, recall and anchor", () => {
		for (const operation of ["record", "recall", "anchor"] as const) {
			expect(loopAdmission({ pressure: "normal", operation, mode: "enforce" })).toEqual({
				decision: "allow",
				pauseRecall: false,
				pauseAnchor: false,
			});
		}
	});

	test("high pressure allows record so transitions are still recorded", () => {
		expect(loopAdmission({ pressure: "high", operation: "record", mode: "enforce" })).toEqual({
			decision: "allow",
			pauseRecall: true,
			pauseAnchor: true,
		});
	});

	test("high pressure turns recall record-only and pauses recall and anchor", () => {
		expect(loopAdmission({ pressure: "high", operation: "recall", mode: "enforce" })).toEqual({
			decision: "record-only",
			pauseRecall: true,
			pauseAnchor: true,
		});
	});

	test("high pressure turns anchor record-only and pauses recall and anchor", () => {
		expect(loopAdmission({ pressure: "high", operation: "anchor", mode: "enforce" })).toEqual({
			decision: "record-only",
			pauseRecall: true,
			pauseAnchor: true,
		});
	});

	test("mode off allows everything, even under high pressure", () => {
		for (const pressure of ["normal", "high"] as const) {
			for (const operation of ["record", "recall", "anchor"] as const) {
				expect(loopAdmission({ pressure, operation, mode: "off" })).toEqual({
					decision: "allow",
					pauseRecall: false,
					pauseAnchor: false,
				});
			}
		}
	});

	test("mode shadow allows everything but marks shadow:true", () => {
		expect(loopAdmission({ pressure: "high", operation: "recall", mode: "shadow" })).toEqual({
			decision: "allow",
			pauseRecall: true,
			pauseAnchor: true,
			shadow: true,
		});
		expect(loopAdmission({ pressure: "high", operation: "anchor", mode: "shadow" })).toEqual({
			decision: "allow",
			pauseRecall: true,
			pauseAnchor: true,
			shadow: true,
		});
		expect(loopAdmission({ pressure: "normal", operation: "record", mode: "shadow" })).toEqual({
			decision: "allow",
			pauseRecall: false,
			pauseAnchor: false,
			shadow: true,
		});
	});
});

describe("recordOnlyReason", () => {
	test("names the paused operation under high pressure", () => {
		expect(recordOnlyReason("high", "recall")).toBe(
			"high host pressure: recall is paused (record-only); transitions are still recorded",
		);
		expect(recordOnlyReason("high", "anchor")).toBe(
			"high host pressure: anchor is paused (record-only); transitions are still recorded",
		);
	});

	test("says record continues under high pressure and all operations under normal", () => {
		expect(recordOnlyReason("high", "record")).toBe(
			"high host pressure: record continues; transitions are still recorded",
		);
		for (const operation of ["record", "recall", "anchor"] as const) {
			expect(recordOnlyReason("normal", operation)).toBe(
				"normal host pressure: no record-only degradation",
			);
		}
	});
});

describe("hostPressure", () => {
	test("boundary values are normal: 10% disk free and load 8", () => {
		expect(HOST_PRESSURE_DISK_FREE_PCT_THRESHOLD).toBe(10);
		expect(HOST_PRESSURE_LOAD_AVG_THRESHOLD).toBe(8);
		expect(hostPressure({ diskFreePct: 10, loadAvg: 8 })).toBe("normal");
		expect(hostPressure({ diskFreePct: 100, loadAvg: 0 })).toBe("normal");
	});

	test("just past the boundary is high", () => {
		expect(hostPressure({ diskFreePct: 9.9, loadAvg: 8 })).toBe("high");
		expect(hostPressure({ diskFreePct: 10, loadAvg: 8.1 })).toBe("high");
	});

	test("either signal alone can raise high pressure", () => {
		expect(hostPressure({ diskFreePct: 0, loadAvg: 0 })).toBe("high");
		expect(hostPressure({ diskFreePct: 100, loadAvg: 9 })).toBe("high");
	});
});

describe("laneLeaseFence (S4 lane checkpoint grant, fenced)", () => {
	const now = Date.parse("2026-12-04T00:00:00Z");
	const holder = { surface: "omp" as const, session_id: "sess-lane-1" };
	const leaseId = "lse_0123456789abcdef0123456789abcdef";

	function heldLease(overrides: Partial<LeaseSnapshot> = {}): LeaseSnapshot {
		return {
			lease_id: leaseId,
			surface: "omp",
			session_id: "sess-lane-1",
			claimed_at: new Date(now - 60_000).toISOString(),
			heartbeat_at: new Date(now - 60_000).toISOString(),
			expires_at: new Date(now + 900_000).toISOString(),
			epoch: 1,
			...overrides,
		};
	}

	test("in-lease checkpoint lands with the lease id in the ledger note", () => {
		const decision = laneLeaseFence({ action: "session_checkpoint", holder, presentedLeaseId: leaseId, lease: heldLease(), now });
		expect(decision.ok).toBe(true);
		if (decision.ok) {
			expect(decision.lease_id).toBe(leaseId);
			expect(decision.ledgerNote).toEqual({ lease_id: leaseId });
		}
	});

	test("in-lease checkpoint_verify lands with the lease id in the ledger note", () => {
		const decision = laneLeaseFence({ action: "checkpoint_verify", holder, presentedLeaseId: leaseId, lease: heldLease(), now });
		expect(decision.ok).toBe(true);
		if (decision.ok) expect(decision.ledgerNote.lease_id).toBe(leaseId);
	});

	test("stale-lease checkpoint is refused typed with lease id and reason", () => {
		const decision = laneLeaseFence({
			action: "session_checkpoint",
			holder,
			presentedLeaseId: leaseId,
			lease: heldLease({ expires_at: new Date(now - 1_000).toISOString() }),
			now,
		});
		expect(decision.ok).toBe(false);
		if (!decision.ok) {
			expect(decision.refusal.kind).toBe("stale-lease");
			expect(decision.refusal.action).toBe("session_checkpoint");
			expect(decision.refusal.lease_id).toBe(leaseId);
			expect(decision.refusal.reason).toBe("expired");
		}
	});

	test("holder-mismatch checkpoint is refused typed with lease id and reason", () => {
		const decision = laneLeaseFence({
			action: "checkpoint_verify",
			holder: { surface: "omp", session_id: "sess-other" },
			presentedLeaseId: leaseId,
			lease: heldLease(),
			now,
		});
		expect(decision.ok).toBe(false);
		if (!decision.ok) {
			expect(decision.refusal.kind).toBe("stale-lease");
			expect(decision.refusal.lease_id).toBe(leaseId);
			expect(decision.refusal.reason).toBe("holder-mismatch");
		}
	});

	test("unheld checkpoint is refused typed", () => {
		const decision = laneLeaseFence({ action: "session_checkpoint", holder, presentedLeaseId: leaseId, lease: NO_LEASE, now });
		expect(decision.ok).toBe(false);
		if (!decision.ok) {
			expect(decision.refusal.kind).toBe("stale-lease");
			expect(decision.refusal.reason).toBe("unheld");
		}
	});

	test("lane rollback attempt is refused at the server typed, naming action and controller-only policy", () => {
		const decision = laneLeaseFence({ action: "session_rollback", holder, presentedLeaseId: leaseId, lease: heldLease(), now });
		expect(decision.ok).toBe(false);
		if (!decision.ok) {
			expect(decision.refusal.kind).toBe("rollback-controller-only");
			expect(decision.refusal.action).toBe("session_rollback");
			expect(decision.refusal.reason).toContain("session_rollback");
			expect(decision.refusal.policy).toContain("controller");
		}
	});
});

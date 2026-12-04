/**
 * `loop-steering`: steering directives as loop citizens. Pinned here: a
 * node directive two phases away is not delivered early and delivers at
 * its addressed phase; an expired-undelivered directive surfaces an
 * explicit expired finding naming graph/node/age; a duplicate id is a
 * typed refusal; acknowledge/apply are legal-only with typed refusals.
 * Pure: `nowMs` is injected everywhere, no store I/O.
 */
import { describe, expect, test } from "bun:test";
import {
	acknowledgeDirective,
	applyDirective,
	issueDirective,
	sweepExpired,
	tryDeliver,
	type SteeringDirective,
} from "./loop-steering.ts";

const NOW = 1_800_000_000_000;

function issue(overrides: Partial<Parameters<typeof issueDirective>[1]> = {}, nowMs = NOW) {
	const result = issueDirective(
		[],
		{
			id: "dir-1",
			text: "Run the verify gate",
			target: { graphId: "graph-1", nodeId: "node-1" },
			expiresAtMs: NOW + 60_000,
			...overrides,
		},
		nowMs,
	);
	if (result.type !== "issued") throw new Error(`expected issued, got ${JSON.stringify(result.reason)}`);
	return result;
}

describe("issueDirective", () => {
	test("issues a directive recorded as a ledger note and a loop event", () => {
		const result = issue();
		expect(result.directive.status).toBe("issued");
		expect(result.directive.issuedAtMs).toBe(NOW);
		expect(result.ledgerNote).toMatchObject({ kind: "steering-directive", directiveId: "dir-1", graphId: "graph-1", nodeId: "node-1" });
		expect(result.loopEvent).toMatchObject({ action: "loop.steering-directive", graphId: "graph-1", status: "issued" });
	});

	test("duplicate directive id is refused typed", () => {
		const first = issue();
		const second = issueDirective(
			[first.directive],
			{ id: "dir-1", text: "again", target: { graphId: "graph-1" }, expiresAtMs: NOW + 60_000 },
			NOW,
		);
		expect(second.type).toBe("refused");
		if (second.type === "refused") {
			expect(second.reason.code).toBe("duplicate-id");
			expect(second.reason.field).toBe("id");
		}
	});
});

describe("tryDeliver", () => {
	test("directive two phases away is not delivered early and delivers at the addressed phase", () => {
		// Issued while the node is at discuss, addressed to verify (two phases ahead).
		const { directive } = issue({ phase: "verify" });
		const early = tryDeliver(directive, "discuss", NOW + 1_000);
		expect(early.type).toBe("not-yet");
		if (early.type === "not-yet") {
			expect(early.directive.status).toBe("issued");
			expect(early.reason).toContain("verify");
			expect(early.reason).toContain("discuss");
		}
		const atPhase = tryDeliver(directive, "verify", NOW + 2_000);
		expect(atPhase.type).toBe("delivered");
		if (atPhase.type === "delivered") {
			expect(atPhase.directive.status).toBe("delivered");
			expect(atPhase.directive.deliveredAtMs).toBe(NOW + 2_000);
			expect(atPhase.loopEvent.status).toBe("delivered");
		}
	});

	test("expired-undelivered directive surfaces an explicit expired finding naming graph/node/age", () => {
		const { directive } = issue({ phase: "discuss" });
		const result = tryDeliver(directive, "verify", NOW + 61_000);
		expect(result.type).toBe("expired");
		if (result.type === "expired") {
			expect(result.directive.status).toBe("expired");
			expect(result.directive.expiredAtMs).toBe(NOW + 61_000);
			expect(result.finding.kind).toBe("expired-undelivered");
			expect(result.finding.graphId).toBe("graph-1");
			expect(result.finding.nodeId).toBe("node-1");
			expect(result.finding.directiveId).toBe("dir-1");
			expect(result.finding.ageMs).toBe(1_000);
			expect(result.finding.text).toContain("graph-1");
			expect(result.finding.text).toContain("node-1");
		}
	});

	test("sweepExpired expires undelivered directives and leaves delivered ones untouched", () => {
		const late = issue().directive;
		const delivered: SteeringDirective = { ...late, id: "dir-2", status: "delivered", deliveredAtMs: NOW };
		const { directives, findings } = sweepExpired([late, delivered], NOW + 61_000);
		expect(directives[0]?.status).toBe("expired");
		expect(directives[1]?.status).toBe("delivered");
		expect(findings).toHaveLength(1);
		expect(findings[0]).toMatchObject({ kind: "expired-undelivered", graphId: "graph-1", nodeId: "node-1", ageMs: 1_000 });
	});
});

describe("acknowledge/apply transitions", () => {
	function delivered(): SteeringDirective {
		const { directive } = issue();
		const result = tryDeliver(directive, "execute", NOW + 1_000);
		if (result.type !== "delivered") throw new Error("expected delivered");
		return result.directive;
	}

	test("delivered → acknowledged → applied is the legal path", () => {
		const ack = acknowledgeDirective(delivered(), NOW + 2_000);
		expect(ack.type).toBe("transitioned");
		if (ack.type === "transitioned") {
			expect(ack.directive.status).toBe("acknowledged");
			expect(ack.directive.acknowledgedAtMs).toBe(NOW + 2_000);
			const applied = applyDirective(ack.directive, NOW + 3_000);
			expect(applied.type).toBe("transitioned");
			if (applied.type === "transitioned") {
				expect(applied.directive.status).toBe("applied");
				expect(applied.directive.appliedAtMs).toBe(NOW + 3_000);
			}
		}
	});

	test("illegal transitions are refused typed", () => {
		const { directive } = issue();
		// Cannot acknowledge before delivery.
		const ackEarly = acknowledgeDirective(directive, NOW + 1_000);
		expect(ackEarly.type).toBe("refused");
		if (ackEarly.type === "refused") expect(ackEarly.reason.code).toBe("illegal-transition");
		// Cannot apply before acknowledgement.
		const applyEarly = applyDirective(delivered(), NOW + 1_000);
		expect(applyEarly.type).toBe("refused");
		if (applyEarly.type === "refused") expect(applyEarly.reason.code).toBe("illegal-transition");
		// Cannot acknowledge twice.
		const acked = acknowledgeDirective(delivered(), NOW + 1_000);
		if (acked.type === "transitioned") {
			const ackAgain = acknowledgeDirective(acked.directive, NOW + 2_000);
			expect(ackAgain.type).toBe("refused");
			if (ackAgain.type === "refused") expect(ackAgain.reason.code).toBe("illegal-transition");
		}
	});
});

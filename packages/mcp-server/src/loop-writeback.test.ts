/**
 * `loop-writeback`: verified outcome + rework causes + gate evidence
 * become one redacted lesson; the ship checklist requires a write-back.
 *
 * Proved here: a normal outcome returns a redacted-clean lesson carrying
 * the outcome, the causes and the gate verdict with zero redactions; a
 * seeded secret-shaped string never lands in the output and is counted;
 * empty causes return a lesson with the outcome only; and the ship
 * checklist is ok only when both the write-back and the recall pack are
 * present.
 */
import { describe, expect, test } from "bun:test";
import { buildWriteback, shipChecklist, type WritebackInput } from "./loop-writeback.ts";

// A fake API key in the OpenAI shape (`sk-` + 20+ alphanumerics) that
// `redact()` is known to strip.
const SEEDED_SECRET = "sk-9f8e7d6c5b4a3210fedcba98";

function validInput(overrides: Partial<WritebackInput> = {}): WritebackInput {
	return {
		nodeId: "node-1",
		outcome: "verified and shipped",
		reworkCauses: ["missed edge case"],
		gateEvidence: { gate: "verify", verdict: "pass" },
		...overrides,
	};
}

describe("buildWriteback", () => {
	test("a normal outcome returns a redacted-clean lesson with the gate verdict", () => {
		const { lesson, redactions } = buildWriteback(validInput());
		expect(redactions).toBe(0);
		expect(lesson).toContain("node-1");
		expect(lesson).toContain("verified and shipped");
		expect(lesson).toContain("missed edge case");
		expect(lesson).toContain("verify");
		expect(lesson).toContain("pass");
		expect(lesson).not.toContain("[REDACTED");
	});

	test("a seeded secret-shaped string never lands in the output and is counted", () => {
		const { lesson, redactions } = buildWriteback(
			validInput({ outcome: `shipped with key ${SEEDED_SECRET} attached` }),
		);
		expect(lesson).not.toContain(SEEDED_SECRET);
		expect(lesson).toContain("[REDACTED]");
		expect(redactions).toBe(1);
	});

	test("a seeded secret in a rework cause never lands in the output", () => {
		const { lesson, redactions } = buildWriteback(
			validInput({ reworkCauses: [`leaked ${SEEDED_SECRET} in a log`] }),
		);
		expect(lesson).not.toContain(SEEDED_SECRET);
		expect(lesson).toContain("[REDACTED]");
		expect(redactions).toBeGreaterThanOrEqual(1);
	});

	test("a seeded secret in gate evidence never lands in the output", () => {
		const { lesson, redactions } = buildWriteback(
			validInput({ gateEvidence: { gate: "verify", verdict: `pass ${SEEDED_SECRET}` } }),
		);
		expect(lesson).not.toContain(SEEDED_SECRET);
		expect(lesson).toContain("[REDACTED]");
		expect(redactions).toBeGreaterThanOrEqual(1);
	});

	test("empty causes return a lesson with the outcome only", () => {
		const { lesson, redactions } = buildWriteback(validInput({ reworkCauses: [] }));
		expect(redactions).toBe(0);
		expect(lesson).toContain("verified and shipped");
		expect(lesson).toContain("verify");
		expect(lesson).toContain("pass");
		expect(lesson).not.toContain("Rework causes");
	});
});

describe("shipChecklist", () => {
	test("both present is ok with nothing missing", () => {
		expect(shipChecklist({ writebackPresent: true, recallPackPresent: true })).toEqual({
			ok: true,
			missing: [],
		});
	});

	test("a missing write-back is not ok and is named", () => {
		expect(shipChecklist({ writebackPresent: false, recallPackPresent: true })).toEqual({
			ok: false,
			missing: ["writeback"],
		});
	});

	test("a missing recall pack is not ok and is named", () => {
		expect(shipChecklist({ writebackPresent: true, recallPackPresent: false })).toEqual({
			ok: false,
			missing: ["recall-pack"],
		});
	});

	test("both missing names both items", () => {
		expect(shipChecklist({ writebackPresent: false, recallPackPresent: false })).toEqual({
			ok: false,
			missing: ["writeback", "recall-pack"],
		});
	});
});

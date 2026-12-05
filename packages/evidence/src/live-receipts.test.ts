/**
 * T4 — the five live proofs as REAL receipts (contract level). Fixtures
 * only: no ceremony is executed here. What each test proves and the bug
 * it would catch:
 *
 * - the registry names exactly proofs 4.1-4.5, each with an artifact and
 *   a verifier: without the fixed five, a "live proof" could be any
 *   ceremony, including one that proves nothing;
 * - a receipt the verifier produced validates: its verifier digest
 *   pins the verifier's own output;
 * - a receipt with a zero window, a non-zero exit, a digest mismatch,
 *   an unknown proof, or a registry mismatch is refused with the
 *   reason named: a fixture dressed as live must be visibly refused,
 *   not silently accepted;
 * - the canonical form is stable across key order: receipts compare
 *   equal regardless of how they were constructed.
 */

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { LIVE_PROOFS, receiptJson, validateLiveReceipt, type LiveReceipt } from "./live-receipts.ts";

const sha = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

function spec(id: "4.1" | "4.2" | "4.3" | "4.4" | "4.5") {
	const found = LIVE_PROOFS.find((proof) => proof.proofId === id);
	if (found === undefined) throw new Error(`missing spec ${id}`);
	return found;
}

function goodReceipt(id: "4.1" | "4.2" | "4.3" | "4.4" | "4.5"): LiveReceipt {
	const entry = spec(id);
	return {
		proofId: id,
		artifact: entry.artifact,
		verifier: entry.verifier,
		artifactDigest: sha(entry.artifact),
		verifierDigest: sha(`verifier output for ${id}`),
		verifierExit: 0,
		startedAtMs: 1_700_000_000_000,
		completedAtMs: 1_700_000_060_000,
	};
}

describe("LIVE_PROOFS", () => {
	test("the registry names exactly proofs 4.1-4.5, each with an artifact and a verifier", () => {
		expect(LIVE_PROOFS.map((proof) => proof.proofId)).toEqual(["4.1", "4.2", "4.3", "4.4", "4.5"]);
		for (const proof of LIVE_PROOFS) {
			expect(proof.artifact.length).toBeGreaterThan(0);
			expect(proof.verifier.length).toBeGreaterThan(0);
			expect(proof.fakeWhen.length).toBeGreaterThan(0);
		}
	});
});

describe("validateLiveReceipt", () => {
	test("a receipt the verifier produced validates for all five proofs", () => {
		for (const proof of LIVE_PROOFS) {
			expect(validateLiveReceipt(goodReceipt(proof.proofId))).toEqual([]);
		}
	});

	test("an unknown proof id is refused", () => {
		const receipt = { ...goodReceipt("4.1"), proofId: "4.9" as LiveReceipt["proofId"] };
		expect(validateLiveReceipt(receipt)).toEqual(["unknown proof id 4.9"]);
	});

	test("artifact/verifier mismatches against the registry are refused, named", () => {
		const receipt = { ...goodReceipt("4.1"), artifact: "a different artifact", verifier: "a different verifier" };
		const reasons = validateLiveReceipt(receipt);
		expect(reasons).toContain("artifact does not match the 4.1 spec");
		expect(reasons).toContain("verifier does not match the 4.1 spec");
	});

	test("a missing or malformed verifier digest is refused: no verifier output, no receipt", () => {
		const receipt = { ...goodReceipt("4.1"), verifierDigest: "not-a-digest" };
		expect(validateLiveReceipt(receipt)).toContain("verifierDigest must be sha256 hex (the verifier's own output)");
	});

	test("a non-zero verifier exit is refused", () => {
		const receipt = { ...goodReceipt("4.1"), verifierExit: 1 };
		expect(validateLiveReceipt(receipt)).toContain("verifier exit 1 is not 0");
	});

	test("a zero-duration window is refused as synthetic-looking", () => {
		const receipt = { ...goodReceipt("4.1"), startedAtMs: 1000, completedAtMs: 1000 };
		expect(validateLiveReceipt(receipt)).toContain("window has no positive duration (a zero-duration ceremony is synthetic-looking)");
	});

	test("a malformed artifact digest is refused", () => {
		const receipt = { ...goodReceipt("4.1"), artifactDigest: "XYZ" };
		expect(validateLiveReceipt(receipt)).toContain("artifactDigest must be sha256 hex");
	});
});

describe("receiptJson", () => {
	test("the canonical form is stable regardless of construction order", () => {
		const receipt = goodReceipt("4.5");
		const rebuilt: LiveReceipt = {
			completedAtMs: receipt.completedAtMs,
			startedAtMs: receipt.startedAtMs,
			verifierExit: receipt.verifierExit,
			verifierDigest: receipt.verifierDigest,
			artifactDigest: receipt.artifactDigest,
			verifier: receipt.verifier,
			artifact: receipt.artifact,
			proofId: receipt.proofId,
		};
		expect(receiptJson(receipt)).toBe(receiptJson(rebuilt));
		const parsed = JSON.parse(receiptJson(receipt)) as Record<string, unknown>;
		expect(parsed.proofId).toBe("4.5");
		expect(parsed.verifierExit).toBe(0);
	});
});

/**
 * `loop-anchor-verify`: prove-in/prove-out against anchored gate batches, the
 * one-line ship citation, and the reset-aware chain-verdict mapping.
 *
 * Proved here: a leaf inside the batch proves in with a real Merkle proof; a
 * leaf outside the batch proves out with a reason; a tampered leaf (one
 * character flipped) fails the proof; the citation text is exactly
 * `anchor <signature> gate <gate> verdict <verdict>`; and the verdict
 * mapping covers every `CHAIN_VERDICTS` entry without ever naming an error.
 * No devnet calls: every hash is a constant and every batch is local.
 */
import { describe, expect, test } from "bun:test";
import { CHAIN_VERDICTS, merkleRootHex, verifyMerkleProofHex } from "@substrate/ledger";
import { mapChainVerdict, proveInBatch, proveOutBatch, shipCitation, type AnchorBatch } from "./loop-anchor-verify.ts";

const LEAF_A = "a".repeat(64);
const LEAF_B = "b".repeat(64);
const LEAF_C = "c".repeat(64);
const LEAF_ABSENT = "f".repeat(64);

function batch(): AnchorBatch {
	const leaves = [LEAF_A, LEAF_B, LEAF_C];
	return { leaves, rootHex: merkleRootHex(leaves) };
}

describe("proveInBatch", () => {
	test("a leaf in the batch proves in with its inclusion proof", () => {
		const result = proveInBatch(LEAF_B, batch());
		expect(result.inBatch).toBe(true);
		expect(result.proof).not.toBeNull();
		expect(result.proof?.index).toBe(1);
		expect(result.proof?.size).toBe(3);
		expect(Array.isArray(result.proof?.path)).toBe(true);
	});

	test("a leaf not in the batch does not prove in", () => {
		const result = proveInBatch(LEAF_ABSENT, batch());
		expect(result.inBatch).toBe(false);
		expect(result.proof).toBeNull();
	});

	test("a tampered leaf (one character flipped) fails the proof", () => {
		const tampered = `b${LEAF_A.slice(1)}`;
		expect(tampered.length).toBe(LEAF_A.length);
		expect(tampered).not.toBe(LEAF_A);
		expect(proveInBatch(tampered, batch()).inBatch).toBe(false);
		const original = proveInBatch(LEAF_A, batch());
		expect(original.proof).not.toBeNull();
		const proof = original.proof;
		if (proof === null) return;
		expect(verifyMerkleProofHex(tampered, proof, batch().rootHex)).toBe(false);
	});
});

describe("proveOutBatch", () => {
	test("a leaf not in the batch proves out with a reason", () => {
		const result = proveOutBatch(LEAF_ABSENT, batch());
		expect(result.inBatch).toBe(false);
		expect(result.proof).toBeNull();
		expect(typeof result.reason).toBe("string");
		const reason = result.reason;
		if (reason === null) return;
		expect(reason.length).toBeGreaterThan(0);
	});

	test("a leaf in the batch is not proved out", () => {
		const result = proveOutBatch(LEAF_A, batch());
		expect(result.inBatch).toBe(true);
		expect(result.proof).not.toBeNull();
		expect(result.reason).toBeNull();
	});
});

describe("shipCitation", () => {
	test("the citation text is exactly anchor, gate and verdict on one line", () => {
		const result = shipCitation({ graphId: "graph-1", gate: "ship", signature: "sig-abc", verdict: "ok" });
		expect(result.text).toBe("anchor sig-abc gate ship verdict ok");
		expect(result.text.includes("\n")).toBe(false);
	});
});

describe("mapChainVerdict", () => {
	test("maps every CHAIN_VERDICTS entry, and never to an error", () => {
		expect(CHAIN_VERDICTS).toEqual(["ok", "reset-suspected", "chain-unreachable", "signature-missing"]);
		const expected = {
			ok: "ok",
			"reset-suspected": "reanchor-runbook",
			"chain-unreachable": "backlog",
			"signature-missing": "backlog",
		} as const;
		for (const verdict of CHAIN_VERDICTS) {
			const result = mapChainVerdict(verdict);
			expect(result.action).toBe(expected[verdict]);
			expect(result.action).not.toBe("error");
		}
	});
});

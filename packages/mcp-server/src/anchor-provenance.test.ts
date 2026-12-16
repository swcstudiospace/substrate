/**
 * MF17: recall items carry `provenance.anchor` only when their event is anchored, and the proof
 * checks offline against the anchored root. Every read is an injected fake; nothing touches a
 * network, a store or a cluster.
 */
import { describe, expect, test } from "bun:test";
import { merkleRootHex, verifyMerkleProofHex } from "@substrate/ledger";
import type { AnchorRow } from "./greptime.ts";
import { anchorPortsOver, attachAnchorProvenance, type AnchorableItem, type AnchorProof, type AnchorProvenancePorts } from "./anchor-provenance.ts";

const HOUR_MS = 3_600_000;
/** 2026-01-01T10:00:00Z: an hour start, so every event below falls inside it. */
const HOUR_START = Date.UTC(2026, 0, 1, 10);
const TX = "3".repeat(64);

/** Five events, an odd count so the last leaf is promoted rather than duplicated. */
const LEAVES = ["alpha", "bravo", "charlie", "delta", "echo"].map((name) => new Bun.CryptoHasher("sha256").update(`event:${name}`).digest("hex"));
const ROOT = merkleRootHex(LEAVES);

function anchorRow(overrides: Partial<AnchorRow> = {}): AnchorRow {
	return {
		period_start: new Date(HOUR_START).toISOString(),
		period_end: new Date(HOUR_START + HOUR_MS).toISOString(),
		root: ROOT,
		event_count: LEAVES.length,
		memo: `substrate:v1:${new Date(HOUR_START).toISOString()}:${ROOT}:${LEAVES.length}`,
		tx_sig: TX,
		signer: "devnet-signer",
		cluster: "devnet",
		slot: 1,
		anchored_at: new Date(HOUR_START + HOUR_MS + 60_000).toISOString(),
		stale_hashes: null,
		...overrides,
	};
}

/** Ports over one hour: the anchors row (or none) and that hour's leaves. Other hours have no row. */
function portsFor(leaves: readonly string[], row: AnchorRow | null): AnchorProvenancePorts {
	return {
		readAnchorRow: async (periodStartMs) => (periodStartMs === HOUR_START ? row : null),
		listHourLeafHashes: async (periodStartMs) => (periodStartMs === HOUR_START ? leaves : []),
		readDevnetTransaction: async () =>
			row === null
				? null
				: { memo: row.memo, payer: "devnet-signer", payerSigned: true, err: null, fee: null, slot: null, blockTime: null },
		trustedSigners: new Set(["devnet-signer"]),
	};
}

function itemFor(index: number): AnchorableItem {
	return { eventHash: LEAVES[index] as string, sequence: HOUR_START + 1_000 * index + 5 };
}

function anchorOf(item: AnchorableItem | undefined): AnchorProof | "pending" | "failed" {
	const anchor = item?.provenance?.anchor;
	if (anchor === undefined) throw new Error("item carries no provenance.anchor");
	return anchor;
}

describe("attachAnchorProvenance (MF17)", () => {
	test("an anchored item's proof verifies offline against its root", async () => {
		const items = LEAVES.map((_, i) => itemFor(i));
		const out = await attachAnchorProvenance(items, { ...portsFor(LEAVES, anchorRow()), deadlineMs: 1_000 });

		for (const [i, item] of out.entries()) {
			const anchor = anchorOf(item);
			if (anchor === "pending" || anchor === "failed") throw new Error(`item ${i} should be anchored`);
			expect(anchor.root).toBe(ROOT);
			expect(anchor.tx).toBe(TX);
			expect(anchor.period).toBe(new Date(HOUR_START).toISOString());
			expect(verifyMerkleProofHex(LEAVES[i] as string, anchor.proof, anchor.root)).toBe(true);
		}
	});

	test("altering one leaf byte fails verification of the proof for that leaf", async () => {
		const out = await attachAnchorProvenance([itemFor(2)], { ...portsFor(LEAVES, anchorRow()), deadlineMs: 1_000 });
		const anchor = anchorOf(out[0]);
		if (anchor === "pending" || anchor === "failed") throw new Error("item should be anchored");

		const hash = LEAVES[2] as string;
		const flipped = (hash[0] === "0" ? "1" : "0") + hash.slice(1);
		expect(verifyMerkleProofHex(flipped, anchor.proof, anchor.root)).toBe(false);
	});

	test("an hour whose stored leaf differs from the committed root is failed and never given a proof", async () => {
		const tamperedLeaves = [...LEAVES];
		tamperedLeaves[2] = `${(LEAVES[2] as string)[0] === "0" ? "1" : "0"}${(LEAVES[2] as string).slice(1)}`;
		const out = await attachAnchorProvenance([itemFor(2)], { ...portsFor(tamperedLeaves, anchorRow()), deadlineMs: 1_000 });

		expect(out[0]?.provenance).toEqual({ anchor: "failed" });
	});

	test("a tampered leaf fails every item in its hour, including items whose own leaf is intact", async () => {
		const tamperedLeaves = [...LEAVES];
		tamperedLeaves[2] = `${(LEAVES[2] as string)[0] === "0" ? "1" : "0"}${(LEAVES[2] as string).slice(1)}`;
		const out = await attachAnchorProvenance([itemFor(0), itemFor(4)], { ...portsFor(tamperedLeaves, anchorRow()), deadlineMs: 1_000 });

		expect(out.map((item) => item.provenance)).toEqual([{ anchor: "failed" }, { anchor: "failed" }]);
	});

	test("the Greptime adapter reads the hour's row and leaves and yields a proof that verifies", async () => {
		const ledger = {
			anchorForPeriod: async (periodStartMs: number) => (periodStartMs === HOUR_START ? anchorRow() : null),
			hourLeaves: async (startMs: number) =>
				startMs === HOUR_START ? LEAVES.map((hash, i) => ({ event_id: `evt-${i}`, ingested_at: HOUR_START + i, hash })) : [],
		};
		const out = await attachAnchorProvenance([itemFor(3)], {
			...anchorPortsOver(ledger, async () => ({ memo: anchorRow().memo, payer: "devnet-signer", payerSigned: true, err: null, fee: null, slot: null, blockTime: null }), new Set(["devnet-signer"])),
			deadlineMs: 1_000,
		});

		const anchor = anchorOf(out[0]);
		if (anchor === "pending" || anchor === "failed") throw new Error("item should be anchored");
		expect(anchor.root).toBe(ROOT);
		expect(verifyMerkleProofHex(LEAVES[3] as string, anchor.proof, anchor.root)).toBe(true);
	});

	test("an item whose event hash is absent from the hour is pending, with no proof", async () => {
		const out = await attachAnchorProvenance<AnchorableItem>([{ eventHash: "f".repeat(64), sequence: HOUR_START + 5 }], { ...portsFor(LEAVES, anchorRow()), deadlineMs: 1_000 });

		expect(out[0]?.provenance).toEqual({ anchor: "pending" });
	});

	test("an unanchored item returns anchor pending and no proof", async () => {
		const out = await attachAnchorProvenance([itemFor(0)], { ...portsFor(LEAVES, null), deadlineMs: 1_000 });

		expect(out[0]?.provenance).toEqual({ anchor: "pending" });
	});

	test("a lookup that misses its deadline returns pending, never throws", async () => {
		const never = Promise.withResolvers<AnchorRow | null>().promise;
		const ports: AnchorProvenancePorts = {
			readAnchorRow: () => never,
			listHourLeafHashes: async () => LEAVES,
		};
		const out = await attachAnchorProvenance([itemFor(1)], { ...ports, deadlineMs: 1 });

		expect(out[0]?.provenance).toEqual({ anchor: "pending" });
	});

	test("a failing read returns pending, never throws", async () => {
		const ports: AnchorProvenancePorts = {
			readAnchorRow: async () => {
				throw new Error("store unreachable");
			},
			listHourLeafHashes: async () => LEAVES,
		};
		const out = await attachAnchorProvenance([itemFor(1)], { ...ports, deadlineMs: 1_000 });

		expect(out[0]?.provenance).toEqual({ anchor: "pending" });
	});

	test("with no items the input comes back unchanged", async () => {
		const items: AnchorableItem[] = [];
		const out = await attachAnchorProvenance(items, { ...portsFor(LEAVES, anchorRow()), deadlineMs: 1_000 });

		expect(out).toBe(items);
	});

	test("an item without a known event hash and sequence is returned as given", async () => {
		const bare: AnchorableItem = { eventHash: "not-a-hash", sequence: HOUR_START };
		const out = await attachAnchorProvenance([bare], { ...portsFor(LEAVES, anchorRow()), deadlineMs: 1_000 });

		expect(out[0]).toBe(bare);
	});
});

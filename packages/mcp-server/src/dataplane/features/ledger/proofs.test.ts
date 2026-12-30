import { describe, expect, test } from "bun:test";
import { HOUR_MS, merkleRootHex, verifyMerkleProofAgainstCommitment } from "@substrate/ledger";
import type { AnchorRow } from "../../../greptime.ts";
import { verifyIngestReceipt } from "./signed.ts";
import { subrootLeaf } from "./proofs.ts";
import { HOUR0, OMP, PERIOD, SERVER, World } from "./testkit.ts";

interface Proof {
	hash: string;
	root: string;
	index: number;
	size: number;
	path: string[];
}

const proofOf = (id: string) => ({ event_id: id, session_id: "s-1", period_start: PERIOD });

describe("CF-LEDGER-03", () => {
	test("Given an accepted event later omitted from its root, then the signature proves the omission.", async () => {
		const world = new World();
		world.now = HOUR0 + 1000;
		const harness = world.start(["CF-LEDGER-03"]);
		const accepted = world.add();
		world.add();
		const made = await harness.create(OMP, "CF-LEDGER-03", { event_id: accepted.id, session_id: "s-1", key_id: "k1" });
		expect(made.ok).toBe(true);
		world.hours.set(HOUR0, (world.hours.get(HOUR0) ?? []).filter((leaf) => leaf.event_id !== accepted.id));
		world.anchor();
		await harness.sweep();
		const [record] = await harness.features.list<Parameters<typeof verifyIngestReceipt>[0] & { publicKey: string }>("CF-LEDGER-03");
		expect(record?.state).toBe("broken");
		expect(record !== undefined && verifyIngestReceipt(record.data, record.data.publicKey)).toBe(true);
		expect(record !== undefined && verifyIngestReceipt({ ...record.data, hash: "0".repeat(64) }, record.data.publicKey)).toBe(false);
	});

	test("a receipt signed hours after ingest is covered by its ingest hour, and another surface gets none", async () => {
		const world = new World();
		const accepted = world.add();
		world.anchor();
		const harness = world.start(["CF-LEDGER-03"]);
		const input = { event_id: accepted.id, session_id: "s-1", key_id: "k1" };
		expect((await harness.create({ ...OMP, surface: "claude-code" }, "CF-LEDGER-03", input)).ok).toBe(false);
		await harness.create(OMP, "CF-LEDGER-03", input);
		await harness.sweep();
		const [record] = await harness.features.list<{ ingestedAt: string }>("CF-LEDGER-03");
		expect(record?.state).toBe("covered");
		expect(record?.data.ingestedAt).toBe(new Date(HOUR0).toISOString());
	});

	test("Given key rotation, then older receipts verify against the listed signer set.", async () => {
		const world = new World();
		const before = world.start(["CF-LEDGER-03"]);
		const accepted = world.add();
		const made = await before.create<Parameters<typeof verifyIngestReceipt>[0]>(OMP, "CF-LEDGER-03", { event_id: accepted.id, session_id: "s-1", key_id: "k1" });
		const rotated = world.start(["CF-LEDGER-03"], { env: { SUBSTRATE_HANDOFF_KEY: "n".repeat(48), SUBSTRATE_HANDOFF_KEY_ID: "k2", SUBSTRATE_HANDOFF_KEY_PREV: "k".repeat(48), SUBSTRATE_HANDOFF_KEY_PREV_ID: "k1" } });
		const listed = await rotated.query(OMP, "CF-LEDGER-03", "signers");
		const signers = listed.ok ? (listed.result as Array<{ keyId: string; publicKey: string }>) : [];
		const old = signers.find((signer) => signer.keyId === "k1");
		expect(made.ok && old !== undefined && verifyIngestReceipt(made.record.data, old.publicKey)).toBe(true);
	});

	test("Given issued records in an hour whose anchor is absent, then one sweep reads each distinct hour's anchor once and leaves every record issued.", async () => {
		const world = new World();
		const reads: number[] = [];
		const anchors: Map<number, AnchorRow> = world.anchors;
		const get = anchors.get.bind(anchors);
		anchors.get = (key: number) => {
			reads.push(key);
			return get(key);
		};
		const first = world.add();
		const second = world.add();
		const nextHour = world.add({}, HOUR0 + HOUR_MS + 500);
		const harness = world.start(["CF-LEDGER-03"]);
		for (const accepted of [first, second, nextHour]) {
			expect((await harness.create(OMP, "CF-LEDGER-03", { event_id: accepted.id, session_id: "s-1", key_id: "k1" })).ok).toBe(true);
		}
		await harness.sweep();
		const records = await harness.features.list("CF-LEDGER-03");
		expect(records.map((record) => record.state)).toEqual(["issued", "issued", "issued"]);
		expect([...reads].sort((a, b) => a - b)).toEqual([HOUR0, HOUR0 + HOUR_MS]);
	});
});

describe("CF-LEDGER-04", () => {
	test("Given an anchored call, then its path reproduces the memo root offline.", async () => {
		const world = new World();
		const call = world.receipt("c-1");
		for (const id of ["c-2", "c-3"]) world.receipt(id);
		const row = world.anchor();
		const harness = world.start(["CF-LEDGER-04", "CF-LEDGER-08"]);
		await harness.create(OMP, "CF-LEDGER-04", proofOf(call.id));
		const [record] = await harness.features.list<Proof>("CF-LEDGER-04");
		expect(record?.state).toBe("verified");
		expect(record !== undefined && verifyMerkleProofAgainstCommitment(call.hash, record.data, { rootHex: row.root, count: 3 })).toBe(true);
		world.chainDown = true;
		const offline = await harness.query(OMP, "CF-LEDGER-04", "proof", proofOf(call.id));
		expect(offline.ok && offline.result).toMatchObject({ status: "provable", chain: "chain-unchecked" });
	});

	test("Given an altered event body, then verification reports mismatched.", async () => {
		const world = new World();
		const call = world.receipt("c-1");
		world.anchor();
		const harness = world.start(["CF-LEDGER-04", "CF-LEDGER-08"]);
		world.events[0] = { ...call, summary: "rewritten" };
		await harness.create(OMP, "CF-LEDGER-04", proofOf(call.id));
		expect((await harness.features.list("CF-LEDGER-04"))[0]?.state).toBe("mismatched");
	});
});

describe("CF-LEDGER-05", () => {
	const input = { session_id: "s-1", period_start: PERIOD };

	test("Given a session's subroot and one path, then all its calls verify without other sessions' leaves.", async () => {
		const world = new World();
		const mine = [world.receipt("c-1"), world.receipt("x-1", { session_id: "s-2" }), world.receipt("c-2")];
		world.anchor();
		const harness = world.start(["CF-LEDGER-05"]);
		await harness.create(OMP, "CF-LEDGER-05", input);
		await harness.sweep();
		const [record] = await harness.features.list<{ root: string; count: number; tipHash: string; combinedRoot: string; proof: { index: number; size: number; path: string[] } }>("CF-LEDGER-05");
		expect(record?.state).toBe("anchored");
		if (record === undefined) return;
		const hashes = [mine[0]?.hash ?? "", mine[2]?.hash ?? ""];
		expect(merkleRootHex(hashes)).toBe(record.data.root);
		expect(verifyMerkleProofAgainstCommitment(subrootLeaf({ sessionId: "s-1", ...record.data }), record.data.proof, { rootHex: record.data.combinedRoot, count: 2 })).toBe(true);
		expect([...world.chain.values()].some((memo) => memo.includes(record.data.combinedRoot))).toBe(true);
	});

	test("another surface cannot take a subroot of a session that has no repository, or name one for it", async () => {
		const world = new World();
		world.receipt("c-1");
		const harness = world.start(["CF-LEDGER-05"]);
		expect((await harness.create({ ...OMP, surface: "claude-code" }, "CF-LEDGER-05", input)).ok).toBe(false);
		expect((await harness.create(OMP, "CF-LEDGER-05", { ...input, repo: "acme/app" })).ok).toBe(false);
	});

	test("Given a late event before anchoring, then the subroot is recomputed once.", async () => {
		const world = new World();
		world.receipt("c-1");
		const harness = world.start(["CF-LEDGER-05"]);
		await harness.create(OMP, "CF-LEDGER-05", input);
		await harness.sweep();
		world.receipt("c-2", {}, {}, HOUR0 + HOUR_MS - 1);
		await harness.sweep();
		await harness.sweep();
		await harness.sweep();
		const [record] = await harness.features.list("CF-LEDGER-05");
		expect(record?.state).toBe("sealed");
		expect(record?.data).toMatchObject({ recomputed: 1, count: 2 });
	});
});

describe("CF-LEDGER-08", () => {
	test("Given an event replayed after anchoring, then the original root still verifies and the event has a proof under a supplement.", async () => {
		const world = new World();
		const early = world.receipt("c-1");
		const row = world.anchor();
		const harness = world.start(["CF-LEDGER-04", "CF-LEDGER-08"]);
		await harness.features.create("CF-LEDGER-08", { period_start: PERIOD });
		const replayed = world.receipt("c-2", {}, {}, HOUR0 + 5000);
		await harness.sweep();
		await harness.sweep();
		expect((await harness.features.list("CF-LEDGER-08"))[0]?.state).toBe("verified");
		await harness.create(OMP, "CF-LEDGER-04", proofOf(early.id));
		await harness.create(OMP, "CF-LEDGER-04", proofOf(replayed.id));
		await harness.sweep();
		const records = await harness.features.list<Proof>("CF-LEDGER-04");
		expect(records.map((record) => record.state)).toEqual(["verified", "verified"]);
		const original = records.find((record) => record.data.hash === early.hash);
		expect(original?.data.root).toBe(row.root);
		expect(records.find((record) => record.data.hash === replayed.hash)?.data.root).toBe(merkleRootHex([replayed.hash]));
	});

	test("Given two anchor jobs, then one supplement number is issued.", async () => {
		const world = new World();
		world.receipt("c-1");
		world.anchor();
		const harness = world.start(["CF-LEDGER-08"]);
		await harness.features.create("CF-LEDGER-08", { period_start: PERIOD });
		world.receipt("c-2", {}, {}, HOUR0 + 5000);
		await harness.act(SERVER, "CF-LEDGER-08", PERIOD, "detect");
		await Promise.all([harness.act(SERVER, "CF-LEDGER-08", PERIOD, "supplement"), harness.act(SERVER, "CF-LEDGER-08", PERIOD, "supplement")]);
		const [record] = await harness.features.list<{ supplements: Array<{ supplement: number }> }>("CF-LEDGER-08");
		expect(record?.data.supplements.map((entry) => entry.supplement)).toEqual([1]);
		expect(world.sent).toHaveLength(1);
	});
});

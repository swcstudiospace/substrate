/**
 * SB-6 the joint anchor: the fixtures are closeout records in UT-8's
 * declared format, and the cross-checks run against an INDEPENDENT
 * port of UT-8's algorithms (canonical JSON, the closeout hash, and
 * `verifyInclusionProof`, copied from `train-proof.ts` in
 * claude-ultrathink) — so a citation is proven against the consumer's
 * own verifier, not against this module agreeing with itself.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
	InMemoryTrainDriver,
	LoopTrain,
	TrainError,
	closeoutHashOf,
	inclusionProofOf,
	jointRootOf,
	verifyTrainCitation,
	type TrainCloseoutRecord,
	type TrainRecord,
} from "./loop-train.ts";

/* ── UT-8, ported independently (train-proof.ts, claude-ultrathink) ── */

function ut8CanonicalJson(value: unknown): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
	if (Array.isArray(value)) return `[${value.map((entry) => ut8CanonicalJson(entry)).join(",")}]`;
	const record = value as Record<string, unknown>;
	const keys = Object.keys(record).sort();
	return `{${keys.map((key) => `${JSON.stringify(key)}:${ut8CanonicalJson(record[key])}`).join(",")}}`;
}

function ut8Sha256Hex(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

function ut8CloseoutHashOf(record: TrainCloseoutRecord): string {
	return ut8Sha256Hex(ut8CanonicalJson(record));
}

const UT8_HASH_PATTERN = /^[0-9a-f]{64}$/;

function ut8HashPair(left: string, right: string): string {
	const bytes = Buffer.concat([Buffer.from(left, "hex"), Buffer.from(right, "hex")]);
	return createHash("sha256").update(bytes).digest("hex");
}

function ut8VerifyInclusionProof(
	closeoutHash: string,
	citation: { jointRoot: string; position: number; inclusionProof: readonly string[] },
): { ok: true } | { ok: false; reason: string } {
	if (!UT8_HASH_PATTERN.test(closeoutHash)) return { ok: false, reason: "the closeout hash is not a sha256 hash" };
	if (!UT8_HASH_PATTERN.test(citation.jointRoot)) return { ok: false, reason: "the joint root is not a sha256 hash" };
	if (!Number.isInteger(citation.position) || citation.position < 0) {
		return { ok: false, reason: "the citation position is not a non-negative integer" };
	}
	let current = closeoutHash;
	let position = citation.position;
	for (const sibling of citation.inclusionProof) {
		if (!UT8_HASH_PATTERN.test(sibling)) return { ok: false, reason: "an inclusion proof step is not a sha256 hash" };
		current = position % 2 === 0 ? ut8HashPair(current, sibling) : ut8HashPair(sibling, current);
		position = Math.floor(position / 2);
	}
	if (current !== citation.jointRoot) {
		return {
			ok: false,
			reason: `the inclusion path from the closeout hash reaches ${current}, not the cited joint root ${citation.jointRoot}`,
		};
	}
	return { ok: true };
}

/* ── Fixtures ── */

const MILESTONE = "FSM Program — Loop Contract";

function record(project: string, seed: string): TrainCloseoutRecord {
	return {
		project,
		milestone: MILESTONE,
		treeHash: createHash("sha1").update(`tree:${seed}`).digest("hex"),
		ciVerdictHash: ut8Sha256Hex(`verdict:${seed}`),
	};
}

const PROJECTS = ["agent-realm", "agent-substrate", "agent-swarm", "claude-ultrathink"];
const HOURLY_ROOT = ut8Sha256Hex("hourly-root:fixture");

function newTrain(records?: TrainRecord[]): LoopTrain {
	return new LoopTrain(new InMemoryTrainDriver(), {
		now: () => new Date("2026-12-07T01:00:00.000Z"),
		...(records ? { emit: (record: TrainRecord) => void records.push(record) } : {}),
	});
}

async function intakeAll(train: LoopTrain): Promise<Map<string, string>> {
	const hashes = new Map<string, string>();
	for (const project of PROJECTS) {
		const row = await train.intake(record(project, project));
		hashes.set(project, row.closeout_hash);
	}
	return hashes;
}

describe("the joint anchor — intake (SB-6.1)", () => {
	test("a record hashes identically here and under UT-8's algorithm", async () => {
		const train = newTrain();
		for (const project of PROJECTS) {
			const rec = record(project, project);
			expect(closeoutHashOf(rec)).toBe(ut8CloseoutHashOf(rec));
			const row = await train.intake(rec);
			expect(row.closeout_hash).toBe(ut8CloseoutHashOf(rec));
			expect(row.record).toEqual(rec);
		}
	});

	test("a presented hash that recomputes is accepted; a tampered one is refused as digest_mismatch", async () => {
		const train = newTrain();
		const rec = record("agent-swarm", "agent-swarm");
		const row = await train.intake(rec, ut8CloseoutHashOf(rec));
		expect(row.closeout_hash).toBe(ut8CloseoutHashOf(rec));
		const refused = await train.intake(record("agent-realm", "agent-realm"), ut8Sha256Hex("tampered")).then(() => null).catch((e: unknown) => e);
		expect(refused).toBeInstanceOf(TrainError);
		expect((refused as TrainError).rule).toBe("digest_mismatch");
	});

	test("a CI verdict hash that is not a sha256 hash is refused; a blank field is a bad_request", async () => {
		const train = newTrain();
		const badVerdict = await train
			.intake({ project: "agent-realm", milestone: MILESTONE, treeHash: "abc", ciVerdictHash: "not-a-hash" })
			.then(() => null)
			.catch((e: unknown) => e);
		expect((badVerdict as TrainError).rule).toBe("digest_mismatch");
		const blank = await train
			.intake({ project: " ", milestone: MILESTONE, treeHash: "abc", ciVerdictHash: ut8Sha256Hex("x") })
			.then(() => null)
			.catch((e: unknown) => e);
		expect((blank as TrainError).rule).toBe("bad_request");
	});

	test("re-intake is idempotent under the same hash and refused under a different one (immutable)", async () => {
		const train = newTrain();
		const rec = record("agent-substrate", "agent-substrate");
		const first = await train.intake(rec);
		const again = await train.intake(rec);
		expect(again.closeout_hash).toBe(first.closeout_hash);
		const moved = await train.intake(record("agent-substrate", "agent-substrate-v2")).then(() => null).catch((e: unknown) => e);
		expect((moved as TrainError).rule).toBe("immutable");
	});
});

describe("the joint anchor — construction and citations (SB-6.2)", () => {
	test("a five-leaf run: every citation verifies under UT-8's own verifier, the hourly leaf included", async () => {
		const train = newTrain();
		const hashes = await intakeAll(train);
		const run = await train.buildRun({
			run_id: "fsm-loop-contract-close",
			closeouts: PROJECTS.map((project) => ({ project, milestone: MILESTONE })),
			hourly_root: HOURLY_ROOT,
		});
		// Declared order: closeouts sorted by (project, milestone), the hourly root last.
		expect(run.leaves.map((leaf) => leaf.project)).toEqual([...PROJECTS].sort().concat([null] as never));
		expect(run.leaves[4]?.kind).toBe("hourly-root");
		expect(run.joint_root).toBe(jointRootOf(run.leaves.map((leaf) => leaf.hash)));
		expect(run.anchor_record).toEqual({
			run_id: "fsm-loop-contract-close",
			joint_root: run.joint_root,
			hourly_root: HOURLY_ROOT,
			leaf_count: 5,
			submitted: false,
		});
		for (const project of PROJECTS) {
			const { citation } = await train.citation(project, MILESTONE);
			expect(citation.verificationEntryPoint).toBe("train_citation");
			expect(ut8VerifyInclusionProof(hashes.get(project) as string, citation)).toEqual({ ok: true });
			expect(verifyTrainCitation(hashes.get(project) as string, citation)).toEqual({ ok: true });
		}
		// The hourly leaf's own inclusion (position 4) verifies under the same walk.
		const leaves = run.leaves.map((leaf) => leaf.hash);
		const hourlyProof = inclusionProofOf(leaves, 4);
		expect(ut8VerifyInclusionProof(HOURLY_ROOT, { jointRoot: run.joint_root, position: 4, inclusionProof: hourlyProof })).toEqual({ ok: true });
	});

	test("a one-closeout run verifies; a one-leaf tree's root is the leaf with an empty path", async () => {
		const train = newTrain();
		const row = await train.intake(record("agent-substrate", "solo"));
		const run = await train.buildRun({
			run_id: "solo-run",
			closeouts: [{ project: "agent-substrate", milestone: MILESTONE }],
			hourly_root: HOURLY_ROOT,
		});
		const { citation } = await train.citation("agent-substrate", MILESTONE);
		expect(run.leaves.map((leaf) => leaf.kind)).toEqual(["closeout", "hourly-root"]);
		expect(citation.jointRoot).toBe(run.joint_root);
		expect(citation.position).toBe(0);
		expect(ut8VerifyInclusionProof(row.closeout_hash, citation)).toEqual({ ok: true });
		expect(jointRootOf([HOURLY_ROOT])).toBe(HOURLY_ROOT);
		expect(inclusionProofOf([HOURLY_ROOT], 0)).toEqual([]);
		expect(ut8VerifyInclusionProof(HOURLY_ROOT, { jointRoot: HOURLY_ROOT, position: 0, inclusionProof: [] })).toEqual({ ok: true });
	});

	test("a tampered sibling fails under UT-8's verifier with its reason shape", async () => {
		const train = newTrain();
		const hashes = await intakeAll(train);
		await train.buildRun({ run_id: "tamper-run", closeouts: PROJECTS.map((project) => ({ project, milestone: MILESTONE })), hourly_root: HOURLY_ROOT });
		const { citation } = await train.citation("agent-swarm", MILESTONE);
		const forged = { ...citation, inclusionProof: citation.inclusionProof.map((step, i) => (i === 0 ? ut8Sha256Hex("forged") : step)) };
		const outcome = ut8VerifyInclusionProof(hashes.get("agent-swarm") as string, forged);
		expect(outcome.ok).toBe(false);
		if (!outcome.ok) expect(outcome.reason).toContain("reaches");
	});

	test("build refusals: a missing closeout, a bad hourly root, a doubled closeout, a reused run id", async () => {
		const train = newTrain();
		await train.intake(record("agent-realm", "agent-realm"));
		const missing = await train
			.buildRun({ run_id: "r1", closeouts: [{ project: "agent-swarm", milestone: MILESTONE }], hourly_root: HOURLY_ROOT })
			.then(() => null)
			.catch((e: unknown) => e);
		expect((missing as TrainError).rule).toBe("not_found");
		const badRoot = await train
			.buildRun({ run_id: "r1", closeouts: [{ project: "agent-realm", milestone: MILESTONE }], hourly_root: "nope" })
			.then(() => null)
			.catch((e: unknown) => e);
		expect((badRoot as TrainError).rule).toBe("bad_request");
		const doubled = await train
			.buildRun({
				run_id: "r1",
				closeouts: [
					{ project: "agent-realm", milestone: MILESTONE },
					{ project: "agent-realm", milestone: MILESTONE },
				],
				hourly_root: HOURLY_ROOT,
			})
			.then(() => null)
			.catch((e: unknown) => e);
		expect((doubled as TrainError).rule).toBe("bad_request");
		const run = await train.buildRun({ run_id: "r1", closeouts: [{ project: "agent-realm", milestone: MILESTONE }], hourly_root: HOURLY_ROOT });
		const same = await train.buildRun({ run_id: "r1", closeouts: [{ project: "agent-realm", milestone: MILESTONE }], hourly_root: HOURLY_ROOT });
		expect(same.joint_root).toBe(run.joint_root);
		const reused = await train
			.buildRun({ run_id: "r1", closeouts: [{ project: "agent-realm", milestone: MILESTONE }], hourly_root: ut8Sha256Hex("another-hour") })
			.then(() => null)
			.catch((e: unknown) => e);
		expect((reused as TrainError).rule).toBe("immutable");
	});

	test("citation refusals are named: no closeout, then no run joining it; the latest run wins", async () => {
		const train = newTrain();
		const noCloseout = await train.citation("agent-realm", MILESTONE).then(() => null).catch((e: unknown) => e);
		expect((noCloseout as TrainError).rule).toBe("not_found");
		expect((noCloseout as TrainError).message).toContain("no closeout taken in");
		await train.intake(record("agent-realm", "agent-realm"));
		const noRun = await train.citation("agent-realm", MILESTONE).then(() => null).catch((e: unknown) => e);
		expect((noRun as TrainError).rule).toBe("not_found");
		expect((noRun as TrainError).message).toContain("no run has joined");
		const first = await train.buildRun({ run_id: "first", closeouts: [{ project: "agent-realm", milestone: MILESTONE }], hourly_root: HOURLY_ROOT });
		const second = await train.buildRun({ run_id: "second", closeouts: [{ project: "agent-realm", milestone: MILESTONE }], hourly_root: ut8Sha256Hex("hour-2") });
		const { citation, run } = await train.citation("agent-realm", MILESTONE);
		expect(run.run_id).toBe(second.run_id);
		expect(citation.jointRoot).toBe(second.joint_root);
		expect(citation.jointRoot).not.toBe(first.joint_root);
	});

	test("intake and run records reach the emitter with the train actions", async () => {
		const records: TrainRecord[] = [];
		const train = newTrain(records);
		await train.intake(record("agent-realm", "agent-realm"));
		await train.buildRun({ run_id: "emit-run", closeouts: [{ project: "agent-realm", milestone: MILESTONE }], hourly_root: HOURLY_ROOT });
		expect(records.map((r) => r.payload.action)).toEqual(["loop.train.intake", "loop.train.run"]);
		expect(records[1]?.payload.submitted).toBe(false);
	});
});

describe("the joint anchor — registration (lesson 16: all three places)", () => {
	test("train_citation is registered as a tool, admitted as read, and fail-open in the audit policy", () => {
		const mcp = readFileSync(new URL("./mcp.ts", import.meta.url), "utf8");
		const admission = readFileSync(new URL("./admission.ts", import.meta.url), "utf8");
		const policy = readFileSync(new URL("../../audit/src/policy.ts", import.meta.url), "utf8");
		expect(mcp).toContain('"train_citation"');
		expect(admission).toContain('train_citation: "read"');
		expect(policy).toContain('"train_citation"');
	});
});

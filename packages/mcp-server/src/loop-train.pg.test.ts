/**
 * The release train's Postgres driver, proven against a real Postgres
 * with the same behaviours the in-memory driver passes
 * (`loop-train.test.ts`). These skip unless a database is given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test loop-train.pg
 *
 * The tables are the real migrations (steps 61–62). Project and run
 * names are namespaced to one run by a marker, so a shared database
 * keeps the rows the cases wrote; point the variable at a disposable
 * database.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { IndexStore } from "./index-store.ts";
import { defined } from "./test-support.ts";
import { TrainError, type LoopTrain, type TrainCloseoutRecord } from "./loop-train.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const MARKER = `ut-train-${Date.now().toString(36)}`;
const MILESTONE = `${MARKER} milestone`;

const describeLive = PG_URL ? describe : describe.skip;

function sha256Hex(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

function record(project: string): TrainCloseoutRecord {
	return {
		project,
		milestone: MILESTONE,
		treeHash: createHash("sha1").update(`tree:${project}`).digest("hex"),
		ciVerdictHash: sha256Hex(`verdict:${project}`),
	};
}

describeLive("the release train against a live index", () => {
	let index: IndexStore;
	let train: LoopTrain;

	beforeAll(async () => {
		index = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await index.migrate();
		train = index.train();
	});

	afterAll(async () => {
		await index.close().catch(() => undefined);
	});

	test("intake, immutability, a run, and a verifying citation hold over SQL", async () => {
		const projects = [`${MARKER}-realm`, `${MARKER}-substrate`, `${MARKER}-swarm`, `${MARKER}-ultrathink`];
		for (const project of projects) {
			const row = await train.intake(record(project));
			expect(row.closeout_hash).toHaveLength(64);
		}
		// Immutability holds over the real driver too.
		const moved = await train
			.intake({ ...record(projects[0] as string), treeHash: createHash("sha1").update("tree:moved").digest("hex") })
			.then(() => null)
			.catch((error: unknown) => error);
		expect(moved).toBeInstanceOf(TrainError);
		expect((moved as TrainError).rule).toBe("immutable");

		const run = await train.buildRun({
			run_id: `${MARKER}-run`,
			closeouts: projects.map((project) => ({ project, milestone: MILESTONE })),
			hourly_root: sha256Hex("hourly:pg"),
		});
		expect(run.leaves).toHaveLength(5);
		expect(run.anchor_record.submitted).toBe(false);

		const { citation, closeout } = await train.citation(projects[2] as string, MILESTONE);
		expect(citation.jointRoot).toBe(run.joint_root);
		expect(citation.position).toBe(2);
		// The stored record round-trips byte-identically (jsonb).
		expect(closeout.record).toEqual(record(projects[2] as string));

		const stored = await train.getRun(`${MARKER}-run`);
		expect(stored?.joint_root).toBe(run.joint_root);
		expect(stored?.leaves.map((leaf) => leaf.kind)).toEqual(["closeout", "closeout", "closeout", "closeout", "hourly-root"]);
	});
});

import { expect, test } from "bun:test";
import type { SQL } from "bun";
import { runRestoreProof } from "../../../../../cli/src/operations-host.ts";
import type { ProofData } from "./backup.ts";
import { host, operator, setup } from "./testkit.ts";

const BLOB = "index-20260110T000000Z.tar.gz.enc";
const bytes = new TextEncoder().encode("sealed archive");
const SHA = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const KEY = `box|${BLOB}`;

async function uploaded(world: ReturnType<typeof setup>, sha256 = SHA, snapshotTakenAt = world.at()) {
	await world.harness.create(host, "CF-OPERATIONS-12", { remoteHost: "box", blob: BLOB, sha256, sizeBytes: bytes.length, snapshotTakenAt, tables: [{ table: "graph_index", rows: 3 }] });
}

const listing = (world: ReturnType<typeof setup>, entries: { blob: string; sha256: string | null }[], pruned: string[] = []) => {
	world.advance(60);
	return world.deliver("operations.backup.listing", { remoteHost: "box", entries, pruned });
};

test("Given a verified blob deleted on the backup host, when the next verification runs, then it is missing and a warning is emitted.", async () => {
	const world = setup();
	await uploaded(world);
	await listing(world, [{ blob: BLOB, sha256: SHA }]);
	expect((await world.record("CF-OPERATIONS-12", KEY)).state).toBe("verified");
	await listing(world, []);
	expect((await world.record("CF-OPERATIONS-12", KEY)).state).toBe("missing");
	expect(world.warnings.some((summary) => summary.includes(BLOB))).toBe(true);
});

test("Given a retention prune of an old blob, when verification runs, then it is retired rather than missing.", async () => {
	const world = setup();
	await uploaded(world);
	await listing(world, [{ blob: BLOB, sha256: SHA }]);
	await listing(world, [], [BLOB]);
	expect((await world.record("CF-OPERATIONS-12", KEY)).state).toBe("retired");
});

async function drill(fetched: Uint8Array) {
	const world = setup();
	await uploaded(world);
	await listing(world, [{ blob: BLOB, sha256: SHA }]);
	let unsealed = 0;
	const outcome = await runRestoreProof(
		world.plane,
		{
			fetch: async () => fetched,
			restore: async () => {
				unsealed += 1;
				return { targetHost: "127.0.0.1", targetDatabase: "drill_scratch", tables: [{ table: "graph_index", restoredRows: 3 }] };
			},
		},
		{ remoteHost: "box", blob: BLOB, month: "2026-01", sha256: SHA },
	);
	return { outcome, unsealed, record: await world.record<ProofData>("CF-OPERATIONS-13", `${BLOB}|2026-01`) };
}

test("Given the newest verified generation, when the drill fetches and restores it, then the proof is proven with per-table counts and a duration.", async () => {
	const { outcome, record } = await drill(bytes);
	expect(outcome).toBe("proven");
	expect(record.data.tables).toEqual([{ table: "graph_index", manifestRows: 3, restoredRows: 3 }]);
	expect(record.data.durationMs).not.toBeNull();
});

test("Given one flipped byte in the fetched blob, when the digest is compared, then the proof fails before unsealing.", async () => {
	const flipped = bytes.slice();
	flipped[0] = (flipped[0] ?? 0) ^ 1;
	const { outcome, unsealed, record } = await drill(flipped);
	expect([outcome, unsealed, record.state]).toEqual(["failed", 0, "failed"]);
});

test("Given a new table created by a migration and absent from the archive list, when the sweep runs, then it is uncovered.", async () => {
	const sql = (async () => [{ dataset: "approval_state", row_estimate: "4" }, { dataset: "graph_index", row_estimate: "9" }]) as unknown as SQL;
	const world = setup({ sql });
	await world.harness.sweep();
	expect((await world.record("CF-OPERATIONS-14", "postgres|approval_state")).state).toBe("uncovered");
	expect((await world.record("CF-OPERATIONS-14", "postgres|graph_index")).state).toBe("covered");
});

test("Given an exclusion past its review date, when the sweep runs, then it is lapsed and listed as a gap.", async () => {
	const world = setup();
	await world.harness.features.create("CF-OPERATIONS-14", { store: "postgres", dataset: "scratch_cache", rowEstimate: 1 });
	await world.harness.act(operator, "CF-OPERATIONS-14", "postgres|scratch_cache", "exclude", { reason: "rebuildable", reviewBy: world.at(3600) });
	world.advance(7200);
	await world.harness.sweep();
	expect(await world.harness.query(operator, "CF-OPERATIONS-14", "gaps", {})).toMatchObject({ ok: true, result: { gaps: [{ dataset: "scratch_cache", state: "lapsed" }] } });
});

async function objective(ageSeconds: number) {
	const world = setup();
	await uploaded(world, SHA, world.at(-ageSeconds));
	await listing(world, [{ blob: BLOB, sha256: SHA }]);
	await world.harness.create(operator, "CF-OPERATIONS-15", { dataset: "graph_index", rpoSeconds: 86_400, rtoSeconds: 3600 });
	await world.harness.sweep();
	return (await world.record("CF-OPERATIONS-15", "graph_index")).state;
}

test("Given a 24 hour recovery point objective and a newest verified copy 30 hours old, when the sweep runs, then it is breached.", async () => {
	expect(await objective(30 * 3600)).toBe("breached");
});

test("Given a fresh copy but no restore proof ever, when evaluated, then it stays unmeasured.", async () => {
	expect(await objective(60)).toBe("unmeasured");
});

import { describe, expect, test } from "bun:test";
import { archivedReceipts, TOOL_RECEIPTS } from "./receipt-rows.ts";
import { F } from "./shared.ts";
import { OPERATOR, receipt, SECOND_OPERATOR, type World, world } from "./testkit.ts";

const HOUR = "2026-12-26T08:00:00.000Z";
const BEFORE = "2026-12-26T09:00:00.000Z";

function seeded(): World {
	const w = world({ features: [F.receipts, F.expiry] });
	w.anchored.add(HOUR);
	receipt(w.source, "r1", "2026-12-26T08:05:00.000Z");
	receipt(w.source, "r2", "2026-12-26T08:10:00.000Z");
	return w;
}

/** Plans, creates and seals the hour's pending receipts; returns the record key. */
async function sealed(w: World): Promise<string> {
	const planned = await w.harness.query(OPERATOR, F.receipts, "plan", { chunkStart: HOUR });
	if (!planned.ok) throw new Error(planned.error);
	const { rowsSha256, recordedUpTo } = planned.result as { rowsSha256: string; recordedUpTo: string };
	const made = await w.harness.create(OPERATOR, F.receipts, { chunkStart: HOUR, rowsSha256, recordedUpTo });
	if (!made.ok) throw new Error(made.error);
	const moved = await w.harness.act(OPERATOR, F.receipts, made.record.key, "seal");
	if (!moved.ok) throw new Error(moved.error);
	return made.record.key;
}

async function archived(w: World): Promise<string> {
	const key = await sealed(w);
	for (const step of ["commit", "verify"]) {
		const moved = await w.harness.act(OPERATOR, F.receipts, key, step);
		if (!moved.ok) throw new Error(moved.error);
	}
	return key;
}

async function approved(w: World): Promise<string> {
	const planned = await w.harness.query(OPERATOR, F.expiry, "plan", { dataset: "tool_receipts", before: BEFORE });
	if (!planned.ok) throw new Error(planned.error);
	const { planDigest } = planned.result as { planDigest: string };
	const made = await w.harness.create(OPERATOR, F.expiry, { dataset: "tool_receipts", before: BEFORE, planDigest });
	if (!made.ok) throw new Error(made.error);
	await w.harness.act(OPERATOR, F.expiry, planDigest, "approve", { planDigest });
	return planDigest;
}

const snapshots = (w: World): number => w.catalog.tables.get(TOOL_RECEIPTS.name)?.snapshots.length ?? 0;
const hot = (w: World): number => (w.source.query("SELECT count(*) AS n FROM tool_call_receipts").get() as { n: number }).n;

describe("CF-LAKEHOUSE-02 tool receipt archive", () => {
	test("Given a sealed chunk, when archived twice, then one snapshot holds its rows", async () => {
		const w = seeded();
		const key = await sealed(w);
		expect((await w.harness.act(OPERATOR, F.receipts, key, "commit")).ok).toBe(true);
		await w.harness.act(OPERATOR, F.receipts, key, "commit");
		expect(snapshots(w)).toBe(1);
		expect((await w.harness.act(OPERATOR, F.receipts, key, "verify")).ok).toBe(true);
	});

	test("Given a late receipt after commit, when detected, then it is appended in a new snapshot", async () => {
		const w = seeded();
		await archived(w);
		w.clock.ms += 60_000;
		receipt(w.source, "r3", "2026-12-26T08:30:00.000Z", w.clock.iso());
		w.clock.ms += 60_000;
		const planned = await w.harness.query(OPERATOR, F.receipts, "plan", { chunkStart: HOUR });
		expect(planned.ok && (planned.result as { rows: number }).rows).toBe(1);
		await archived(w);
		expect(snapshots(w)).toBe(2);
	});

	test("Given a digest mismatch, when verified, then the chunk is not eligible for expiry", async () => {
		const w = seeded();
		const key = await sealed(w);
		await w.harness.act(OPERATOR, F.receipts, key, "commit");
		w.source.run("UPDATE tool_call_receipts SET duration_ms = 99 WHERE receipt_id = 'r1'");
		expect((await w.harness.act(OPERATOR, F.receipts, key, "verify")).ok).toBe(false);
		const moved = await w.harness.act(OPERATOR, F.receipts, key, "mismatch");
		expect(moved.ok && moved.record.state).toBe("MISMATCHED");
		const plan = await approved(w);
		expect((await w.harness.act(SECOND_OPERATOR, F.expiry, plan, "execute")).ok).toBe(false);
		expect(hot(w)).toBe(2);
	});
});

describe("CF-LAKEHOUSE-02 replacing a mismatched snapshot", () => {
	const archivedIds = async (w: World) => (await archivedReceipts(w.lake, HOUR, BEFORE)).map((row) => row.receipt_id).sort();

	test("an archived receipt the source no longer holds survives the replacement", async () => {
		const w = seeded();
		const key = await sealed(w);
		await w.harness.act(OPERATOR, F.receipts, key, "commit");
		w.source.run("UPDATE tool_call_receipts SET duration_ms = 99 WHERE receipt_id = 'r1'");
		w.source.run("DELETE FROM tool_call_receipts WHERE receipt_id = 'r2'");
		await w.harness.act(OPERATOR, F.receipts, key, "mismatch");
		expect((await w.harness.act(OPERATOR, F.receipts, key, "replace")).ok).toBe(true);
		expect(await archivedIds(w)).toEqual(["r1", "r2"]);
	});

	test("an expired hour is never rewritten, so a replayed receipt costs no other row", async () => {
		const w = seeded();
		await archived(w);
		const plan = await approved(w);
		expect((await w.harness.act(SECOND_OPERATOR, F.expiry, plan, "execute")).ok).toBe(true);
		w.clock.ms += 60_000;
		receipt(w.source, "r1", "2026-12-26T08:05:00.000Z", w.clock.iso());
		w.clock.ms += 60_000;
		const key = await sealed(w);
		await w.harness.act(OPERATOR, F.receipts, key, "commit");
		await w.harness.act(OPERATOR, F.receipts, key, "mismatch");
		const replaced = await w.harness.act(OPERATOR, F.receipts, key, "replace");
		expect(!replaced.ok && replaced.error).toContain("expired");
		expect(await archivedIds(w)).toContain("r2");
	});
});

describe("CF-LAKEHOUSE-03 proof-gated expiry", () => {
	test("Given an unarchived chunk, when executed, then it is refused", async () => {
		const w = seeded();
		const plan = await approved(w);
		expect((await w.harness.act(SECOND_OPERATOR, F.expiry, plan, "execute")).ok).toBe(false);
		await w.harness.sweep();
		expect((await w.harness.features.get(F.expiry, plan))?.state).toBe("REFUSED");
		expect(hot(w)).toBe(2);
	});

	test("Given rows added after approval, when executed, then the digest is stale and refused", async () => {
		const w = seeded();
		await archived(w);
		const plan = await approved(w);
		receipt(w.source, "r3", "2026-12-26T08:30:00.000Z", w.clock.iso());
		const outcome = await w.harness.act(SECOND_OPERATOR, F.expiry, plan, "execute");
		expect(!outcome.ok && outcome.error).toContain("stale");
		expect(hot(w)).toBe(3);
	});

	test("Given a restore drill after expiry, when run, then anchored roots still verify", async () => {
		const w = seeded();
		await archived(w);
		const plan = await approved(w);
		expect((await w.harness.act(OPERATOR, F.expiry, plan, "execute")).ok).toBe(false);
		expect((await w.harness.act(SECOND_OPERATOR, F.expiry, plan, "execute")).ok).toBe(true);
		expect(hot(w)).toBe(0);
		expect((await w.harness.features.get(F.expiry, plan))?.state).toBe("EXPIRED");
		const drill = await w.harness.query(OPERATOR, F.expiry, "drill", { planDigest: plan });
		expect(drill.ok && (drill.result as { verified: boolean }).verified).toBe(true);
	});

	test("Given a plan that has not expired, when drilled, then the query is refused, not unavailable", async () => {
		const w = seeded();
		await archived(w);
		const plan = await approved(w);
		expect(await w.harness.query(OPERATOR, F.expiry, "drill", { planDigest: plan })).toMatchObject({ ok: false, code: "dataplane.refused" });
	});
});

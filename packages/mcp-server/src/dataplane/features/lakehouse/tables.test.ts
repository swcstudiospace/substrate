import { describe, expect, test } from "bun:test";
import { LEDGER_EVENTS, LEDGER_PERIODS } from "../../../planes/iceberg-schema.ts";
import type { OrphanData } from "./orphans.ts";
import type { PeriodData } from "./periods.ts";
import { F } from "./shared.ts";
import { OPERATOR, type World, world } from "./testkit.ts";

const DAY = 86_400_000;
const event = (id: string) => [{ session_id: "s", ts: "2026-12-27T00:00:00.000Z", event_id: id, hash: id, prev: "" }];

async function orphanStates(w: World): Promise<string[]> {
	return (await w.harness.features.list<OrphanData>(F.orphans)).map((record) => record.state);
}

/** A commit that loses to a competing writer: its data file and manifests stay, named by nothing. */
async function failedCommit(w: World): Promise<void> {
	await w.lake.append(LEDGER_EVENTS, "seed", event("a"), { commit: true });
	w.catalog.beforeCommit = async () => {
		await w.lake.append(LEDGER_EVENTS, "winner", event("b"), { commit: true });
	};
	await expect(w.lake.append(LEDGER_EVENTS, "loser", event("c"), { commit: true })).rejects.toThrow();
}

describe("CF-LAKEHOUSE-04 orphan collection", () => {
	test("Given a file from a failed commit, when past grace, then it is quarantined", async () => {
		const w = world({ features: [F.orphans] });
		await failedCommit(w);
		await w.harness.sweep();
		expect(new Set(await orphanStates(w))).toEqual(new Set(["SUSPECT"]));
		w.clock.ms += 4 * DAY;
		await w.harness.sweep();
		expect(new Set(await orphanStates(w))).toEqual(new Set(["QUARANTINED"]));
	});

	test("a sighting dated in the past still waits out the grace period", async () => {
		const w = world({ features: [F.orphans] });
		await failedCommit(w);
		await w.harness.sweep();
		const [found] = await w.harness.features.list<OrphanData>(F.orphans);
		const made = await w.harness.create(OPERATOR, F.orphans, { objectKey: found?.data.key ?? "", bytes: 1, firstSeenAt: "2026-01-01T00:00:00.000Z" });
		if (!made.ok) throw new Error(made.error);
		await w.harness.act(OPERATOR, F.orphans, made.record.key, "suspect");
		expect((await w.harness.act(OPERATOR, F.orphans, made.record.key, "quarantine")).ok).toBe(false);
	});

	test("Given a writer committing during the scan, when rechecked, then its files are REFERENCED", async () => {
		const w = world({ features: [F.orphans] });
		await w.lake.append(LEDGER_EVENTS, "seed", event("a"), { commit: true });
		w.catalog.beforeCommit = () => w.harness.sweep();
		await w.lake.append(LEDGER_EVENTS, "slow", event("b"), { commit: true });
		expect(await orphanStates(w)).toContain("SUSPECT");
		await w.harness.sweep();
		expect(new Set(await orphanStates(w))).toEqual(new Set(["REFERENCED"]));
	});

	test("Given the catalog unreachable, when run, then nothing changes", async () => {
		const w = world({ features: [F.orphans] });
		await failedCommit(w);
		await w.harness.sweep();
		const objects = w.bucket.map.size;
		w.clock.ms += 4 * DAY;
		w.catalog.failWith = 503;
		await w.harness.sweep().catch(() => undefined);
		expect(new Set(await orphanStates(w))).toEqual(new Set(["SUSPECT"]));
		expect(w.bucket.map.size).toBe(objects);
	});
});

async function window(w: World, fromHour: string, toHour: string): Promise<string> {
	const made = await w.harness.create(OPERATOR, F.periods, { fromHour, toHour });
	if (!made.ok) throw new Error(made.error);
	return made.record.key;
}

const at = (hour: number): string => `2026-12-27T${String(hour).padStart(2, "0")}:00:00.000Z`;

function anchoredHours(): World {
	const w = world({ features: [F.periods] });
	for (const hour of [8, 9, 10]) w.anchored.add(at(hour));
	return w;
}

describe("CF-LAKEHOUSE-05 period writer", () => {
	test("Given an hour already written, when a wider window is requested, then it is rejected naming the hour", async () => {
		const w = anchoredHours();
		const first = await window(w, at(8), at(10));
		await w.harness.act(OPERATOR, F.periods, first, "reserve");
		expect((await w.harness.act(OPERATOR, F.periods, first, "write")).ok).toBe(true);
		const wider = await window(w, at(7), at(11));
		const refused = await w.harness.act(OPERATOR, F.periods, wider, "reserve");
		expect(!refused.ok && refused.error).toContain(at(8));
		const rejected = await w.harness.act<PeriodData>(OPERATOR, F.periods, wider, "reject");
		expect(rejected.ok && rejected.record.data.conflictHour).toBe(at(8));
	});

	test("a window with an hour still unanchored is not marked written, and nothing of it is appended", async () => {
		const w = anchoredHours();
		const key = await window(w, at(9), at(12));
		await w.harness.act(OPERATOR, F.periods, key, "reserve");
		const written = await w.harness.act(OPERATOR, F.periods, key, "write");
		expect(!written.ok && written.error).toContain(at(11));
		expect((await w.harness.features.get(F.periods, key))?.state).toBe("RESERVED");
		w.anchored.add(at(11));
		expect((await w.harness.act(OPERATOR, F.periods, key, "write")).ok).toBe(true);
	});

	test("Given two writers with overlapping windows, when both reserve, then one succeeds", async () => {
		const w = anchoredHours();
		const a = await window(w, at(8), at(10));
		w.clock.ms += 1;
		const b = await window(w, at(9), at(11));
		const outcomes = await Promise.all([a, b].map((key) => w.harness.act(OPERATOR, F.periods, key, "reserve")));
		expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
	});

	test("Given a crash after commit, when retried, then the snapshot is found and not repeated", async () => {
		const w = anchoredHours();
		const key = await window(w, at(8), at(10));
		await w.harness.act(OPERATOR, F.periods, key, "reserve");
		// The writer died after its commit: the batch is in the table, the record still RESERVED.
		const row = { period_start: at(8), period_end: at(9), grain: "hour", root: "r", event_count: 2, tx_sig: null, cluster: null, verdict: "anchored", archive_sha256: null, archived_at: null };
		await w.lake.append(LEDGER_PERIODS, `hours.${at(8)}.${at(10)}`, [row], { commit: true });
		const moved = await w.harness.act(OPERATOR, F.periods, key, "write");
		expect(moved.ok && moved.record.state).toBe("WRITTEN");
		expect(w.catalog.tables.get(LEDGER_PERIODS.name)?.snapshots).toHaveLength(1);
	});
});

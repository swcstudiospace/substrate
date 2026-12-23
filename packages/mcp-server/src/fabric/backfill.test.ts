import { describe, expect, test } from "bun:test";
import { BACKFILL_PLANES, type BackfillItem, type BackfillPorts, compareCursors, runBackfill } from "./backfill.ts";

const START = Date.parse("2026-12-20T00:00:00.000Z");
const at = (i: number): string => new Date(START + i * 1000).toISOString();
const source = (count: number): BackfillItem<number>[] => Array.from({ length: count }, (_, i) => ({ contentHash: `h${i}`, at: at(i), row: i }));

class FakePlane implements BackfillPorts<number> {
	readonly held: string[] = [];
	saved: string | null = null;
	writes = 0;
	/** Crash seams: after the write lands but before the cursor is saved, or before the write. */
	crashOnSave = 0;
	crashOnWrite = 0;
	constructor(private readonly rows: readonly BackfillItem<number>[]) {}
	async page(cursor: string | null, limit: number) {
		const from = cursor === null ? 0 : Number(cursor);
		const items = this.rows.slice(from, from + limit);
		return { items, cursor: items.length === 0 ? null : String(from + items.length) };
	}
	async existing(items: readonly BackfillItem<number>[]) {
		return new Set(items.map((item) => item.contentHash).filter((hash) => this.held.includes(hash)));
	}
	async write(items: readonly BackfillItem<number>[]) {
		this.writes += 1;
		if (this.crashOnWrite === this.writes) throw new Error("plane down");
		this.held.push(...items.map((item) => item.contentHash));
		return items.length;
	}
	async loadCursor() {
		return this.saved;
	}
	async saveCursor(cursor: string) {
		if (this.crashOnSave > 0 && this.writes === this.crashOnSave) {
			this.crashOnSave = 0;
			throw new Error("killed before the cursor was saved");
		}
		this.saved = cursor;
	}
}

describe("bounded resumable backfill (XFD-39)", () => {
	for (const plane of BACKFILL_PLANES) {
		test(`${plane}: a dry run lists rows and ranges and writes nothing`, async () => {
			const fake = new FakePlane(source(5));
			fake.held.push("h0");
			const report = await runBackfill(plane, fake, { apply: false, batch: 2 });
			expect(report).toEqual({
				plane,
				mode: "dry-run",
				resumed: false,
				ranges: [{ from: at(0), to: at(1), rows: 2, fresh: 1 }, { from: at(2), to: at(3), rows: 2, fresh: 2 }, { from: at(4), to: at(4), rows: 1, fresh: 1 }],
				rows: 5,
				fresh: 4,
				written: 0,
				duplicates: 1,
				stopped: "exhausted",
				complete: true,
			});
			expect([fake.writes, fake.saved, fake.held.length]).toEqual([0, null, 1]);
		});
	}

	test("a run killed between the write and the cursor save resumes without duplicating a content hash", async () => {
		const fake = new FakePlane(source(7));
		fake.crashOnSave = 2;
		const first = await runBackfill("databend", fake, { apply: true, batch: 2 });
		expect(first).toMatchObject({ stopped: "cursor-failed", complete: false });
		// The second page landed, but the cursor still points before it.
		expect([fake.held.length, fake.saved]).toEqual([4, "2"]);
		const second = await runBackfill("databend", fake, { apply: true, batch: 2 });
		expect(second).toMatchObject({ resumed: true, stopped: "exhausted", written: 3, duplicates: 2 });
		expect([...fake.held].sort()).toEqual(source(7).map((item) => item.contentHash));
		expect(new Set(fake.held).size).toBe(fake.held.length);
	});

	test("a failed write moves no cursor, so the resume writes that page", async () => {
		const fake = new FakePlane(source(4));
		fake.crashOnWrite = 2;
		expect(await runBackfill("qdrant", fake, { apply: true, batch: 2 })).toMatchObject({ stopped: "plane-failed", written: 2 });
		expect(fake.saved).toBe("2");
		expect(await runBackfill("qdrant", fake, { apply: true, batch: 2 })).toMatchObject({ written: 2, complete: true });
		expect(new Set(fake.held).size).toBe(4);
	});

	test("the row cap bounds one run and the next continues; a repeated source row is written once", async () => {
		const rows = source(5);
		const fake = new FakePlane([...rows.slice(0, 2), rows[0] as BackfillItem<number>, ...rows.slice(2)]);
		expect(await runBackfill("iceberg", fake, { apply: true, batch: 2, maxRows: 3 })).toMatchObject({ rows: 3, written: 2, duplicates: 1, stopped: "row-cap", complete: false });
		expect(await runBackfill("iceberg", fake, { apply: true, batch: 2, maxRows: 100 })).toMatchObject({ rows: 3, written: 3, complete: true });
		expect(new Set(fake.held).size).toBe(5);
	});

	test("a final page with a null cursor is processed, not discarded", async () => {
		const fake = new FakePlane(source(3));
		fake.page = async (_cursor, limit) => ({ items: source(3).slice(0, limit), cursor: null });
		expect(await runBackfill("databend", fake, { apply: true, batch: 10 })).toMatchObject({ rows: 3, written: 3, complete: true, stopped: "exhausted" });
		expect(fake.held).toEqual(["h0", "h1", "h2"]);
		expect(fake.saved).toBeNull();
	});

	test("cursor order is per-source: numeric 2 -> 10 advances, instant tuples compare by instant then id", () => {
		expect(compareCursors("2", "10")).toBeLessThan(0);
		expect(compareCursors("2026-12-20T00:00:00.000Z|evt_2", "2026-12-20T00:00:01.000Z|evt_1")).toBeLessThan(0);
		expect(compareCursors("2026-12-20T00:00:01.000Z|a", "2026-12-20T00:00:00.000Z|z")).toBeGreaterThan(0);
	});

	test("a source that throws or does not advance stops the run; bad bounds are refused", async () => {
		const stuck = new FakePlane(source(3));
		stuck.page = async () => ({ items: source(1), cursor: "same" });
		expect((await runBackfill("clickhouse", stuck, { apply: false })).stopped).toBe("source-failed");
		const down = new FakePlane(source(3));
		down.page = () => Promise.reject(new Error("source down"));
		expect((await runBackfill("clickhouse", down, { apply: false })).stopped).toBe("source-failed");
		expect(runBackfill("clickhouse", down, { apply: false, maxRows: 0 })).rejects.toThrow(RangeError);
	});
});

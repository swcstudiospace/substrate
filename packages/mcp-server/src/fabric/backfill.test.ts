import { describe, expect, test } from "bun:test";
import { BACKFILL_PLANES, type BackfillItem, type BackfillPorts, runBackfill } from "./backfill.ts";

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

	test("a plane that refuses part of a page stops the run and moves no cursor past the refused rows", async () => {
		const fake = new FakePlane(source(4));
		const realWrite = fake.write.bind(fake);
		fake.write = async (items) => Math.max(0, (await realWrite(items.slice(0, 1))) - 0) && 1;
		const report = await runBackfill("databend", fake, { apply: true, batch: 2 });
		expect(report).toMatchObject({ stopped: "plane-failed", complete: false, written: 1 });
		expect(fake.saved).toBeNull();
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

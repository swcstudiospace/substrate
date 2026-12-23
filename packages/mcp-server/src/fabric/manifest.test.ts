import { describe, expect, test } from "bun:test";
import { sha256Hex } from "../event.ts";
import { MANIFEST_HASHES_MAX, MANIFEST_STORES, type ManifestRead, type ManifestReads, type ManifestRow, type ManifestStore, tripleCheck, verifyManifests } from "./manifest.ts";

const PERIOD = "2026-12-20";
const START = Date.parse(`${PERIOD}T00:00:00.000Z`);
const NOW = START + 2 * 86_400_000;
const h = (seed: string): string => sha256Hex(seed);

const events = (count = 4): ManifestRow[] => Array.from({ length: count }, (_, i) => ({ id: `evt_${i}`, tsMs: START + i * 1000, hash: h(`body ${i}`) }));
/** The ledger and its mirror return whole events, so they also answer what the body hashes to now. */
const whole = (rows: ManifestRow[]): ManifestRow[] => rows.map((row) => ({ ...row, recomputed: row.hash }));
const read = (rows: readonly ManifestRow[], over: { truncated?: boolean; viewBreaks?: number | null } = {}): ManifestRead => ({ state: "read", rows, truncated: false, ...over });
const agreeing = (): ManifestReads => ({ greptime: read(whole(events())), timescale: read(whole(events())), databend: read(events(), { viewBreaks: 0 }), iceberg: read(events()) });

/** Alters the third event's hash in one store. For a store that returns bodies the body stays, so the row is damaged. */
function corrupt(reads: ManifestReads, store: ManifestStore): ManifestReads {
	const target = reads[store];
	if (target.state !== "read") throw new Error("not a read store");
	return { ...reads, [store]: { ...target, rows: target.rows.map((row, i) => (i === 2 ? { ...row, hash: h(`tampered in ${store}`) } : row)) } };
}

describe("content-hash verifier (XFD-31)", () => {
	test("four stores that agree are clean, with a verdict each", () => {
		const report = verifyManifests(PERIOD, agreeing(), NOW);
		expect(report.clean).toBe(true);
		expect(report.reference).toBe("greptime");
		expect(report.stores.map((row) => [row.store, row.verdict, row.compared])).toEqual([["greptime", "match", 0], ["timescale", "match", 4], ["databend", "match", 4], ["iceberg", "match", 4]]);
	});

	for (const store of MANIFEST_STORES) {
		test(`one injected mismatch in ${store} is counted against ${store} alone, by hash`, () => {
			const report = verifyManifests(PERIOD, corrupt(agreeing(), store), NOW);
			expect(report.clean).toBe(false);
			const row = report.stores.find((entry) => entry.store === store);
			expect(row?.verdict).toBe("mismatch");
			expect(row?.hashes).toEqual([h(`tampered in ${store}`)]);
			expect(report.stores.filter((entry) => entry.verdict === "mismatch").map((entry) => entry.store)).toEqual([store]);
			// A damaged ledger row judges nobody: its copies are reported unjudged, not wrong.
			if (store === "greptime") expect(report.stores.slice(1).map((entry) => [entry.verdict, entry.unjudged])).toEqual([["incomplete", 1], ["incomplete", 1], ["incomplete", 1]]);
		});
	}

	test("a row both damaged and differing is counted once, as damaged", () => {
		const report = verifyManifests(PERIOD, corrupt(agreeing(), "timescale"), NOW);
		const timescale = report.stores.find((entry) => entry.store === "timescale");
		expect(timescale?.mismatches).toEqual({ total: 1, missing: 0, extra: 0, differing: 0, damaged: 1, conflicting: 0 });
		expect(report.mismatches).toBe(1);
	});

	test("a damaged extra row counts as extra, not only as damaged", () => {
		const rows = events();
		const reads: ManifestReads = { ...agreeing(), databend: read([...rows, { id: "evt_extra", tsMs: START, hash: h("extra"), recomputed: h("other") }]) };
		const databend = verifyManifests(PERIOD, reads, NOW).stores.find((row) => row.store === "databend");
		expect(databend?.mismatches).toEqual({ total: 2, missing: 0, extra: 1, differing: 0, damaged: 1, conflicting: 0 });
	});

	test("missing, extra and conflicting rows are told apart", () => {
		const rows = events();
		const reads: ManifestReads = {
			...agreeing(),
			timescale: read(whole(rows.slice(1))),
			databend: read([...rows, { id: "evt_extra", tsMs: START, hash: h("extra") }]),
			iceberg: read([...rows, { ...(rows[0] as ManifestRow), hash: h("second copy") }]),
		};
		const [, timescale, databend, iceberg] = verifyManifests(PERIOD, reads, NOW).stores;
		expect(timescale?.mismatches).toEqual({ total: 1, missing: 1, extra: 0, differing: 0, damaged: 0, conflicting: 0 });
		expect(timescale?.hashes).toEqual([h("body 0")]);
		expect(databend?.mismatches).toEqual({ total: 1, missing: 0, extra: 1, differing: 0, damaged: 0, conflicting: 0 });
		expect(iceberg?.mismatches).toEqual({ total: 1, missing: 0, extra: 0, differing: 0, damaged: 0, conflicting: 1 });
	});

	test("a truncated, failed or unhashed store is never a match, and an absent one says so", () => {
		const reads: ManifestReads = {
			greptime: read(whole(events())),
			timescale: read(whole(events(2)), { truncated: true }),
			databend: read(events().map((row, i) => (i === 0 ? { ...row, hash: "" } : row))),
			iceberg: { state: "off", reason: "no plane built" },
		};
		const report = verifyManifests(PERIOD, reads, NOW);
		expect(report.stores.map((row) => row.verdict)).toEqual(["match", "incomplete", "incomplete", "off"]);
		expect(report.mismatches).toBe(0);
		expect(report.clean).toBe(false);
		expect(verifyManifests(PERIOD, { ...agreeing(), databend: { state: "failed", reason: "timeout" } }, NOW).clean).toBe(false);
	});

	test("with the ledger unread its mirror is the reference; with neither, nothing is judged clean", () => {
		const failed: ManifestRead = { state: "failed", reason: "unavailable" };
		expect(verifyManifests(PERIOD, { ...agreeing(), greptime: failed }, NOW).reference).toBe("timescale");
		const blind = verifyManifests(PERIOD, { ...agreeing(), greptime: failed, timescale: failed }, NOW);
		expect(blind.reference).toBeNull();
		expect(blind.clean).toBe(false);
		expect(blind.stores.slice(2).map((row) => row.verdict)).toEqual(["incomplete", "incomplete"]);
	});

	test("one store alone proves nothing", () => {
		const off: ManifestRead = { state: "off", reason: "unset" };
		expect(verifyManifests(PERIOD, { greptime: read(whole(events())), timescale: off, databend: off, iceberg: off }, NOW).clean).toBe(false);
	});

	test("the report names hashes only: no id or malformed cell reaches it, and the list is capped", () => {
		const rows = events(MANIFEST_HASHES_MAX + 5);
		const reads: ManifestReads = { ...agreeing(), greptime: read(whole(rows)), databend: read([{ ...(rows[0] as ManifestRow), hash: "secret text in a hash column" }]) };
		const report = verifyManifests(PERIOD, reads, NOW);
		const text = JSON.stringify(report);
		expect(text).not.toContain("evt_");
		expect(text).not.toContain("secret text");
		const databend = report.stores.find((row) => row.store === "databend");
		expect(databend?.mismatches.total).toBe(MANIFEST_HASHES_MAX + 5);
		expect(databend?.hashes).toHaveLength(MANIFEST_HASHES_MAX);
	});

	test("rows stamped ahead of the read are counted as degraded-skew (XFD-37)", () => {
		const report = verifyManifests(PERIOD, agreeing(), START - 60_000);
		expect(report.stores.every((row) => row.degradedSkew === 4)).toBe(true);
	});
});

describe("triple-check (XFD-36)", () => {
	test("three legs that agree on head and count", () => {
		const report = tripleCheck(PERIOD, agreeing());
		expect(report.verdict).toBe("agree");
		expect(report.legs.map((leg) => [leg.count, leg.head])).toEqual(Array.from({ length: 3 }, () => [4, h("body 3")]));
	});

	test("the exact diverging leg is named, whichever it is", () => {
		const short = read(events(3));
		expect(tripleCheck(PERIOD, { ...agreeing(), databend: short }).diverging).toEqual([{ leg: "databend", on: ["count", "head"] }]);
		expect(tripleCheck(PERIOD, { ...agreeing(), iceberg: short }).diverging).toEqual([{ leg: "iceberg", on: ["count", "head"] }]);
		// Two derived copies agree against the ledger: the ledger is the odd one out.
		expect(tripleCheck(PERIOD, { ...agreeing(), greptime: read(whole(events(3))) }).diverging).toEqual([{ leg: "ledger", on: ["count", "head"] }]);
	});

	test("a head that differs at equal counts, a broken chain view and a damaged ledger row each name their leg", () => {
		const moved = events().map((row, i) => (i === 3 ? { ...row, hash: h("other head") } : row));
		expect(tripleCheck(PERIOD, { ...agreeing(), iceberg: read(moved) }).diverging).toEqual([{ leg: "iceberg", on: ["head"] }]);
		expect(tripleCheck(PERIOD, { ...agreeing(), databend: read(events(), { viewBreaks: 2 }) }).diverging).toEqual([{ leg: "databend", on: ["chain"] }]);
		expect(tripleCheck(PERIOD, corrupt(agreeing(), "greptime")).diverging).toEqual([{ leg: "ledger", on: ["damaged"] }]);
	});

	test("all three differing falls back to the ledger as the authority", () => {
		const report = tripleCheck(PERIOD, { ...agreeing(), databend: read(events(3)), iceberg: read(events(2)) });
		expect(report.diverging.map((entry) => entry.leg)).toEqual(["databend", "iceberg"]);
	});

	test("an absent leg is partial, never agreement; fewer than two whole reads is unavailable", () => {
		const off: ManifestRead = { state: "off", reason: "no plane built" };
		expect(tripleCheck(PERIOD, { ...agreeing(), iceberg: off }).verdict).toBe("partial");
		expect(tripleCheck(PERIOD, { ...agreeing(), iceberg: off, databend: read(events(2), { truncated: true }) }).verdict).toBe("unavailable");
		expect(tripleCheck(PERIOD, { ...agreeing(), iceberg: off, databend: read(events(3)) })).toMatchObject({ verdict: "diverged", diverging: [{ leg: "databend" }] });
		// Two derived legs disagree and the ledger was not read: neither is blamed over the other.
		expect(tripleCheck(PERIOD, { ...agreeing(), greptime: off, databend: read(events(3)) }).diverging.map((entry) => entry.leg)).toEqual(["databend", "iceberg"]);
	});

	test("with no majority and no ledger, only the fields that differ name both legs", () => {
		const off: ManifestRead = { state: "off", reason: "no plane built" };
		const all = events();
		const shortSameHead = read([all[0] as ManifestRow, all[1] as ManifestRow, all[3] as ManifestRow]);
		expect(tripleCheck(PERIOD, { ...agreeing(), greptime: off, databend: shortSameHead }).diverging).toEqual([
			{ leg: "databend", on: ["count"] },
			{ leg: "iceberg", on: ["count"] },
		]);
		const moved = events().map((row, i) => (i === 3 ? { ...row, hash: h("other head") } : row));
		expect(tripleCheck(PERIOD, { ...agreeing(), greptime: off, databend: read(moved) }).diverging).toEqual([
			{ leg: "databend", on: ["head"] },
			{ leg: "iceberg", on: ["head"] },
		]);
	});

	test("a conflicting duplicate copy diverges even when count and head agree", () => {
		const rows = events();
		const conflicting = read([...rows, { ...(rows[0] as ManifestRow), hash: h("second copy") }]);
		expect(tripleCheck(PERIOD, { ...agreeing(), iceberg: conflicting }).diverging).toEqual([{ leg: "iceberg", on: ["conflicting"] }]);
	});

	test("an empty period agrees", () => {
		expect(tripleCheck(PERIOD, { greptime: read([]), timescale: read([]), databend: read([]), iceberg: read([]) }).verdict).toBe("agree");
	});

	test("different malformed head hashes diverge instead of agreeing on the placeholder", () => {
		const rows = events();
		const withHead = (hash: string) => read(rows.map((row, i) => (i === rows.length - 1 ? { ...row, hash } : row)));
		const report = tripleCheck(PERIOD, { greptime: read(whole(rows)), timescale: read(whole(rows)), databend: withHead("not-a-hash-a"), iceberg: withHead("not-a-hash-b") });
		expect(report.verdict).toBe("diverged");
		expect(report.diverging).toEqual([
			{ leg: "databend", on: ["head"] },
			{ leg: "iceberg", on: ["head"] },
		]);
		const emptyVsMalformed = tripleCheck(PERIOD, { greptime: read(whole(rows)), timescale: read(whole(rows)), databend: withHead(""), iceberg: withHead("not-a-hash-b") });
		expect(emptyVsMalformed.verdict).toBe("diverged");
	});
});

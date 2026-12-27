import { describe, expect, test } from "bun:test";
import { scopeLinkageRows, summarizeLinkage, type LinkageRow, type RawLinkageRow } from "./memory-linkage-audit.ts";

const row = (over: Partial<LinkageRow>): LinkageRow => ({
	id: "e1",
	scope: "global",
	kind: "fact",
	writer: "muse",
	created: "2026-12-27T00:00:00.000Z",
	session_id: null,
	graph_id: null,
	...over,
});

describe("W5-F7 linkage audit classifier", () => {
	test("an entry with a session_id is linked; null and blank are unlinked and named", () => {
		const audit = summarizeLinkage([
			row({ id: "a", session_id: "ls_123" }),
			row({ id: "b", session_id: null }),
			row({ id: "c", session_id: "  " }),
		]);
		expect(audit.total).toBe(3);
		expect(audit.linked).toBe(1);
		expect(audit.unlinked.map((r) => r.id)).toEqual(["b", "c"]);
	});

	test("an empty population audits clean", () => {
		expect(summarizeLinkage([])).toEqual({ total: 0, linked: 0, unlinked: [] });
	});
});

describe("W5-F7 linkage audit date scoping (--since)", () => {
	const raw = (id: string, created: RawLinkageRow["created"]): RawLinkageRow => ({ ...row({ id }), created });
	const since = "2026-12-27T00:00:00.000Z";

	test("created is normalized to an ISO instant, and since compares instants, not spellings", () => {
		const scoped = scopeLinkageRows(
			[raw("before", "2026-12-26T23:59:59Z"), raw("at", "2026-12-27T00:00:00Z"), raw("offset", new Date("2026-12-27T01:00:00+01:00")), raw("after", "2026-12-27T00:00:01Z")],
			since,
		);
		expect(scoped.rows.map((r) => [r.id, r.created])).toEqual([
			["at", since],
			["offset", since],
			["after", "2026-12-27T00:00:01.000Z"],
		]);
		expect(scoped.undated).toEqual([]);
	});

	test("a null or unparseable created is undated, named, and left out of the since count instead of reading as 1970", () => {
		const scoped = scopeLinkageRows([raw("dated", "2026-12-28T00:00:00Z"), raw("nil", null), raw("junk", "not a date")], since);
		expect(scoped.rows.map((r) => [r.id, r.created])).toEqual([["dated", "2026-12-28T00:00:00.000Z"]]);
		expect(summarizeLinkage(scoped.rows).total).toBe(1);
		expect(scoped.undated).toEqual([
			{ id: "nil", reason: "null" },
			{ id: "junk", reason: "unparseable" },
		]);
	});

	test("without since every row is kept; an undated row keeps its raw string, and an invalid Date becomes null, never \"Invalid Date\"", () => {
		const scoped = scopeLinkageRows([raw("old", "1999-01-01T00:00:00Z"), raw("nil", null), raw("junk", "not a date"), raw("bad", new Date("nope"))]);
		expect(scoped.rows.map((r) => [r.id, r.created])).toEqual([
			["old", "1999-01-01T00:00:00.000Z"],
			["nil", null],
			["junk", "not a date"],
			["bad", null],
		]);
		expect(scoped.undated).toEqual([
			{ id: "nil", reason: "null" },
			{ id: "junk", reason: "unparseable" },
			{ id: "bad", reason: "unparseable" },
		]);
	});
});

import { describe, expect, test } from "bun:test";
import { summarizeLinkage, type LinkageRow } from "./memory-linkage-audit.ts";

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

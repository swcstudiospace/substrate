import { describe, expect, test } from "bun:test";
import { CLOSED_SUBJECT, distil, isBlackboardKind, parseBlackboardMode, PROMOTION_MAX } from "./blackboard.ts";
import type { MemoryEntry } from "./types.ts";

let n = 0;
function entry(over: Partial<MemoryEntry>): MemoryEntry {
	n += 1;
	return { id: `m${n}`, scope: "graph:prog-1", kind: "fact", text: `text ${n}`, writer: "omp", actor: "agent", trust: "agent-claimed", ttl: "graph", created: `2026-12-19T00:00:${String(n % 60).padStart(2, "0")}.000Z`, version: 1, entry_hash: "h", needs_reverification: false, ...over } as MemoryEntry;
}

describe("mode and kinds", () => {
	test("off unless shadow or enforce; a board takes decision, fact, warning and todo", () => {
		expect(["", "on", " SHADOW", "Enforce"].map(parseBlackboardMode)).toEqual(["off", "off", "shadow", "enforce"]);
		expect(["decision", "fact", "warning", "todo"].every(isBlackboardKind)).toBe(true);
		expect(isBlackboardKind("handoff")).toBe(false);
	});
});

describe("distil", () => {
	test("the newest entry of each (kind, subject) is promoted; older ones are counted, not dropped silently", () => {
		const older = entry({ subject: "api", text: "v1", created: "2026-12-19T01:00:00.000Z" });
		const newer = entry({ subject: "api", text: "v2", created: "2026-12-19T02:00:00.000Z" });
		const plan = distil("prog-1", "graph:prog-1", [older, newer]);
		expect(plan.promotions.map((p) => p.source_id)).toEqual([newer.id]);
		expect(plan.skipped.superseded_by_newer).toBe(1);
		expect(plan.promotions[0]?.subject).toBe("bb:prog-1:api");
		expect(plan.promotions[0]?.text).toContain("v2");
		expect(plan.promotions[0]?.text).toContain(`entry ${newer.id}, by omp`);
	});
	test("the plan does not depend on read order; ties break by id", () => {
		const a = entry({ subject: "s", created: "2026-12-19T01:00:00.000Z" });
		const b = entry({ subject: "s", created: "2026-12-19T01:00:00.000Z" });
		expect(distil("p", "graph:p", [a, b]).promotions.map((p) => p.source_id)).toEqual(distil("p", "graph:p", [b, a]).promotions.map((p) => p.source_id));
	});
	test("a todo and the closed marker are not promoted; a subject-less entry is, each; the same subject under another kind is its own", () => {
		const plan = distil("p", "graph:p", [entry({ kind: "todo", subject: "t" }), entry({ subject: CLOSED_SUBJECT }), entry({ text: "no subject a" }), entry({ text: "no subject b" }), entry({ kind: "decision", subject: "x" }), entry({ kind: "warning", subject: "x" })]);
		expect(plan.promotions).toHaveLength(4);
		expect(plan.skipped).toMatchObject({ todo: 1, marker: 1 });
		expect(plan.promotions.filter((p) => p.subject === null)).toHaveLength(2);
	});
	test("the idempotency key names the board and the source entry, so a re-run writes nothing twice", () => {
		const e = entry({ subject: "s" });
		expect(distil("p", "graph:p", [e]).promotions[0]?.idempotency_key).toBe(`blackboard:graph:p:${e.id}`);
	});
	test("over-long text is cut to leave room for the footer and flagged; past the cap the rest are counted", () => {
		const long = entry({ subject: "long", text: "x".repeat(4000) });
		const promoted = distil("p", "graph:p", [long]).promotions[0];
		expect(promoted?.truncated).toBe(true);
		expect((promoted?.text.length ?? 0) <= 4000).toBe(true);
		const many = Array.from({ length: PROMOTION_MAX + 5 }, (_, i) => entry({ subject: `s${i}` }));
		const plan = distil("p", "graph:p", many);
		expect(plan.promotions).toHaveLength(PROMOTION_MAX);
		expect(plan.skipped.over_cap).toBe(5);
	});
});

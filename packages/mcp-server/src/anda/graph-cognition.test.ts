import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
	STEERING_STATES,
	attentionDirectives,
	docJoinKey,
	docObserveInputs,
	graphEventObserve,
	recallQueryForDirective,
	steeringObserveInput,
	summarizeDirectiveOutcomes,
	type DocReference,
} from "./graph-cognition.ts";
import type { AttentionItem, RecallHit } from "./port.ts";

const HASH_A = "a".repeat(64);
const HASH_B = "0123456789abcdef".repeat(4);
const SURFACE = "docs-search";

function doc(overrides: Partial<DocReference> = {}): DocReference {
	return { path: "docs/nexus.md", contentSha256: HASH_A, title: "Nexus", excerpt: "how memory forms", ...overrides };
}

function item(id: string, dueAt: string | null, overrides: Partial<AttentionItem> = {}): AttentionItem {
	return { kind: "commitment", id, text: `attend ${id}`, dueAt, ...overrides };
}

function hit(actor: string | null): RecallHit {
	return { concept: "directive", text: "outcome", score: 1, actor, provenance: null };
}

describe("F6 docObserveInputs / docJoinKey", () => {
	test("forms one exact observation in the surface space", () => {
		expect(docObserveInputs([doc()], SURFACE)).toEqual([
			{
				space: "sub-docs-search",
				text: `doc docs/nexus.md sha256:${HASH_A} — Nexus: how memory forms`,
				actor: SURFACE,
				idempotencyKey: `doc:${createHash("sha256").update(`docs/nexus.md${HASH_A}`).digest("hex")}`,
			},
		]);
	});

	test("docJoinKey is sha256 hex over path+hash and is path-sensitive", () => {
		expect(docJoinKey("docs/nexus.md", HASH_A)).toBe(
			createHash("sha256").update(`docs/nexus.md${HASH_A}`).digest("hex"),
		);
		expect(docJoinKey("docs/other.md", HASH_A)).not.toBe(docJoinKey("docs/nexus.md", HASH_A));
		expect(docJoinKey("docs/nexus.md", HASH_B)).not.toBe(docJoinKey("docs/nexus.md", HASH_A));
	});

	test("null, empty and invalid surfaces yield no observations; empty input yields []", () => {
		expect(docObserveInputs([doc()], null)).toEqual([]);
		expect(docObserveInputs([doc()], "")).toEqual([]);
		expect(docObserveInputs([doc()], "Bad Surface")).toEqual([]);
		expect(docObserveInputs([doc()], "-leading-dash")).toEqual([]);
		expect(docObserveInputs([], SURFACE)).toEqual([]);
	});

	test("skips invalid hashes but keeps an uppercase 64-hex hash", () => {
		const inputs = docObserveInputs(
			[
				doc({ path: "short.md", contentSha256: "abc123" }),
				doc({ path: "nonhex.md", contentSha256: "g".repeat(64) }),
				doc({ path: "long.md", contentSha256: `${HASH_A}0` }),
				doc({ path: "upper.md", contentSha256: HASH_B.toUpperCase() }),
			],
			SURFACE,
		);
		expect(inputs.map((input) => input.text)).toEqual([
			`doc upper.md sha256:${HASH_B.toUpperCase()} — Nexus: how memory forms`,
		]);
	});

	test("dedupes duplicate (path, hash) first-wins; a different path or hash is kept", () => {
		const inputs = docObserveInputs(
			[
				doc({ title: "First" }),
				doc({ title: "Second", excerpt: "ignored" }),
				doc({ path: "docs/other.md" }),
				doc({ contentSha256: HASH_B }),
			],
			SURFACE,
		);
		expect(inputs).toHaveLength(3);
		expect(inputs[0]?.text).toBe(`doc docs/nexus.md sha256:${HASH_A} — First: how memory forms`);
		expect(inputs[1]?.text).toContain("doc docs/other.md ");
		expect(inputs[2]?.text).toContain(`sha256:${HASH_B}`);
	});

	test("text is single-line and capped at 20000 with the excerpt truncated to fit", () => {
		const [input] = docObserveInputs(
			[doc({ title: "Line\nBreak", excerpt: `first\r\nsecond ${"x".repeat(30_000)}` })],
			SURFACE,
		);
		const prefix = `doc docs/nexus.md sha256:${HASH_A} — Line Break: first second `;
		expect(input?.text).not.toContain("\n");
		expect(input?.text).not.toContain("\r");
		expect(input?.text).toHaveLength(20_000);
		expect(input?.text).toBe(`${prefix}${"x".repeat(20_000 - prefix.length)}`);
	});
});

describe("F7 graphEventObserve", () => {
	test("each kind forms its exact Commitment observation", () => {
		const base = { graphId: "g-1", nodeId: "n-2", surface: "planner", summary: "wire the nexus" };
		expect(graphEventObserve({ kind: "graph_claim", ...base })).toEqual({
			space: "sub-planner",
			text: "commitment open graph g-1 node n-2 by planner: wire the nexus",
			actor: "planner",
			idempotencyKey: "graph:graph_claim:g-1:n-2",
		});
		expect(graphEventObserve({ kind: "graph_complete", ...base })?.text).toBe(
			"commitment done graph g-1 node n-2 by planner: wire the nexus",
		);
		expect(graphEventObserve({ kind: "graph_complete", ...base })?.idempotencyKey).toBe(
			"graph:graph_complete:g-1:n-2",
		);
		expect(graphEventObserve({ kind: "graph_release", ...base })?.text).toBe(
			"commitment released graph g-1 node n-2 by planner: wire the nexus",
		);
	});

	test("returns null on invalid surface, empty ids and unknown kind", () => {
		const base = { kind: "graph_claim", graphId: "g", nodeId: "n", surface: "planner", summary: "s" } as const;
		expect(graphEventObserve({ ...base, surface: "Bad Surface" })).toBeNull();
		expect(graphEventObserve({ ...base, surface: "" })).toBeNull();
		expect(graphEventObserve({ ...base, graphId: "" })).toBeNull();
		expect(graphEventObserve({ ...base, graphId: "   " })).toBeNull();
		expect(graphEventObserve({ ...base, nodeId: "" })).toBeNull();
		expect(graphEventObserve({ ...base, kind: "graph_other" as never })).toBeNull();
	});

	test("summary is single-line and capped at 20000", () => {
		const input = graphEventObserve({
			kind: "graph_claim",
			graphId: "g",
			nodeId: "n",
			surface: "planner",
			summary: `start\n${"y".repeat(30_000)}`,
		});
		expect(input?.text).not.toContain("\n");
		expect(input?.text).toHaveLength(20_000);
		expect(input?.text.startsWith("commitment open graph g node n by planner: start ")).toBe(true);
	});
});

describe("F8 attentionDirectives", () => {
	const nowMs = Date.parse("2026-01-01T00:00:00.000Z");
	const horizonMs = 3_600_000;

	test("overdue first, then dueAt ascending; boundary at now+horizon is due, 1ms later is not", () => {
		const directives = attentionDirectives(
			[
				item("boundary", "2026-01-01T01:00:00.000Z"),
				item("undated-bad", "soon"),
				item("future", "2026-01-01T01:00:00.001Z"),
				item("due-soon", "2026-01-01T00:30:00.000Z"),
				item("overdue-recent", "2025-12-31T23:00:00.000Z"),
				item("undated-null", null),
				item("overdue-old", "2025-12-01T00:00:00.000Z"),
			],
			{ nowMs, horizonMs },
		);
		expect(directives).toEqual([
			{ id: "overdue-old", kind: "commitment", text: "attend overdue-old", due: true },
			{ id: "overdue-recent", kind: "commitment", text: "attend overdue-recent", due: true },
			{ id: "due-soon", kind: "commitment", text: "attend due-soon", due: true },
			{ id: "boundary", kind: "commitment", text: "attend boundary", due: true },
			{ id: "future", kind: "commitment", text: "attend future", due: false },
			{ id: "undated-bad", kind: "commitment", text: "attend undated-bad", due: false },
			{ id: "undated-null", kind: "commitment", text: "attend undated-null", due: false },
		]);
	});

	test("dueAt exactly at nowMs with a zero horizon is due", () => {
		expect(attentionDirectives([item("now", "2026-01-01T00:00:00.000Z")], { nowMs, horizonMs: 0 })).toEqual([
			{ id: "now", kind: "commitment", text: "attend now", due: true },
		]);
	});

	test("dedupes by id first-wins and keeps kind and text of the first occurrence", () => {
		const directives = attentionDirectives(
			[
				item("dup", "2026-01-01T00:10:00.000Z", { kind: "watch", text: "first" }),
				item("dup", "2025-01-01T00:00:00.000Z", { kind: "commitment", text: "second" }),
				item("other", "2026-01-01T00:05:00.000Z"),
			],
			{ nowMs, horizonMs },
		);
		expect(directives).toEqual([
			{ id: "other", kind: "commitment", text: "attend other", due: true },
			{ id: "dup", kind: "watch", text: "first", due: true },
		]);
	});

	test("caps at 20 after ordering, keeping the earliest due items", () => {
		const items = Array.from({ length: 25 }, (_, i) =>
			item(`item-${i}`, new Date(nowMs + (24 - i) * 60_000).toISOString()),
		);
		const directives = attentionDirectives(items, { nowMs, horizonMs: 24 * 3_600_000 });
		expect(directives).toHaveLength(20);
		expect(directives.map((directive) => directive.id)).toEqual(
			Array.from({ length: 20 }, (_, i) => `item-${24 - i}`),
		);
		expect(directives.every((directive) => directive.due)).toBe(true);
	});

	test("empty input yields []", () => {
		expect(attentionDirectives([], { nowMs, horizonMs })).toEqual([]);
	});
});

describe("F15 steering cognition", () => {
	test("STEERING_STATES is the existing closed vocabulary in order", () => {
		expect(STEERING_STATES).toEqual(["ACTIVE", "CONTEXT_REFRESH", "PAUSED", "RESUMED"]);
	});

	test("steeringObserveInput records directive and state exactly, per state", () => {
		expect(steeringObserveInput("ACTIVE", { id: "d-1", text: "focus on recall" }, "planner")).toEqual({
			space: "sub-planner",
			text: "steering ACTIVE directive d-1 by planner: focus on recall",
			actor: "planner",
			idempotencyKey: "steering:ACTIVE:d-1",
		});
		for (const state of STEERING_STATES) {
			expect(steeringObserveInput(state, { id: "d-1", text: "x" }, "planner")?.text).toBe(
				`steering ${state} directive d-1 by planner: x`,
			);
		}
	});

	test("steeringObserveInput returns null on invalid surface, unknown state and empty directive fields", () => {
		expect(steeringObserveInput("ACTIVE", { id: "d-1", text: "x" }, "Bad Surface")).toBeNull();
		expect(steeringObserveInput("STOPPED" as never, { id: "d-1", text: "x" }, "planner")).toBeNull();
		expect(steeringObserveInput("PAUSED", { id: "", text: "x" }, "planner")).toBeNull();
		expect(steeringObserveInput("PAUSED", { id: "d-1", text: "   " }, "planner")).toBeNull();
	});

	test("steeringObserveInput text is single-line and capped at 20000", () => {
		const input = steeringObserveInput("RESUMED", { id: "d-9", text: `go\n${"z".repeat(30_000)}` }, "planner");
		expect(input?.text).not.toContain("\n");
		expect(input?.text).toHaveLength(20_000);
	});

	test("recallQueryForDirective trims, collapses whitespace and caps at 2000", () => {
		expect(recallQueryForDirective("  focus   on\n\trecall  quality ")).toBe("focus on recall quality");
		expect(recallQueryForDirective("")).toBe("");
		expect(recallQueryForDirective("a".repeat(3_000))).toBe("a".repeat(2_000));
		expect(recallQueryForDirective(`${"word ".repeat(600)}end`)).toBe("word ".repeat(400).trimEnd());
	});

	test("summarizeDirectiveOutcomes counts per actor with sorted keys and unknown for null actors", () => {
		const summary = summarizeDirectiveOutcomes([hit("bob"), hit("alice"), hit("bob"), hit(null), hit("alice")]);
		expect(summary).toEqual({ total: 5, byActor: { alice: 2, bob: 2, unknown: 1 } });
		expect(Object.keys(summary.byActor)).toEqual(["alice", "bob", "unknown"]);
		expect(summarizeDirectiveOutcomes([])).toEqual({ total: 0, byActor: {} });
	});
});

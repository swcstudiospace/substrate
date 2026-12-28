import { describe, expect, test } from "bun:test";
import { assemble } from "./assemble.ts";
import type { ContextItem, ItemKind } from "./types.ts";

/** An item of exactly `tokens` estimated tokens. */
const item = (id: string, kind: ItemKind, tokens: number): ContextItem => ({ id, kind, text: "x".repeat(tokens * 4), at: 0, truncated: false });
const ids = (entries: readonly { id: string }[]) => entries.map((entry) => entry.id);

describe("assemble", () => {
	test("orders pinned, steering, recall, then output, each oldest first", () => {
		const out = assemble([item("p1", "pinned", 1), item("s1", "steering", 1), item("r1", "recall", 1), item("o1", "output", 1), item("o2", "output", 1)], 100);
		expect(ids(out.items)).toEqual(["p1", "s1", "r1", "o1", "o2"]);
		expect(out).toMatchObject({ used_tokens: 5, budget_tokens: 100, estimated: true, dropped: [] });
	});

	test("a short budget keeps higher priority and the newest output", () => {
		const out = assemble([item("p1", "pinned", 4), item("r1", "recall", 8), item("o1", "output", 2), item("o2", "output", 3), item("o3", "output", 3)], 9);
		expect(ids(out.items)).toEqual(["p1", "o3"]);
		expect(out.used_tokens).toBe(7);
		expect(out.dropped.map((entry) => [entry.id, entry.reason])).toEqual([["r1", "budget"], ["o2", "budget"], ["o1", "budget"]]);
	});

	test("an item larger than the whole budget is dropped, not cut", () => {
		const out = assemble([item("p1", "pinned", 10)], 5);
		expect(out.items).toEqual([]);
		expect(out.dropped).toEqual([{ id: "p1", kind: "pinned", tokens: 10, reason: "over-budget" }]);
	});
});

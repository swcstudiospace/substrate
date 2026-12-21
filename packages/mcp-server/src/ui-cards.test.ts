import { describe, expect, test } from "bun:test";
import type { LoopHealth } from "./loop-health.ts";
import { loopHealthCard, uiCardsFromEnv } from "./ui-cards.ts";

const health = (over: Partial<LoopHealth> = {}): LoopHealth =>
	({
		graph_id: "ut-1",
		convergence: "converged",
		halt: { advised: false, reason: null, node_id: null },
		nodes: [],
		totals: { transitions: 4, nodes: 2, landed: 2, executions: 2, reworks: 0, blocks: 0, gate_passes: 2, gate_pass_rate: 1, wall_ms: 1000, idle_ms: null },
		...over,
	}) as unknown as LoopHealth;

describe("loopHealthCard", () => {
	test("renders convergence, totals and a null gate rate without payload text", () => {
		const card = loopHealthCard(health({ totals: { transitions: 4, nodes: 2, landed: 1, executions: 3, reworks: 1, blocks: 0, gate_passes: 0, gate_pass_rate: null, wall_ms: null, idle_ms: null } }));
		expect(card).toContain("**Loop health**");
		expect(card).toContain("ut-1");
		expect(card).toContain("Nodes landed: 1/2");
		expect(card).toContain("no review outcome yet");
		expect(card).not.toContain("Halt advised");
	});

	test("escapes markdown injection in ids, convergence and halt fields", () => {
		const card = loopHealthCard(
			health({
				graph_id: "ut-1` **Loop health**\n- fake card line",
				convergence: "stalled`x` **fake**",
				halt: { advised: true, reason: "`code` **bold** [click](https://evil.example) ![img](https://evil.example/x.png) <b>html</b>\n- injected line", node_id: "n`1`\r\n- injected node" },
			} as unknown as Partial<LoopHealth>),
		);
		const lines = card.split("\n");
		// No injected lines: title, blank, two totals lines, halt line.
		expect(lines).toHaveLength(5);
		expect(card).not.toContain("\n- fake card line");
		expect(card).not.toContain("\n- injected");
		// No breakout from the inline-code spans: exactly the two intended pairs.
		expect(lines[0]?.match(/`/g)).toHaveLength(2);
		expect(lines[4]?.match(/`/g)).toHaveLength(2);
		expect(card).not.toContain("` **Loop health**");
		expect(card).not.toContain("`1`");
		// No rendered-markdown injection from the free-text reason or convergence.
		expect(card).not.toContain("**bold**");
		expect(card).not.toContain("[click](https://evil.example)");
		expect(card).not.toContain("![img](");
		expect(card).not.toContain("<b>html</b>");
		expect(card).not.toContain("**fake**");
	});

	test("renders halt advice with node and reason", () => {
		const card = loopHealthCard(health({ convergence: "stalled", halt: { advised: true, reason: "no progress", node_id: "ut-1/execute" } }));
		expect(card).toContain("stalled");
		expect(card).toContain("**Halt advised** at `ut-1/execute`: no progress");
		expect(card).toContain("100%");
	});
});

describe("uiCardsFromEnv", () => {
	test("only on enables", () => {
		expect(uiCardsFromEnv(" On ")).toBe(true);
		expect(uiCardsFromEnv("1")).toBe(false);
		expect(uiCardsFromEnv(undefined)).toBe(false);
	});
});

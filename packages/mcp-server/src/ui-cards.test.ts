import { describe, expect, test } from "bun:test";
import type { LoopHealth } from "./loop-health.ts";
import { loopHealthCard, steeringReceiptCard, uiCardsFromEnv } from "./ui-cards.ts";
import type { MessageReceipt } from "./steering-messaging.ts";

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
	test("only 1/true/yes/on enable", () => {
		expect(uiCardsFromEnv(" On ")).toBe(true);
		expect(uiCardsFromEnv("1")).toBe(true);
		expect(uiCardsFromEnv("true")).toBe(true);
		expect(uiCardsFromEnv("enabled")).toBe(false);
		expect(uiCardsFromEnv("2")).toBe(false);
		expect(uiCardsFromEnv(undefined)).toBe(false);
	});
});

describe("steeringReceiptCard", () => {
	const receipt = (over: Partial<MessageReceipt> = {}): MessageReceipt =>
		({
			directive_id: "d1",
			from_surface: "omp",
			from_session: "ses_sender00000001",
			to_surface: "claude-code",
			to_session: "ses_target00000001",
			repo: "o/r",
			kind: "redirect",
			queued_at: "2026-12-21T00:00:00.000Z",
			receipts: [{ kind: "queued", at: "2026-12-21T00:00:00.000Z" }],
			as_of: "2026-12-21T00:01:00.000Z",
			signature: null,
			...over,
		}) as MessageReceipt;

	test("renders the trail with pending stages and short sessions", () => {
		const card = steeringReceiptCard(receipt());
		expect(card).toContain("**Steering**");
		expect(card).toContain("redirect");
		expect(card).toContain("ses_sender00…");
		expect(card).toContain("queued: ✓");
		expect(card).toContain("delivered: — pending");
		expect(card).toContain("outcome pending");
		expect(card).toContain("repo: `o/r`");
	});

	test("renders applied and declined terminal outcomes", () => {
		const applied = steeringReceiptCard(receipt({ receipts: [{ kind: "queued", at: "t0" }, { kind: "delivered", at: "t1" }, { kind: "read", at: "t2" }, { kind: "applied", at: "t3" }] }));
		expect(applied).toContain("outcome: applied ✓ t3");
		const declined = steeringReceiptCard(receipt({ receipts: [{ kind: "queued", at: "t0" }, { kind: "declined", at: "t9" }] }));
		expect(declined).toContain("outcome: declined ✓ t9");
	});

	test("carries the shortened directive_id so two directives between the same sessions differ, and shows an empty repo explicitly", () => {
		const a = steeringReceiptCard(receipt({ directive_id: "dir-00000001-aaaaaaaaaa" }));
		const b = steeringReceiptCard(receipt({ directive_id: "dir-00000002-aaaaaaaaaa" }));
		expect(a).toContain("`dir-00000001…`");
		expect(b).toContain("`dir-00000002…`");
		expect(a).not.toBe(b);
		expect(steeringReceiptCard(receipt({ directive_id: "d1", repo: "" }))).toContain("- repo: (none)");
		expect(steeringReceiptCard(receipt({ directive_id: "d1", repo: "  " }))).toContain("- repo: (none)");
	});

	test("both terminal kinds: the entry latest in array order wins, regardless of timestamps", () => {
		const declinedLast = steeringReceiptCard(receipt({ receipts: [{ kind: "applied", at: "2026-12-21T09:00:00.000Z" }, { kind: "declined", at: "2026-12-21T01:00:00.000Z" }] }));
		expect(declinedLast).toContain("outcome: declined ✓ 2026-12-21T01:00:00.000Z");
		const appliedLast = steeringReceiptCard(receipt({ receipts: [{ kind: "declined", at: "2026-12-21T09:00:00.000Z" }, { kind: "applied", at: "2026-12-21T01:00:00.000Z" }] }));
		expect(appliedLast).toContain("outcome: applied ✓ 2026-12-21T01:00:00.000Z");
	});

	test("normalizes valid ISO times and truncates/escapes hostile or overlong times", () => {
		const iso = steeringReceiptCard(receipt({ receipts: [{ kind: "queued", at: "2026-12-21T00:00:00+00:00" }] }));
		expect(iso).toContain("queued: ✓ 2026-12-21T00:00:00.000Z");
		const long = "a".repeat(500);
		const hostile = steeringReceiptCard(receipt({ receipts: [{ kind: "queued", at: "[click](https://evil.example)" }, { kind: "applied", at: `![img](https://evil.example/x.png)${long}` }] }));
		expect(hostile).not.toContain("[click](https://evil.example)");
		expect(hostile).not.toContain("![img](");
		expect(hostile).not.toContain(long);
		expect(hostile).toContain("…");
	});

	test("hostile ids cannot inject card lines or markup", () => {
		const card = steeringReceiptCard(receipt({ from_session: "ses_`x`\n**Steering** fake", to_surface: "<script>alert(1)</script>" }));
		expect(card.split("\n")).toHaveLength(5);
		expect(card).not.toContain("<script>");
		expect(card).not.toContain("`x`");
	});
});

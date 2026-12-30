import { describe, expect, test } from "bun:test";
import { PEEK_INPUT, PEEK_MAX_BUDGET_TOKENS, peekContext, type PeekPorts } from "./peek.ts";
import type { ContextItem, ItemKind } from "./types.ts";

const item = (id: string, kind: ItemKind, text = id): ContextItem => ({ id, kind, text, at: 0, truncated: false });
const down = async (): Promise<never> => {
	throw new Error("down");
};

/** Open ports over a fixed window; `calls` records the order the target is noted and read in. */
function ports(overrides: Partial<PeekPorts> = {}, window: readonly ContextItem[] = []) {
	const calls: string[] = [];
	const base: PeekPorts = {
		enabled: true,
		resolveAccess: async () => ({ targetSurface: "omp", repo: "acme/app" }),
		noteObserved: async () => {
			calls.push("note");
			return true;
		},
		read: async (surface, sessionId) => {
			calls.push(`read ${surface} ${sessionId}`);
			return window;
		},
	};
	return { calls, ports: { ...base, ...overrides } };
}

const peek = (given: PeekPorts, input: { kinds?: ("output" | "recall")[]; budget_tokens?: number } = {}) => peekContext(given, "codex", { target_session_id: "s1", ...input });

describe("peekContext", () => {
	test("notes the target, then serves its own surface only recall and output, redacted again", async () => {
		const secret = `ghp_${"a1B2".repeat(9)}`;
		const open = ports({}, [item("p", "pinned"), item("s", "steering"), item("r", "recall"), item("o", "output", `token ${secret}`)]);
		const out = await peekContext(open.ports, "omp", { target_session_id: "s1" });
		if (!out.ok) throw new Error(out.reason);
		expect(out).toMatchObject({ session_id: "s1", surface: "omp", repo: "acme/app", untrusted: true, degraded: false, budget_tokens: 2_000, dropped: [] });
		expect(out.items.map((entry) => entry.id)).toEqual(["r", "o"]);
		expect(out.items[1]?.text).not.toContain(secret);
		expect(open.calls).toEqual(["note", "read omp s1"]);
	});

	test("another surface gets output but never the owner's recall", async () => {
		const open = ports({}, [item("r", "recall"), item("o", "output")]);
		for (const kinds of [undefined, ["recall", "output"] as ("recall" | "output")[]]) {
			const out = await peek(open.ports, kinds === undefined ? {} : { kinds });
			if (!out.ok) throw new Error(out.reason);
			expect(out.items.map((entry) => entry.id)).toEqual(["o"]);
			expect(out.dropped).toEqual([]);
		}
	});

	test("kinds narrows what is served and the budget lists what did not fit", async () => {
		const open = ports({}, [item("r", "recall"), item("o1", "output", "x".repeat(40)), item("o2", "output", "x".repeat(40))]);
		const out = await peek(open.ports, { kinds: ["output"], budget_tokens: 10 });
		if (!out.ok) throw new Error(out.reason);
		expect(out.items.map((entry) => entry.id)).toEqual(["o2"]);
		expect(out.dropped.map((entry) => entry.id)).toEqual(["o1"]);
	});

	test("every refusal is the same answer and reads nothing", async () => {
		const refusing: Partial<PeekPorts>[] = [{ enabled: false }, { resolveAccess: async () => null }, { noteObserved: async () => false }, { noteObserved: down }];
		for (const override of refusing) {
			const closed = ports(override, [item("o", "output")]);
			expect(await peek(closed.ports)).toEqual({ ok: false, reason: "context-peek.not-found", error: "not-found" });
			expect(closed.calls.filter((call) => call.startsWith("read"))).toEqual([]);
		}
	});

	test("a registry that cannot answer is degraded and notes nothing", async () => {
		const outage = ports({ resolveAccess: down });
		expect(await peek(outage.ports)).toMatchObject({ ok: false, reason: "context-peek.degraded", degraded: true });
		expect(outage.calls).toEqual([]);
	});

	test("a store that cannot answer gives an empty degraded window", async () => {
		expect(await peek(ports({ read: down }).ports)).toMatchObject({ ok: true, degraded: true, items: [] });
	});

	test("the input refuses a budget above the maximum and the target's own kinds", () => {
		const input = { target_session_id: "s1" };
		expect(PEEK_INPUT.safeParse({ ...input, budget_tokens: PEEK_MAX_BUDGET_TOKENS }).success).toBe(true);
		expect(PEEK_INPUT.safeParse({ ...input, budget_tokens: PEEK_MAX_BUDGET_TOKENS + 1 }).success).toBe(false);
		expect(PEEK_INPUT.safeParse({ ...input, kinds: ["pinned"] }).success).toBe(false);
	});
});

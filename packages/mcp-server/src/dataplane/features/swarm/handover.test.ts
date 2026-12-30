import { describe, expect, test } from "bun:test";
import { MemoryContextStore, WINDOW_TTL_S } from "../../../context-window/store.ts";
import { ContextWindow } from "../../../context-window/tool.ts";
import type { Substrate } from "../../../service.ts";
import { testHarness } from "../../engine/testing.ts";
import { handoverModule } from "./handover.ts";
import { agent, clock } from "./testkit.ts";

const ID = "CF-SWARM-18";
const previous = agent("omp");
const next = agent("codex");
const key = "g1/n1:1";

async function setup() {
	const time = clock();
	const window = new ContextWindow(true, new MemoryContextStore(() => time.now().getTime()), () => time.now().getTime());
	const append = (kind: "pinned" | "steering" | "output", text: string) => window.append("omp", { session_id: "s1", kind, text });
	await append("pinned", "never push to main");
	await append("steering", "prefer small patches");
	await append("output", "x".repeat(4000));
	const node = { node_id: "n1", claimed_by: "omp", claim_session: "s1", lease_epoch: 1 };
	const substrate = { index: { getGraph: async () => ({ nodes: [node] }) } as unknown as Substrate["index"] };
	const h = testHarness([handoverModule(() => window)], { now: time.now, substrate });
	const created = await h.create(previous, ID, { graphId: "g1", nodeId: "n1", fromSessionId: "s1", leaseEpoch: 1, note: "half done", budgetTokens: 200 });
	if (!created.ok) throw new Error(created.error);
	const claim = () => Object.assign(node, { claimed_by: "codex", claim_session: "s2", lease_epoch: 2 });
	return { h, time, claim };
}

describe(ID, () => {
	test("Given a handover, when the successor starts, then pinned and steering entries are present within budget.", async () => {
		const { h, claim } = await setup();
		claim();
		expect((await h.act(next, ID, key, "accept")).ok).toBe(true);
		const read = await h.query(next, ID, "window", { key });
		if (!read.ok) throw new Error(read.error);
		const result = read.result as { items: { kind: string }[]; used_tokens: number; context: string };
		expect(result.items.map((item) => item.kind)).toEqual(["pinned", "steering"]);
		expect(result.used_tokens).toBeLessThanOrEqual(200);
		expect(result.context).toBe("partial");
		const other = await h.query(previous, ID, "window", { key });
		expect(other.ok && other.result).toMatchObject({ allowed: false });
	});

	test("Given the stream expired, when accepted, then nothing is silently presented as complete context.", async () => {
		const { h, time, claim } = await setup();
		time.advance((WINDOW_TTL_S + 1) * 1000);
		claim();
		const accepted = await h.act(next, ID, key, "accept");
		expect(accepted.ok && accepted.record.data).toMatchObject({ context: "note-only" });
		const read = await h.query(next, ID, "window", { key });
		expect(read.ok && read.result).toMatchObject({ context: "note-only", complete: false, items: [], note: "half done" });
	});
});

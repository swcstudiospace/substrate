import { describe, expect, test } from "bun:test";
import { CAUSAL_MAX_HOPS, buildCausalChain, fitBecauseUnits, renderBecauseLines, type CausalReader } from "./brief-causal.ts";
import { eventHash } from "./event.ts";
import type { AndaDecisionLinkRow } from "./greptime.ts";
import type { SubstrateEvent } from "./types.ts";

/** A ledger event with its stored hash computed from its content, the way the ledger writes it. */
function sealed(id: string, prev: string | null, payload: Record<string, unknown> = {}): SubstrateEvent {
	const body: Omit<SubstrateEvent, "hash"> = {
		id,
		ts: "2026-12-01T00:00:00.000Z",
		surface: "claude-code",
		session_id: "s1",
		graph_id: null,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: "agent-substrate",
		branch: null,
		actor: "agent",
		kind: "prompt",
		summary: `summary of ${id}`,
		payload,
		prev,
	};
	return { ...body, hash: eventHash(body) };
}

function decision(key: string, txRef: string | null): AndaDecisionLinkRow {
	return { idempotency_key: key, payload_digest: "d".repeat(64), memo: null, tx_ref: txRef, at: "2026-12-01T00:00:00.000Z" };
}

/** A reader over fixed rows. A missing row answers null; `failing` makes every read throw. */
function readerOver(events: readonly SubstrateEvent[], decisions: readonly AndaDecisionLinkRow[] = [], failing = false): CausalReader {
	const read = <T>(value: T): Promise<T> => (failing ? Promise.reject(new Error("plane down")) : Promise.resolve(value));
	return {
		eventById: (id) => read(events.find((event) => event.id === id) ?? null),
		eventByHash: (hash) => read(events.find((event) => event.hash === hash) ?? null),
		decisionByKey: (key) => read(decisions.find((row) => row.idempotency_key === key) ?? null),
	};
}

const OPTIONS = { deadlineMs: 1000 };

describe("buildCausalChain", () => {
	test("a verified event → decision → outcome chain renders one because line", async () => {
		const root = sealed("e2", null, { idempotency_key: "dec-1" });
		const chain = await buildCausalChain({ kind: "event", id: "e2" }, readerOver([root], [decision("dec-1", "0xtx")]), OPTIONS);
		expect(chain.status).toBe("verified");
		expect(renderBecauseLines(chain)).toEqual(["because: event e2 -> decision dec-1 -> outcome 0xtx"]);
	});

	test("an event's prev link is followed and verified by hash", async () => {
		const first = sealed("e1", null);
		const second = sealed("e2", first.hash);
		const chain = await buildCausalChain({ kind: "event", id: "e2" }, readerOver([first, second]), OPTIONS);
		expect(chain.status).toBe("verified");
		expect(renderBecauseLines(chain)).toEqual([`because: event e2 -> event e1`]);
	});

	test("a tampered middle event ends the chain as broken: only the verified root remains, and it renders chain: broken", async () => {
		const first = sealed("e1", null);
		const middle = sealed("e2", first.hash);
		const tampered = { ...middle, summary: "rewritten after the fact" };
		const root = sealed("e3", middle.hash);
		const chain = await buildCausalChain({ kind: "event", id: "e3" }, readerOver([first, tampered, root]), OPTIONS);
		expect(chain.status).toBe("broken");
		if (chain.status === "unavailable") throw new Error("expected a chain with nodes");
		expect(chain.nodes.map((node) => (node.kind === "event" ? node.id : node.kind))).toEqual(["e3"]);
		expect(renderBecauseLines(chain)).toEqual(["chain: broken"]);
	});

	test("a prev link that names no stored event renders chain: broken, never an inferred cause", async () => {
		const root = sealed("e2", "f".repeat(64));
		const chain = await buildCausalChain({ kind: "event", id: "e2" }, readerOver([root]), OPTIONS);
		expect(chain.status).toBe("broken");
		expect(renderBecauseLines(chain)).toEqual(["chain: broken"]);
	});

	test("a decision whose key is not recorded breaks the chain at that link", async () => {
		const root = sealed("e2", null, { idempotency_key: "missing" });
		const chain = await buildCausalChain({ kind: "event", id: "e2" }, readerOver([root], []), OPTIONS);
		expect(chain.status).toBe("broken");
		expect(renderBecauseLines(chain)).toEqual(["chain: broken"]);
	});

	test("the walk takes at most two hops from its root", async () => {
		const e0 = sealed("e0", null);
		const e1 = sealed("e1", e0.hash);
		const e2 = sealed("e2", e1.hash);
		const e3 = sealed("e3", e2.hash);
		const chain = await buildCausalChain({ kind: "event", id: "e3" }, readerOver([e0, e1, e2, e3]), { ...OPTIONS, maxDepth: 5 });
		expect(chain.status).toBe("verified");
		expect(chain.status === "verified" ? chain.nodes.length : -1).toBe(CAUSAL_MAX_HOPS + 1);
		expect(renderBecauseLines(chain)).toEqual(["because: event e3 -> event e2 -> event e1"]);
	});

	test("a decision root with a recorded transaction renders its outcome", async () => {
		const chain = await buildCausalChain({ kind: "decision", idempotencyKey: "dec-9" }, readerOver([], [decision("dec-9", "0xabc")]), OPTIONS);
		expect(renderBecauseLines(chain)).toEqual(["because: decision dec-9 -> outcome 0xabc"]);
	});

	test("an event with no cause renders no because line", async () => {
		const root = sealed("e1", null);
		const chain = await buildCausalChain({ kind: "event", id: "e1" }, readerOver([root]), OPTIONS);
		expect(chain.status).toBe("verified");
		expect(renderBecauseLines(chain)).toEqual([]);
	});

	test("a reader that fails renders nothing: fail-open, never an error", async () => {
		const chain = await buildCausalChain({ kind: "event", id: "e1" }, readerOver([], [], true), OPTIONS);
		expect(chain).toEqual({ status: "unavailable" });
		expect(renderBecauseLines(chain)).toEqual([]);
	});

	test("a read that outlives the deadline is unavailable, not waited for", async () => {
		const never = new Promise<never>(() => undefined);
		const reader: CausalReader = { eventById: () => never, eventByHash: () => never, decisionByKey: () => never };
		const started = Date.now();
		const chain = await buildCausalChain({ kind: "event", id: "e1" }, reader, { deadlineMs: 30 });
		expect(chain).toEqual({ status: "unavailable" });
		expect(Date.now() - started).toBeLessThan(1000);
	});
});

describe("fitBecauseUnits", () => {
	test("keeps whole chains in order while they fit the byte budget and empties the rest", () => {
		const unit = ["because: event a -> event b"];
		const size = Buffer.byteLength(unit[0] ?? "", "utf8") + 1;
		const kept = fitBecauseUnits([unit, unit, unit], size * 2);
		expect(kept).toEqual([unit, unit, []]);
	});

	test("never returns more UTF-8 bytes than the budget, and never cuts a chain", () => {
		const long = ["because: " + "é".repeat(200), "chain: broken"];
		const kept = fitBecauseUnits([long], 64);
		expect(kept).toEqual([[]]);
	});

	test("a chain that renders no lines is never kept", () => {
		expect(fitBecauseUnits([[]], 1000)).toEqual([[]]);
	});
});

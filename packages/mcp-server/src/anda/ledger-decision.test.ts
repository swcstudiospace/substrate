import { describe, expect, test } from "bun:test";
import { domainDigestHex } from "@substrate/ledger";
import { decideAndLedger, decisionKey, type DecisionInput, type LedgerDeps, type LedgerLink } from "./ledger-decision.ts";

const NOW_MS = Date.UTC(2026, 0, 1, 12, 0, 0);
const DEVNET_URL = "https://api.devnet.solana.com";

interface Harness {
	deps: LedgerDeps;
	calls: { seen: number; submit: number; record: number };
	links: LedgerLink[];
	memos: string[];
}

function harness(overrides: Partial<LedgerDeps> = {}): Harness {
	const calls = { seen: 0, submit: 0, record: 0 };
	const links: LedgerLink[] = [];
	const memos: string[] = [];
	const deps: LedgerDeps = {
		seen: async () => {
			calls.seen += 1;
			return null;
		},
		submit: async (memo) => {
			calls.submit += 1;
			memos.push(memo);
			return "tx-signature-1";
		},
		record: async (link) => {
			calls.record += 1;
			links.push(link);
		},
		rpcUrl: DEVNET_URL,
		now: () => NOW_MS,
		...overrides,
	};
	return { deps, calls, links, memos };
}

function counted(h: Harness, patch: Partial<LedgerDeps>): LedgerDeps {
	// Wrap an overriding dep so the harness counters still observe it.
	const wrap = <K extends "seen" | "submit" | "record">(name: K, fn: LedgerDeps[K]): LedgerDeps[K] =>
		(async (...args: unknown[]) => {
			h.calls[name] += 1;
			if (name === "submit") h.memos.push(args[0] as string);
			if (name === "record") h.links.push(args[0] as LedgerLink);
			return (fn as (...a: unknown[]) => unknown)(...args);
		}) as LedgerDeps[K];
	return {
		...h.deps,
		...(patch.seen ? { seen: wrap("seen", patch.seen) } : {}),
		...(patch.submit ? { submit: wrap("submit", patch.submit) } : {}),
		...(patch.record ? { record: wrap("record", patch.record) } : {}),
		...(patch.rpcUrl !== undefined ? { rpcUrl: patch.rpcUrl } : {}),
		...(patch.now ? { now: patch.now } : {}),
	};
}

function input(overrides: Partial<DecisionInput> = {}): DecisionInput {
	return { space: "shared", subject: "recall-quality", score: 0.8, threshold: 0.5, payload: "decision-payload", ...overrides };
}

describe("decideAndLedger devnet hard gate", () => {
	test("a mainnet-beta RPC URL settles error with zero dep calls", async () => {
		const h = harness({ rpcUrl: "https://api.mainnet-beta.solana.com" });
		const outcome = await decideAndLedger(input({ payload: "gate-check" }), h.deps);
		expect(outcome.state).toBe("error");
		expect(outcome.reason).toContain("devnet");
		expect(outcome.txRef).toBeNull();
		expect(outcome.memo).toBeNull();
		expect(outcome.statePath).toEqual(["idle", "loading", "error"]);
		expect(h.calls).toEqual({ seen: 0, submit: 0, record: 0 });
	});
});

describe("decideAndLedger validation", () => {
	test("an out-of-range score settles error with zero dep calls", async () => {
		const h = harness();
		const outcome = await decideAndLedger(input({ score: 1.5, payload: "bad-score" }), h.deps);
		expect(outcome.state).toBe("error");
		expect(outcome.reason).toContain("invalid-score");
		expect(h.calls).toEqual({ seen: 0, submit: 0, record: 0 });
	});

	test("a NaN threshold settles error with zero dep calls", async () => {
		const h = harness();
		const outcome = await decideAndLedger(input({ threshold: Number.NaN, payload: "bad-threshold" }), h.deps);
		expect(outcome.state).toBe("error");
		expect(outcome.reason).toContain("invalid-threshold");
		expect(h.calls).toEqual({ seen: 0, submit: 0, record: 0 });
	});

	test("an empty payload settles error with zero dep calls", async () => {
		const h = harness();
		const outcome = await decideAndLedger(input({ payload: "" }), h.deps);
		expect(outcome.state).toBe("error");
		expect(outcome.reason).toContain("invalid-payload");
		expect(h.calls).toEqual({ seen: 0, submit: 0, record: 0 });
	});

	test("a payload over 4000 characters settles error with zero dep calls", async () => {
		const h = harness();
		const outcome = await decideAndLedger(input({ payload: "x".repeat(4001) }), h.deps);
		expect(outcome.state).toBe("error");
		expect(outcome.reason).toContain("invalid-payload");
		expect(h.calls).toEqual({ seen: 0, submit: 0, record: 0 });
	});
});

describe("decideAndLedger threshold gate", () => {
	test("below threshold: no submit, but a link row with txRef null is recorded", async () => {
		const h = harness();
		const outcome = await decideAndLedger(input({ score: 0.2, threshold: 0.5, payload: "too-weak" }), h.deps);
		expect(outcome.state).toBe("below-threshold");
		expect(outcome.txRef).toBeNull();
		expect(outcome.memo).toBeNull();
		expect(outcome.statePath).toEqual(["idle", "loading", "empty"]);
		expect(h.calls).toEqual({ seen: 1, submit: 0, record: 1 });
		expect(h.links).toHaveLength(1);
		expect(h.links[0]?.txRef).toBeNull();
		expect(h.links[0]?.memo).toBeNull();
		expect(h.links[0]?.idempotencyKey).toBe(outcome.idempotencyKey);
		expect(h.links[0]?.at).toBe(new Date(NOW_MS).toISOString());
	});

	test("above threshold: submits the memo and records the link carrying its txRef", async () => {
		const h = harness();
		const outcome = await decideAndLedger(input({ payload: "strong" }), h.deps);
		expect(outcome.state).toBe("ledgered");
		expect(outcome.txRef).toBe("tx-signature-1");
		expect(outcome.reason).toBeUndefined();
		expect(outcome.statePath).toEqual(["idle", "loading", "success"]);
		expect(outcome.payloadDigest).toBe(domainDigestHex("anda:decision-payload:v1", ["strong"]));
		expect(outcome.memo).toBe(`anda:v1:${outcome.payloadDigest}`);
		expect(h.calls).toEqual({ seen: 1, submit: 1, record: 1 });
		expect(h.memos).toEqual([`anda:v1:${outcome.payloadDigest}`]);
		expect(h.links[0]?.txRef).toBe("tx-signature-1");
		expect(h.links[0]?.memo).toBe(outcome.memo);
		expect(h.links[0]?.payloadDigest).toBe(outcome.payloadDigest);
	});

	test("score equal to threshold ledgers (the gate is >=)", async () => {
		const h = harness();
		const outcome = await decideAndLedger(input({ score: 0.5, threshold: 0.5, payload: "at-boundary" }), h.deps);
		expect(outcome.state).toBe("ledgered");
		expect(h.calls.submit).toBe(1);
	});
});

describe("decideAndLedger idempotency", () => {
	test("a seen() hit replays the prior txRef without submitting again", async () => {
		const h = harness();
		const prior: LedgerLink = {
			idempotencyKey: "prior-key",
			payloadDigest: "prior-digest",
			memo: "anda:v1:prior-digest",
			txRef: "prior-tx",
			at: new Date(NOW_MS).toISOString(),
		};
		const outcome = await decideAndLedger(input({ payload: "repeat" }), counted(h, { seen: async () => prior }));
		expect(outcome.state).toBe("replayed");
		expect(outcome.txRef).toBe("prior-tx");
		expect(outcome.memo).toBe("anda:v1:prior-digest");
		expect(outcome.statePath).toEqual(["idle", "loading", "success"]);
		expect(h.calls).toEqual({ seen: 1, submit: 0, record: 0 });
	});

	test("two concurrent same-key calls share one submit and one outcome", async () => {
		const h = harness();
		const entered = Promise.withResolvers<void>();
		const gate = Promise.withResolvers<string>();
		const deps = counted(h, {
			submit: () => {
				entered.resolve();
				return gate.promise;
			},
		});
		const both = Promise.all([
			decideAndLedger(input({ payload: "simultaneous" }), deps),
			decideAndLedger(input({ payload: "simultaneous" }), deps),
		]);
		// The shared run is parked inside its one submit; the duplicate joined it instead of starting another.
		await entered.promise;
		expect(h.calls.seen).toBe(1);
		expect(h.calls.submit).toBe(1);
		gate.resolve("shared-tx");
		const [first, second] = await both;
		expect(first.state).toBe("ledgered");
		expect(second).toEqual(first);
		expect(first.txRef).toBe("shared-tx");
		expect(h.calls).toEqual({ seen: 1, submit: 1, record: 1 });
	});

	test("decisionKey is deterministic and differs by payload", async () => {
		const a = harness();
		const b = harness();
		const one = await decideAndLedger(input({ payload: "same" }), a.deps);
		const two = await decideAndLedger(input({ payload: "same" }), b.deps);
		const other = await decideAndLedger(input({ payload: "different" }), b.deps);
		expect(one.idempotencyKey).toBe(two.idempotencyKey);
		expect(one.payloadDigest).toBe(two.payloadDigest);
		expect(other.idempotencyKey).not.toBe(one.idempotencyKey);
		expect(other.payloadDigest).not.toBe(one.payloadDigest);
		expect(one.idempotencyKey).toBe(decisionKey("shared", "recall-quality", one.payloadDigest));
		expect(decisionKey("shared", "recall-quality", one.payloadDigest)).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe("decideAndLedger failure containment", () => {
	test("a throwing submit settles ledger-failed and still records with txRef null", async () => {
		const h = harness();
		const deps = counted(h, {
			submit: async () => {
				throw new Error("rpc unreachable");
			},
		});
		const outcome = await decideAndLedger(input({ payload: "unreachable" }), deps);
		expect(outcome.state).toBe("ledger-failed");
		expect(outcome.reason).toBe("rpc unreachable");
		expect(outcome.txRef).toBeNull();
		expect(outcome.memo).toBe(`anda:v1:${outcome.payloadDigest}`);
		expect(outcome.statePath).toEqual(["idle", "loading", "degraded"]);
		expect(h.calls).toEqual({ seen: 1, submit: 1, record: 1 });
		expect(h.links[0]?.txRef).toBeNull();
		expect(h.links[0]?.memo).toBe(outcome.memo);
	});

	test("a record failure after a successful submit keeps the txRef and names link_persist_failed", async () => {
		const h = harness();
		const deps = counted(h, {
			record: async () => {
				throw new Error("timescale down");
			},
		});
		const outcome = await decideAndLedger(input({ payload: "orphaned-tx" }), deps);
		expect(outcome.state).toBe("ledgered");
		expect(outcome.txRef).toBe("tx-signature-1");
		expect(outcome.reason).toBe("link_persist_failed");
		expect(outcome.statePath).toEqual(["idle", "loading", "degraded"]);
		expect(h.calls).toEqual({ seen: 1, submit: 1, record: 1 });
	});

	test("a throwing seen() settles error without submitting (idempotency cannot be honoured)", async () => {
		const h = harness();
		const deps = counted(h, {
			seen: async () => {
				throw new Error("lookup down");
			},
		});
		const outcome = await decideAndLedger(input({ payload: "lookup-down" }), deps);
		expect(outcome.state).toBe("error");
		expect(outcome.reason).toContain("seen_failed");
		expect(h.calls).toEqual({ seen: 1, submit: 0, record: 0 });
	});
});

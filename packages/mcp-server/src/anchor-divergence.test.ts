/**
 * The anchor divergence detector (v1.17 phase 115, MF19): fake head readers, a fake outbox and fake ledger and RPC ports. No
 * network, no real clock beyond the read deadline.
 */
import { describe, expect, test } from "bun:test";
import { formatMemo, merkleRootHex, type Rpc, type TransactionMemo } from "@substrate/ledger";
import {
	createLedgerDivergence,
	DivergenceSweep,
	headReadsFor,
	LEDGER_DIVERGENCE_SUBJECT,
	type DivergenceResult,
	type HeadRead,
	type HeadReads,
	type HeadSources,
	type LedgerDivergence,
	type LedgerDivergenceDeps,
} from "./anchor-divergence.ts";
import type { OutboxMessage } from "./fabric-outbox.ts";
import type { AnchorRow, GreptimeClient, HourLeaf } from "./greptime.ts";
import type { TimescaleLedger } from "./timescale-ledger.ts";

const H = Date.UTC(2026, 9, 20, 10);
const PERIOD = "2026-10-20T10:00:00.000Z";
const ROOT = "0123456789abcdef".repeat(4);
const OTHER = "fedcba9876543210".repeat(4);
const LEAF_A = "a".repeat(64);
const LEAF_B = "b".repeat(64);
const SIGNATURE = `5${"a".repeat(87)}`;

type Name = "greptime" | "timescale" | "devnet";
interface Heads3 {
	greptime: string | null;
	timescale: string | null;
	devnet: string | null;
}

/** Scripted head reads that record every call. */
function scripted(values: Heads3): { reads: HeadReads; calls: Name[] } {
	const calls: Name[] = [];
	const read =
		(name: Name): HeadRead =>
		async () => {
			calls.push(name);
			return values[name];
		};
	return { reads: { greptime: read("greptime"), timescale: read("timescale"), devnet: read("devnet") }, calls };
}

/** An outbox double with the store's dedupe: a repeat key inserts nothing and resolves false. */
function queue(): { enqueue: (message: OutboxMessage) => Promise<boolean>; messages: OutboxMessage[] } {
	const messages: OutboxMessage[] = [];
	const keys = new Set<string>();
	return {
		messages,
		enqueue: async (message) => {
			messages.push(message);
			if (keys.has(message.dedupeKey)) return false;
			keys.add(message.dedupeKey);
			return true;
		},
	};
}

function detector(overrides: Partial<LedgerDivergenceDeps> & { reads: HeadReads }): LedgerDivergence {
	return createLedgerDivergence({ enabled: true, enqueue: null, deadlineMs: 1_000, ...overrides });
}

async function run(checker: LedgerDivergence, at = H): Promise<DivergenceResult> {
	const outcome = await checker.check(at);
	if (outcome.state !== "checked") throw new Error("expected a checked outcome");
	return outcome;
}

describe("identical heads", () => {
	test("all three heads agree: status agree, no divergence, no enqueue", async () => {
		const { reads } = scripted({ greptime: ROOT, timescale: ROOT, devnet: ROOT });
		const { enqueue, messages } = queue();
		const result = await run(detector({ reads, enqueue }));
		expect(result.status).toBe("agree");
		expect(result.divergences).toEqual([]);
		expect(messages).toEqual([]);
	});
});

describe("one mismatched head", () => {
	test("exactly one enqueue on fabric.alert.ledger, with a stable dedupe key and the heads", async () => {
		const { reads } = scripted({ greptime: OTHER, timescale: ROOT, devnet: ROOT });
		const { enqueue, messages } = queue();
		const result = await run(detector({ reads, enqueue }));
		expect(result.status).toBe("diverged");
		expect(result.period).toBe(PERIOD);
		expect(result.divergences).toHaveLength(1);
		expect(result.divergences[0]).toMatchObject({
			kind: "greptime",
			dedupeKey: `divergence:${PERIOD}:greptime`,
			emission: "enqueued",
		});
		expect(messages).toEqual([
			{
				dedupeKey: `divergence:${PERIOD}:greptime`,
				subject: LEDGER_DIVERGENCE_SUBJECT,
				payload: { period: PERIOD, kind: "greptime", heads: { greptime: OTHER, timescale: ROOT, devnet: ROOT } },
			},
		]);
	});

	test("a mismatched Timescale head is named timescale", async () => {
		const { reads } = scripted({ greptime: ROOT, timescale: OTHER, devnet: ROOT });
		const { enqueue, messages } = queue();
		const result = await run(detector({ reads, enqueue }));
		expect(result.divergences.map((d) => d.kind)).toEqual(["timescale"]);
		expect(messages).toHaveLength(1);
	});

	test("a rerun over the same mismatch enqueues nothing more", async () => {
		const { reads } = scripted({ greptime: OTHER, timescale: ROOT, devnet: ROOT });
		const { enqueue, messages } = queue();
		const checker = detector({ reads, enqueue });
		await run(checker);
		const second = await run(checker);
		expect(messages).toHaveLength(1);
		expect(second.divergences[0]?.emission).toBe("already-enqueued");
	});
});

describe("a head that cannot be read is unknown", () => {
	test("an unreadable head produces no event and the result is not agree", async () => {
		const { reads } = scripted({ greptime: null, timescale: ROOT, devnet: ROOT });
		const { enqueue, messages } = queue();
		const result = await run(detector({ reads, enqueue }));
		expect(result.status).toBe("unknown");
		expect(result.heads.greptime).toBeNull();
		expect(result.divergences).toEqual([]);
		expect(messages).toEqual([]);
	});

	test("an unknown devnet head never turns two equal known heads into agree", async () => {
		const { reads } = scripted({ greptime: ROOT, timescale: ROOT, devnet: null });
		const { enqueue, messages } = queue();
		const result = await run(detector({ reads, enqueue }));
		expect(result.status).toBe("unknown");
		expect(messages).toEqual([]);
	});

	test("a read that throws is unknown, and a read past the deadline is unknown", async () => {
		const reads: HeadReads = {
			greptime: async () => {
				throw new Error("greptime unreachable");
			},
			timescale: async () => ROOT,
			devnet: () => new Promise<string | null>(() => {}),
		};
		const { enqueue, messages } = queue();
		const result = await run(detector({ reads, enqueue, deadlineMs: 5 }));
		expect(result.status).toBe("unknown");
		expect(result.heads).toEqual({ greptime: null, timescale: ROOT, devnet: null });
		expect(messages).toEqual([]);
	});

	test("two known heads that disagree with no devnet head are one greptime-timescale divergence", async () => {
		const { reads } = scripted({ greptime: ROOT, timescale: OTHER, devnet: null });
		const { enqueue, messages } = queue();
		const result = await run(detector({ reads, enqueue }));
		expect(result.divergences.map((d) => d.kind)).toEqual(["greptime-timescale"]);
		expect(messages).toHaveLength(1);
	});
});

describe("flag and outbox", () => {
	test("flag off: no read and no enqueue", async () => {
		const { reads, calls } = scripted({ greptime: OTHER, timescale: ROOT, devnet: ROOT });
		const { enqueue, messages } = queue();
		const outcome = await detector({ enabled: false, reads, enqueue }).check(H);
		expect(outcome).toEqual({ state: "off" });
		expect(calls).toEqual([]);
		expect(messages).toEqual([]);
	});

	test("flag on, outbox not wired: the divergence is reported as not emitted", async () => {
		const { reads } = scripted({ greptime: OTHER, timescale: ROOT, devnet: ROOT });
		const result = await run(detector({ reads, enqueue: null }));
		expect(result.status).toBe("diverged");
		expect(result.divergences.map((d) => d.emission)).toEqual(["outbox-unwired"]);
	});

	test("an enqueue that fails is reported, and the next check enqueues it", async () => {
		const { reads } = scripted({ greptime: OTHER, timescale: ROOT, devnet: ROOT });
		const { messages } = queue();
		let failNext = true;
		const enqueue = async (message: OutboxMessage): Promise<boolean> => {
			messages.push(message);
			if (failNext) {
				failNext = false;
				throw new Error("store down");
			}
			return true;
		};
		const checker = detector({ reads, enqueue });
		const first = await run(checker);
		const second = await run(checker);
		expect(first.divergences[0]?.emission).toBe("enqueue-failed");
		expect(second.divergences[0]?.emission).toBe("enqueued");
	});
});

/** A full anchor-row fake: only `tx_sig` is read here. */
function anchorRow(periodStartMs: number, txSig: string): AnchorRow {
	return {
		period_start: new Date(periodStartMs).toISOString(),
		period_end: new Date(periodStartMs + 3_600_000).toISOString(),
		root: ROOT,
		event_count: 2,
		memo: "",
		tx_sig: txSig,
		signer: "signer",
		cluster: "devnet",
		slot: 1,
		anchored_at: new Date(periodStartMs + 60_000).toISOString(),
		stale_hashes: null,
	};
}

function leaves(...hashes: string[]): HourLeaf[] {
	return hashes.map((hash, index) => ({ event_id: `evt_${index}`, ingested_at: H + index, hash }));
}

function memoTx(memo: string | null): TransactionMemo {
	return { memo, payer: "signer", payerSigned: true, err: null, fee: null, slot: null, blockTime: null };
}

interface SourceOptions {
	greptimeLeaves: HourLeaf[];
	timescaleLeaves: HourLeaf[] | null;
	memo: string | null;
	rpcUrl?: string;
	configured?: boolean;
	onRpc?: () => void;
}

/** Ledger and devnet fakes for `headReadsFor`: a Greptime row naming one signature, and a devnet that returns `memo` for it. */
function sourcesFor(options: SourceOptions): HeadSources {
	const greptime = {
		hourLeaves: async () => options.greptimeLeaves,
		anchorForPeriod: async (periodStartMs: number) => anchorRow(periodStartMs, SIGNATURE),
	} satisfies Pick<GreptimeClient, "hourLeaves" | "anchorForPeriod">;
	const timescale = options.timescaleLeaves === null ? null : ({ hourLeaves: async () => options.timescaleLeaves ?? [] } satisfies Pick<TimescaleLedger, "hourLeaves">);
	const rpc = (): Pick<Rpc, "transactionMemo"> => {
		options.onRpc?.();
		return { transactionMemo: async () => memoTx(options.memo) };
	};
	return { greptime, timescale, devnet: { rpcUrl: options.rpcUrl ?? "https://api.devnet.solana.com", rpc, configured: options.configured ?? true, trustedSigners: new Set(["signer"]) } };
}

describe("the sweep fails open per hour", () => {
	const NEXT = H + 3_600_000;
	const LATER = H + 2 * 3_600_000;
	const SWEEP_NOW = H + 3 * 3_600_000;

	test("an hour whose check rejects does not stop the other hours, and the tick resolves", async () => {
		const checked: number[] = [];
		const sweep = new DivergenceSweep({
			anchoredHours: async () => [H, NEXT, LATER],
			check: async (periodStartMs) => {
				checked.push(periodStartMs);
				if (periodStartMs === NEXT) throw new Error("read failed");
				return { state: "off" };
			},
			nowMs: () => SWEEP_NOW,
		});
		await expect(sweep.tick()).resolves.toBeUndefined();
		expect(checked).toEqual([H, NEXT, LATER]);
	});

	test("a listing that rejects resolves the tick with no hour checked", async () => {
		const checked: number[] = [];
		const sweep = new DivergenceSweep({
			anchoredHours: async () => {
				throw new Error("listing failed");
			},
			check: async (periodStartMs) => {
				checked.push(periodStartMs);
				return { state: "off" };
			},
			nowMs: () => SWEEP_NOW,
		});
		await expect(sweep.tick()).resolves.toBeUndefined();
		expect(checked).toEqual([]);
	});
});

describe("chain B's head with no devnet head", () => {
	test("agreeing with a tampered Greptime, it does not remove the ledger-to-ledger alert", async () => {
		const reads: HeadReads = { greptime: async () => OTHER, timescale: async () => ROOT, devnet: async () => null, evm: async () => OTHER };
		const result = await run(detector({ reads }));
		expect(result.divergences.map((d) => d.kind)).toEqual(["timescale", "greptime-timescale"]);
	});

	test("still flags two ledgers that agree with each other but not with it", async () => {
		const reads: HeadReads = { greptime: async () => OTHER, timescale: async () => OTHER, devnet: async () => null, evm: async () => ROOT };
		const result = await run(detector({ reads }));
		expect(result.divergences.map((d) => d.kind)).toEqual(["greptime", "timescale"]);
	});
});

describe("the three heads from the ledgers", () => {
	const root = merkleRootHex([LEAF_A, LEAF_B]);
	const anchored = formatMemo({ periodStartMs: H, rootHex: root, count: 2 });

	test("the Greptime, Timescale and devnet roots agree: agree, no event", async () => {
		const { enqueue, messages } = queue();
		const sources = sourcesFor({ greptimeLeaves: leaves(LEAF_A, LEAF_B), timescaleLeaves: leaves(LEAF_A, LEAF_B), memo: anchored });
		const result = await run(detector({ reads: headReadsFor(sources), enqueue }));
		expect(result.status).toBe("agree");
		expect(result.heads).toEqual({ greptime: root, timescale: root, devnet: root });
		expect(messages).toEqual([]);
	});

	test("a Timescale index missing a member is the only mismatch: one alert naming timescale", async () => {
		const { enqueue, messages } = queue();
		const sources = sourcesFor({ greptimeLeaves: leaves(LEAF_A, LEAF_B), timescaleLeaves: leaves(LEAF_A), memo: anchored });
		const result = await run(detector({ reads: headReadsFor(sources), enqueue }));
		expect(result.divergences.map((d) => d.kind)).toEqual(["timescale"]);
		expect(messages).toHaveLength(1);
	});

	test("a non-devnet RPC URL is refused by the devnet guard: no RPC is built, devnet is unknown", async () => {
		let rpcBuilt = 0;
		const sources = sourcesFor({
			greptimeLeaves: leaves(LEAF_A, LEAF_B),
			timescaleLeaves: leaves(LEAF_A, LEAF_B),
			memo: anchored,
			rpcUrl: "https://api.mainnet-beta.solana.com",
			onRpc: () => {
				rpcBuilt += 1;
			},
		});
		const { enqueue, messages } = queue();
		const result = await run(detector({ reads: headReadsFor(sources), enqueue }));
		expect(rpcBuilt).toBe(0);
		expect(result.heads.devnet).toBeNull();
		expect(result.status).toBe("unknown");
		expect(messages).toEqual([]);
	});

	test("a memo that names another hour is unknown, not a divergence", async () => {
		const otherHour = formatMemo({ periodStartMs: H + 3_600_000, rootHex: OTHER, count: 2 });
		const { enqueue, messages } = queue();
		const sources = sourcesFor({ greptimeLeaves: leaves(LEAF_A, LEAF_B), timescaleLeaves: leaves(LEAF_A, LEAF_B), memo: otherHour });
		const result = await run(detector({ reads: headReadsFor(sources), enqueue }));
		expect(result.heads.devnet).toBeNull();
		expect(result.status).toBe("unknown");
		expect(messages).toEqual([]);
	});

	test("no Timescale index configured, or Solana not configured: that head is unknown and nothing is alerted", async () => {
		const { enqueue, messages } = queue();
		const noIndex = sourcesFor({ greptimeLeaves: leaves(LEAF_A, LEAF_B), timescaleLeaves: null, memo: anchored });
		const unconfigured = sourcesFor({ greptimeLeaves: leaves(LEAF_A, LEAF_B), timescaleLeaves: leaves(LEAF_A, LEAF_B), memo: anchored, configured: false });
		const a = await run(detector({ reads: headReadsFor(noIndex), enqueue }));
		const b = await run(detector({ reads: headReadsFor(unconfigured), enqueue }));
		expect(a.heads.timescale).toBeNull();
		expect(b.heads.devnet).toBeNull();
		expect(a.status).toBe("unknown");
		expect(b.status).toBe("unknown");
		expect(messages).toEqual([]);
	});
});

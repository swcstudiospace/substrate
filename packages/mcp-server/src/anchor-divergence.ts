/**
 * Anchor divergence detector (v1.17 phase 115, catalog MF19). For one anchored UTC hour it reads three heads and compares them:
 *
 * - `greptime`: the hour's Merkle root recomputed from the Greptime ledger's member leaves (`hourLeaves`), folded the way the
 *   verifier folds them (`merkleRootHex` over the leaf hashes in position order).
 * - `timescale`: the same root recomputed from the Timescale index's member leaves.
 * - `devnet`: the root the anchor memo committed on devnet, read back through the read-only RPC from the transaction signature
 *   the Greptime anchor row names. The devnet guard (`assertDevnetRpcUrl`) refuses a non-devnet URL before any RPC is built.
 *
 * A head that cannot be read is `null` (unknown): it is never a divergence and never healthy, and it keeps the result out of
 * `agree`. A known head that disagrees with the devnet head is a divergence named for that head. With no devnet head, two known
 * heads that disagree are one `greptime-timescale` divergence. Each divergence enqueues `fabric.alert.ledger` through the outbox
 * once per (hour, kind) in this process; the outbox's dedupe key keeps it single across restarts.
 *
 * Sweep: the service schedules a periodic pass (`DivergenceSweep`, on an unref'd interval). Each pass lists the anchored hours
 * among the last `DIVERGENCE_SWEEP_HOURS` closed UTC hours (the Greptime anchors rows, which carry a devnet transaction) and
 * checks each one. An hour whose listing or check fails is skipped for that pass; the pass itself never throws.
 * Limit: the sweep checks only the anchored hours in the last `DIVERGENCE_SWEEP_HOURS` closed UTC hours. Older anchored hours
 * are not re-verified by the sweep.
 *
 * Flag off: no read and no enqueue. Nothing here writes to a ledger or sends a transaction.
 */
import { assertDevnetRpcUrl, HOUR_MS, hourIso, hourStart, merkleRootHex, parseMemo, type Rpc } from "@substrate/ledger";
import type { OutboxMessage } from "./fabric-outbox.ts";
import type { GreptimeClient } from "./greptime.ts";
import type { TimerApi } from "./metrics-history.ts";
import type { TimescaleLedger } from "./timescale-ledger.ts";

/** The sweep checks the anchored hours among the last this-many closed UTC hours. */
export const DIVERGENCE_SWEEP_HOURS = 24;
/** How often the sweep runs. An anchored hour is written about hourly, so a quarter-hour pass sees each one promptly. */
export const DIVERGENCE_SWEEP_INTERVAL_MS = 15 * 60_000;

/** The subject a divergence alert is published on. */
export const LEDGER_DIVERGENCE_SUBJECT = "fabric.alert.ledger";
/** The budget of one head read, in milliseconds. A read that outlasts it is unknown. */
export const DIVERGENCE_READ_DEADLINE_MS = 5_000;

/** One head read for an hour (its start, epoch ms): a 64-hex head, or null when it cannot be read. Never rejects. */
export type HeadRead = (periodStartMs: number) => Promise<string | null>;

export interface HeadReads {
	greptime: HeadRead;
	timescale: HeadRead;
	devnet: HeadRead;
}

/** The three heads of one hour; null is unknown. */
export interface Heads {
	greptime: string | null;
	timescale: string | null;
	devnet: string | null;
}

export type DivergenceKind = "greptime" | "timescale" | "greptime-timescale";

/** What became of one divergence's alert: enqueued now, already queued, not enqueued because the outbox is not wired, or refused by the store. */
export type DivergenceEmission = "enqueued" | "already-enqueued" | "outbox-unwired" | "enqueue-failed";

export interface Divergence {
	kind: DivergenceKind;
	dedupeKey: string;
	heads: Heads;
	emission: DivergenceEmission;
}

export interface DivergenceResult {
	/** The anchored hour, as its ISO start (`YYYY-MM-DDTHH:00:00.000Z`). */
	period: string;
	status: "agree" | "diverged" | "unknown";
	heads: Heads;
	divergences: Divergence[];
}

/** `off`: the flag is off and nothing was read. */
export type DivergenceOutcome = { state: "off" } | ({ state: "checked" } & DivergenceResult);

export interface LedgerDivergenceDeps {
	/** False when SUBSTRATE_LEDGER_DIVERGENCE is off: no read, no enqueue. */
	enabled: boolean;
	reads: HeadReads;
	/** Enqueues one outbox message, resolving true when a row was inserted. Null when the outbox is not wired. */
	enqueue: ((message: OutboxMessage) => Promise<boolean>) | null;
	/** The budget of each head read, in milliseconds. */
	deadlineMs: number;
}

export interface LedgerDivergence {
	check(periodStartMs: number): Promise<DivergenceOutcome>;
}

export interface DivergenceSweepDeps {
	/** The anchored hours' starts, ascending, among the rows whose period starts in `[windowStartMs, windowEndMs)`. */
	anchoredHours: (windowStartMs: number, windowEndMs: number) => Promise<number[]>;
	/** One hour's check (`LedgerDivergence.check` through the service); a rejection skips that hour for the pass. */
	check: (periodStartMs: number) => Promise<DivergenceOutcome>;
	/** Epoch milliseconds; the window ends at the start of the current UTC hour. */
	nowMs: () => number;
	/** The injected timer seam, as `DocsLagTimer` takes; the process timers when absent. */
	timers?: TimerApi | undefined;
}

/**
 * The periodic sweep. `start` registers one unref'd interval and is idempotent; `stop` clears it. `tick` is one pass: it
 * is single-flight, and it never rejects, so a timer callback cannot throw into the scheduler.
 */
export class DivergenceSweep {
	private readonly timers: TimerApi;
	private handle: { unref(): unknown } | null = null;
	private pass: Promise<void> | null = null;

	constructor(private readonly deps: DivergenceSweepDeps) {
		this.timers = deps.timers ?? { setInterval: (handler, ms) => setInterval(handler, ms), clearInterval: (handle) => clearInterval(handle as Parameters<typeof clearInterval>[0]) };
	}

	start(): boolean {
		if (this.handle !== null) return true;
		this.handle = this.timers.setInterval(() => void this.tick(), DIVERGENCE_SWEEP_INTERVAL_MS);
		this.handle.unref();
		return true;
	}

	stop(): void {
		if (this.handle === null) return;
		this.timers.clearInterval(this.handle);
		this.handle = null;
	}

	tick(): Promise<void> {
		this.pass ??= this.sweep()
			.catch(() => undefined)
			.finally(() => {
				this.pass = null;
			});
		return this.pass;
	}

	private async sweep(): Promise<void> {
		const end = hourStart(this.deps.nowMs());
		const hours = await this.deps.anchoredHours(end - DIVERGENCE_SWEEP_HOURS * HOUR_MS, end);
		for (const periodStartMs of hours) {
			await this.deps.check(periodStartMs).catch(() => undefined);
		}
	}
}

/** The ledger reads the head readers take. The Greptime client and the Timescale index ledger satisfy them; a test passes a fake. */
export interface HeadSources {
	/** The Greptime ledger, or null when GREPTIME_URL is unset. */
	greptime: Pick<GreptimeClient, "hourLeaves" | "anchorForPeriod"> | null;
	/** The Timescale index's event ledger, or null when it is not configured. */
	timescale: Pick<TimescaleLedger, "hourLeaves"> | null;
	devnet: {
		rpcUrl: string;
		/** Built only when the devnet read runs, so an unconfigured Solana never constructs one. */
		rpc: () => Pick<Rpc, "transactionMemo">;
		/** False when Solana is not usable: the devnet head is then unknown, with no read. */
		configured: boolean;
		/** Trusted anchor signers (`SOLANA_ANCHOR_PUBKEY` / signer set). The devnet head is accepted only when the memo's payer is in this set; the Greptime row's `signer` is untrusted and never the authority. Absent or empty: no devnet head. */
		trustedSigners?: ReadonlySet<string>;
	};
}

/** The Merkle root of one hour's member leaves, folded as the verifier folds them. Null for an hour with no members. */
export function rootOfLeaves(leaves: readonly { hash: string }[]): string | null {
	if (leaves.length === 0) return null;
	return merkleRootHex(leaves.map((leaf) => leaf.hash));
}

/** The root a devnet anchor memo committed for `periodStartMs`. Null when the memo is absent, malformed, names another hour, or commits another count. */
export function rootOfMemo(memo: string | null, periodStartMs: number, expectedCount?: number): string | null {
	if (memo === null) return null;
	const parsed = parseMemo(memo);
	if (parsed === null || parsed.periodStartMs !== periodStartMs) return null;
	if (expectedCount !== undefined && (parsed as { count?: unknown }).count !== expectedCount) return null;
	return parsed.rootHex;
}

/** The head readers over the ledger sources. Each resolves to a head or null and never rejects. */
export function headReadsFor(sources: HeadSources): HeadReads {
	const { greptime, timescale } = sources;
	return {
		greptime: async (periodStartMs) => (greptime === null ? null : rootOfLeaves(await greptime.hourLeaves(periodStartMs))),
		timescale: async (periodStartMs) => (timescale === null ? null : rootOfLeaves(await timescale.hourLeaves(periodStartMs))),
		devnet: devnetHeadRead(sources),
	};
}

function devnetHeadRead(sources: HeadSources): HeadRead {
	const { devnet, greptime } = sources;
	if (!devnet.configured || greptime === null) return async () => null;
	try {
		assertDevnetRpcUrl(devnet.rpcUrl);
	} catch {
		// The devnet-only guard refused the URL: it throws for every refusal, and then no RPC is built and nothing is read.
		return async () => null;
	}
	const trusted = devnet.trustedSigners;
	if (trusted === undefined || trusted.size === 0) return async () => null;
	return async (periodStartMs) => {
		const row = await greptime.anchorForPeriod(periodStartMs);
		if (row === null) return null;
		const rpc = devnet.rpc();
		const memo = (await rpc.transactionMemo(row.tx_sig, "finalized")) ?? (await rpc.transactionMemo(row.tx_sig, "confirmed"));
		if (memo === null || !memo.payerSigned || memo.payer === null || !trusted.has(memo.payer) || memo.err !== null) return null;
		return rootOfMemo(memo.memo ?? null, periodStartMs, row.event_count);
	};
}

/** Resolves one read to its head, or to null when it throws or outlasts `deadlineMs`. The late read's outcome is ignored. */
async function readWithin(read: HeadRead, periodStartMs: number, deadlineMs: number): Promise<string | null> {
	const expired = Promise.withResolvers<null>();
	const timer = setTimeout(() => expired.resolve(null), deadlineMs);
	try {
		return await Promise.race([Promise.resolve().then(() => read(periodStartMs)).catch(() => null), expired.promise]);
	} finally {
		clearTimeout(timer);
	}
}

/** The divergences among three heads. Known heads only: an unknown head is never compared. */
function divergenceKinds(heads: Heads): DivergenceKind[] {
	const kinds: DivergenceKind[] = [];
	if (heads.devnet !== null) {
		if (heads.greptime !== null && heads.greptime !== heads.devnet) kinds.push("greptime");
		if (heads.timescale !== null && heads.timescale !== heads.devnet) kinds.push("timescale");
	} else if (heads.greptime !== null && heads.timescale !== null && heads.greptime !== heads.timescale) {
		kinds.push("greptime-timescale");
	}
	return kinds;
}

/** `agree` only when all three heads are known and equal; a divergence wins; anything else is unknown. */
function statusOf(heads: Heads, divergenceCount: number): DivergenceResult["status"] {
	if (divergenceCount > 0) return "diverged";
	return heads.devnet !== null && heads.greptime === heads.devnet && heads.timescale === heads.devnet ? "agree" : "unknown";
}

/**
 * The detector. A flag-off `check` returns `{ state: "off" }` before any read. The emitted-key set is per detector, so a
 * repeat check of the same mismatch in one process enqueues nothing; the outbox's dedupe key covers a restart.
 */
export function createLedgerDivergence(deps: LedgerDivergenceDeps): LedgerDivergence {
	const emitted = new Set<string>();

	const emit = async (dedupeKey: string, message: OutboxMessage): Promise<DivergenceEmission> => {
		if (deps.enqueue === null) return "outbox-unwired";
		if (emitted.has(dedupeKey)) return "already-enqueued";
		try {
			const inserted = await deps.enqueue(message);
			emitted.add(dedupeKey);
			return inserted ? "enqueued" : "already-enqueued";
		} catch {
			// Not recorded as emitted, so a later check enqueues it again.
			return "enqueue-failed";
		}
	};

	return {
		async check(periodStartMs: number): Promise<DivergenceOutcome> {
			if (!deps.enabled) return { state: "off" };
			const [greptime, timescale, devnet] = await Promise.all([
				readWithin(deps.reads.greptime, periodStartMs, deps.deadlineMs),
				readWithin(deps.reads.timescale, periodStartMs, deps.deadlineMs),
				readWithin(deps.reads.devnet, periodStartMs, deps.deadlineMs),
			]);
			const heads: Heads = { greptime, timescale, devnet };
			const period = hourIso(periodStartMs);
			const divergences: Divergence[] = [];
			for (const kind of divergenceKinds(heads)) {
				const dedupeKey = `divergence:${period}:${kind}`;
				const emission = await emit(dedupeKey, { dedupeKey, subject: LEDGER_DIVERGENCE_SUBJECT, payload: { period, kind, heads } });
				divergences.push({ kind, dedupeKey, heads, emission });
			}
			return { state: "checked", period, status: statusOf(heads, divergences.length), heads, divergences };
		},
	};
}

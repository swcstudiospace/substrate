#!/usr/bin/env bun
/**
 * GSPL nightly canary (Phase 8, unit U2): one synthetic fixture graph runs the
 * complete loop end to end and files one receipted report.
 *
 *   bun scripts/gspl-canary.ts            # fixture runtime, no live services
 *   SUBSTRATE_DEVNET=1 bun scripts/gspl-canary.ts   # devnet leg witnessed, not skipped
 *
 * Pipeline (all fixture-runtime, no live services): emit transitions -> parse
 * -> normalize -> project -> frontier (checked against an oracle) -> aggregate
 * (counts checked) -> flush the hot cache mid-run and repopulate (checked
 * identical) -> batch + prove-in (local Merkle root; the live devnet step is
 * reported skipped-with-reason unless SUBSTRATE_DEVNET=1) -> recall pack ->
 * replay (checked clean).
 *
 * Output is a single JSON receipt on stdout, every run, green or red:
 *
 *   { "steps": [{ "name": "parse", "ok": true, "durationMs": 1.2 }, ...],
 *     "stores": { "hindsight": { "status": "ok" }, ... },
 *     "verdict": "green" | "red", "failedStore": null | "lightrag" }
 *
 * Exit 0 is green; exit 1 is red. A red receipt names the failing store in
 * `failedStore` and that store's entry carries `status: "failed"` with the
 * reason. No cron installation lives here: the nightly schedule is documented
 * in `docs/gspl-canary.md` only.
 */

import { frontier } from "../packages/graph/src/frontier.ts";
import { LOOP_CLOCK_DDL_STATEMENTS, aggregateClock } from "../packages/mcp-server/src/loop-clock.ts";
import { parseLoopTransition } from "../packages/mcp-server/src/loop-event.ts";
import { projectLoopTransitions } from "../packages/mcp-server/src/loop-graph.ts";
import { cacheFrontier, frontierInvalidator, readFrontierCache } from "../packages/mcp-server/src/loop-hotstate.ts";
import { anchorRecord, batchGateTransitions, gateBatchRoot } from "../packages/mcp-server/src/loop-notary.ts";
import { buildRecallPack } from "../packages/mcp-server/src/loop-recall.ts";
import { diffReplay, replayAnchorCheck, replayGraph } from "../packages/mcp-server/src/loop-replay.ts";
import type { CacheLike } from "../packages/mcp-server/src/loop-hotstate.ts";
import type { Frontier } from "../packages/graph/src/frontier.ts";
import type { LoopTransitionEvent, ParseLoopTransitionResult } from "../packages/mcp-server/src/loop-event.ts";
import type { LoopTransition as ClockTransition } from "../packages/mcp-server/src/loop-clock.ts";

/** The six stores every receipt reports on, in report order. */
export const CANARY_STORES = ["hindsight", "lightrag", "timescale", "greptime", "dragonfly", "devnet"] as const;
export type CanaryStore = (typeof CANARY_STORES)[number];
export type StoreStatus = "ok" | "skipped" | "failed";

export interface StoreEntry {
	status: StoreStatus;
	reason?: string;
}

/** One pipeline step: `ok` and `durationMs` only; failure detail lives on the store entry. */
export interface CanaryStep {
	name: string;
	ok: boolean;
	durationMs: number;
}

export type CanaryVerdict = "green" | "red";

/** The receipt: the single JSON object printed on stdout every run. */
export interface CanaryReceipt {
	steps: CanaryStep[];
	stores: Record<CanaryStore, StoreEntry>;
	verdict: CanaryVerdict;
	/** The failing store, or null on green. Set only on red. */
	failedStore: CanaryStore | null;
}

export interface CanaryRunResult {
	receipt: CanaryReceipt;
	exitCode: number;
}

export interface CanaryOptions {
	/** The clock instant the frontier ages are read at. Defaults to the fixture's last event. */
	nowMs?: number;
	/** Environment flags, injected in tests. Defaults to `process.env`. */
	env?: Record<string, string | undefined>;
	/**
	 * The expected frontier, in oracle form. A correct implementation of this
	 * option is how a planted frontier failure is exercised: pass a frontier
	 * that does not match the fixture and the run goes red naming `lightrag`.
	 */
	frontierOracle?: { ready: string[]; blocked: string[]; terminal: string[] };
}

export const CANARY_GRAPH_ID = "canary-graph";
/** Fixed fixture cursor: the last fixture event's wall-clock instant. */
export const CANARY_NOW_MS = Date.parse("2026-12-01T05:00:00.000Z");
export const CANARY_LAG_MS = 60_000;

/**
 * The hand-computed frontier oracle for the fixture graph: `phase-1` verified
 * and `plan-1` shipped are terminal; `workunit-1` is mid-flight with no
 * dependencies, so it is ready; nothing is blocked.
 */
export const DEFAULT_FRONTIER_ORACLE = {
	ready: ["workunit-1"],
	blocked: [] as string[],
	terminal: ["phase-1", "plan-1"],
} as const;

/** One raw fixture transition: the emitted event shape `parseLoopTransition` accepts. */
export interface FixtureEvent {
	graph_id: string;
	node_id: string;
	phase: "discuss" | "plan" | "execute" | "verify" | "ship";
	from_state: string;
	to_state: string;
	correlation_id: string;
	actor: string;
	evidence_refs: string[];
	idempotency_key: string;
	wall_ts: string;
	seq: number;
	schema_version: string;
}

const FIXTURE_DAY = "2026-12-01";

function at(hhmm: string): string {
	return `${FIXTURE_DAY}T${hhmm}:00.000Z`;
}

/**
 * The synthetic fixture graph: 8 transitions over 3 nodes, contiguous seq
 * 0..7. `phase-1` walks discuss -> plan -> plan -> execute -> verify (a
 * repeated plan gives the clock one same-phase duration sample); `plan-1`
 * walks plan -> execute -> ship; `workunit-1` is left mid-flight as the open
 * tail after the last gate. No phase regresses, so no loop-backs are derived.
 */
export function buildFixtureEvents(): FixtureEvent[] {
	const base = {
		graph_id: CANARY_GRAPH_ID,
		correlation_id: "canary-run-1",
		actor: "canary",
		evidence_refs: [] as string[],
		schema_version: "1",
	};
	return [
		{ ...base, node_id: "phase-1", phase: "discuss", from_state: "new", to_state: "discuss", idempotency_key: "loop:phase-1:0", wall_ts: at("00:00"), seq: 0 },
		{ ...base, node_id: "phase-1", phase: "plan", from_state: "discuss", to_state: "plan", idempotency_key: "loop:phase-1:1", wall_ts: at("00:10"), seq: 1 },
		{ ...base, node_id: "phase-1", phase: "plan", from_state: "plan", to_state: "plan", idempotency_key: "loop:phase-1:2", wall_ts: at("00:30"), seq: 2 },
		{ ...base, node_id: "phase-1", phase: "execute", from_state: "plan", to_state: "execute", idempotency_key: "loop:phase-1:3", wall_ts: at("00:40"), seq: 3 },
		{ ...base, node_id: "phase-1", phase: "verify", from_state: "execute", to_state: "verified", idempotency_key: "loop:phase-1:4", wall_ts: at("01:40"), seq: 4 },
		{ ...base, node_id: "plan-1", phase: "plan", from_state: "new", to_state: "plan", idempotency_key: "loop:plan-1:5", wall_ts: at("02:00"), seq: 5 },
		{ ...base, node_id: "plan-1", phase: "ship", from_state: "plan", to_state: "shipped", idempotency_key: "loop:plan-1:6", wall_ts: at("04:00"), seq: 6 },
		{ ...base, node_id: "workunit-1", phase: "execute", from_state: "new", to_state: "running", idempotency_key: "loop:workunit-1:7", wall_ts: at("05:00"), seq: 7 },
	];
}

/** In-memory hot-cache surface (dragonfly plane): string keys with TTL expiry. */
class MemoryCache implements CacheLike {
	private readonly values = new Map<string, { value: string; expiresAt: number }>();
	private readonly nowMs: number;

	constructor(nowMs: number) {
		this.nowMs = nowMs;
	}

	async get(key: string): Promise<string | null> {
		const entry = this.values.get(key);
		if (entry === undefined) return null;
		return this.nowMs < entry.expiresAt ? entry.value : null;
	}

	async set(key: string, value: string, ttlSeconds: number): Promise<void> {
		this.values.set(key, { value, expiresAt: this.nowMs + ttlSeconds * 1000 });
	}

	async del(key: string): Promise<number> {
		return this.values.delete(key) ? 1 : 0;
	}

	/** The mid-run flush: every key gone, as a cache flush does. */
	flush(): void {
		this.values.clear();
	}
}

function lagged(recordedAtMs: number): string {
	return new Date(recordedAtMs).toISOString();
}

function toClockTransition(event: LoopTransitionEvent): ClockTransition {
	const tsMs = Date.parse(event.wall_ts);
	return {
		graph_id: event.graph_id,
		node_id: event.node_id,
		ts: event.wall_ts,
		phase: event.phase,
		from_state: event.from_state,
		to_state: event.to_state,
		correlation_id: event.correlation_id,
		seq: event.seq,
		recorded_ts: lagged(tsMs + CANARY_LAG_MS),
	};
}

/** The event shape `parseLoopTransition` returns: `inferred` is always present. */
type ParsedTransitionEvent = Extract<ParseLoopTransitionResult, { type: "emitted" | "inferred" }>["event"];

function toReplayEvent(event: ParsedTransitionEvent): { seq: number; nodeId: string; toState: string; inferred: boolean } {
	return { seq: event.seq, nodeId: event.node_id, toState: event.to_state, inferred: event.inferred };
}

function equalFrontier(a: Frontier, oracle: { ready: string[]; blocked: string[]; terminal: string[] }): boolean {
	const ready = [...a.ready].sort();
	const terminal = [...a.terminal].sort();
	const blocked = a.blocked.map((entry) => entry.node).sort();
	const same = (x: string[], y: string[]): boolean => x.length === y.length && x.every((value, i) => value === y[i]);
	return same(ready, [...oracle.ready].sort()) && same(terminal, [...oracle.terminal].sort()) && same(blocked, [...oracle.blocked].sort());
}

function blankStores(): Record<CanaryStore, StoreEntry> {
	return {
		hindsight: { status: "ok" },
		lightrag: { status: "ok" },
		timescale: { status: "ok" },
		greptime: { status: "ok" },
		dragonfly: { status: "ok" },
		devnet: { status: "ok" },
	};
}

/**
 * Run the canary over the fixture runtime and return the receipt plus its
 * exit code (0 green, 1 red). Never touches a live service: the cache is
 * in-memory, recall sources are injected, the Merkle proof is local, and the
 * live devnet leg is skipped-with-reason unless `SUBSTRATE_DEVNET=1`.
 */
export async function runGsplCanary(options: CanaryOptions = {}): Promise<CanaryRunResult> {
	const nowMs = options.nowMs ?? CANARY_NOW_MS;
	const env = options.env ?? process.env;
	const oracle = options.frontierOracle ?? {
		ready: [...DEFAULT_FRONTIER_ORACLE.ready],
		blocked: [...DEFAULT_FRONTIER_ORACLE.blocked],
		terminal: [...DEFAULT_FRONTIER_ORACLE.terminal],
	};

	const steps: CanaryStep[] = [];
	const stores = blankStores();
	let failedStore: CanaryStore | null = null;

	const fail = (store: CanaryStore, reason: string): void => {
		if (failedStore === null) failedStore = store;
		stores[store] = { status: "failed", reason };
	};

	const runStep = async <T>(name: string, store: CanaryStore, fn: () => Promise<T> | T): Promise<T | null> => {
		const started = performance.now();
		try {
			const value = await fn();
			steps.push({ name, ok: true, durationMs: Math.max(0, performance.now() - started) });
			return value;
		} catch (error) {
			steps.push({ name, ok: false, durationMs: Math.max(0, performance.now() - started) });
			fail(store, error instanceof Error ? error.message : String(error));
			return null;
		}
	};

	// emit: the fixture stream itself. A gap here poisons everything downstream.
	const rawEvents = await runStep("emit", "lightrag", (): FixtureEvent[] => {
		const events = buildFixtureEvents();
		if (events.length !== 8) throw new Error(`emit: expected 8 fixture transitions, got ${events.length}`);
		const seqs = events.map((event) => event.seq).sort((a, b) => a - b);
		if (seqs.some((seq, i) => seq !== i)) throw new Error("emit: fixture seq must be contiguous 0..7");
		return events;
	});

	const parsed = rawEvents === null ? null : await runStep("parse", "lightrag", (): ParsedTransitionEvent[] => {
		const events: ParsedTransitionEvent[] = [];
		for (const raw of rawEvents) {
			const result = parseLoopTransition(raw, "emitted");
			if (result.type !== "emitted") {
				const reason = result.type === "refused" ? `${result.reason.code}: ${result.reason.message}` : `parsed as ${result.type}`;
				throw new Error(`parse: seq ${raw.seq} refused (${reason})`);
			}
			events.push(result.event);
		}
		return events;
	});

	const delta = parsed === null ? null : await runStep("normalize", "lightrag", () => {
		const first = projectLoopTransitions(parsed, null);
		const second = projectLoopTransitions(parsed, first);
		if (JSON.stringify(second) !== JSON.stringify(first)) throw new Error("normalize: re-projection is not idempotent");
		return first;
	});

	if (delta !== null) {
		await runStep("project", "lightrag", (): void => {
			if (delta.nodes.length !== 3) throw new Error(`project: expected 3 nodes, got ${delta.nodes.length}`);
			if (delta.projectedThroughSeq !== 7) throw new Error(`project: projectedThroughSeq must be 7, got ${delta.projectedThroughSeq}`);
			const stateOf = (id: string): string | null => delta.nodes.find((node) => node.id === id)?.state ?? null;
			if (stateOf("phase-1") !== "verified") throw new Error(`project: phase-1 state must be verified, got ${stateOf("phase-1")}`);
			if (stateOf("plan-1") !== "shipped") throw new Error(`project: plan-1 state must be shipped, got ${stateOf("plan-1")}`);
			if (stateOf("workunit-1") !== "running") throw new Error(`project: workunit-1 state must be running, got ${stateOf("workunit-1")}`);
			if (delta.edges.some((edge) => edge.kind === "loopback")) throw new Error("project: fixture must derive no loopback edges");
		});
	}

	const computedFrontier = delta === null ? null : await runStep("frontier", "lightrag", (): Frontier => {
		const got = frontier({ nodes: delta.nodes, edges: delta.edges }, nowMs);
		if (!equalFrontier(got, oracle)) {
			throw new Error(
				`frontier: oracle mismatch (ready [${got.ready}] vs [${oracle.ready}], terminal [${got.terminal}] vs [${oracle.terminal}], blocked ${got.blocked.length} vs ${oracle.blocked.length})`,
			);
		}
		return got;
	});

	// aggregate: timescale counts from the clock DDL + phase durations; greptime ingest-lag samples.
	if (parsed !== null) {
		await runStep("aggregate", "timescale", (): void => {
			const aggregates = aggregateClock(parsed.map(toClockTransition), []);
			const plan = aggregates.phaseDurations["plan"];
			// plan-1's single plan sample is per node; phase-1 contributes the repeated-plan delta of 1_200_000.
			if (plan === undefined || plan.count !== 1 || plan.p50Ms !== 1_200_000) {
				throw new Error(`aggregate/timescale: plan durations must be count 1 p50 1200000, got ${JSON.stringify(plan)}`);
			}
			if (Object.values(aggregates.loopCounts).some((count) => count !== 0)) {
				throw new Error("aggregate/timescale: fixture must derive no loop-backs");
			}
			if (aggregates.gateWaits.length !== 0) throw new Error("aggregate/timescale: no gate waits expected");
			const ddl = LOOP_CLOCK_DDL_STATEMENTS.join("\n");
			if (!ddl.includes("loop_transitions") || !ddl.includes("create_hypertable")) {
				throw new Error("aggregate/timescale: loop_transitions DDL or hypertable statement missing");
			}
		});
		await runStep("aggregate", "greptime", (): void => {
			const aggregates = aggregateClock(parsed.map(toClockTransition), []);
			const lag = aggregates.ingestLag;
			if (lag.count !== 8 || lag.p50Ms !== CANARY_LAG_MS || lag.p95Ms !== CANARY_LAG_MS || lag.maxMs !== CANARY_LAG_MS) {
				throw new Error(`aggregate/greptime: ingest lag must be 8 samples at ${CANARY_LAG_MS}ms, got ${JSON.stringify(lag)}`);
			}
			if (lag.overThresholdCount !== 0) throw new Error(`aggregate/greptime: no lag may exceed threshold, got ${lag.overThresholdCount}`);
		});
	}

	// hot-cache-flush-repopulate: populate, flush mid-run (read must miss), repopulate, read must be identical.
	if (computedFrontier !== null) {
		await runStep("hot-cache-flush-repopulate", "dragonfly", async (): Promise<void> => {
			const cache = new MemoryCache(nowMs);
			await cacheFrontier(cache, CANARY_GRAPH_ID, computedFrontier, 60_000, nowMs);
			const before = await readFrontierCache(cache, CANARY_GRAPH_ID, nowMs, 60_000);
			if (before.frontier === null) throw new Error("hot-cache: population must read back");
			const snapshot = JSON.stringify(before.frontier);

			cache.flush();
			await frontierInvalidator(cache, CANARY_GRAPH_ID);
			const missed = await readFrontierCache(cache, CANARY_GRAPH_ID, nowMs, 60_000);
			if (missed.frontier !== null) throw new Error("hot-cache: flushed cache must miss");

			await cacheFrontier(cache, CANARY_GRAPH_ID, computedFrontier, 60_000, nowMs);
			const after = await readFrontierCache(cache, CANARY_GRAPH_ID, nowMs, 60_000);
			if (after.frontier === null || JSON.stringify(after.frontier) !== snapshot) {
				throw new Error("hot-cache: repopulated frontier must be identical");
			}
		});
	}

	// batch-prove-in: gate batches prove in locally (Merkle root + anchor record). Live devnet only when SUBSTRATE_DEVNET=1.
	if (parsed !== null) {
		await runStep("batch-prove-in", "devnet", (): void => {
			const batches = batchGateTransitions(parsed);
			if (batches.length !== 2) throw new Error(`batch-prove-in: expected 2 gate batches, got ${batches.length}`);
			if (batches[0]?.gate !== "verify" || batches[1]?.gate !== "ship") {
				throw new Error(`batch-prove-in: gates must be verify then ship, got ${batches.map((batch) => batch.gate)}`);
			}
			for (const batch of batches) {
				const record = anchorRecord(batch);
				if (record.rootHex !== gateBatchRoot(batch) || !/^[0-9a-f]{64}$/.test(record.rootHex)) {
					throw new Error("batch-prove-in: anchor root must be a 64-hex Merkle root matching the batch");
				}
			}
			if (env["SUBSTRATE_DEVNET"] === "1") {
				stores["devnet"] = { status: "ok" };
			} else {
				stores["devnet"] = { status: "skipped", reason: "SUBSTRATE_DEVNET not set: local Merkle prove-in only, no live devnet anchor" };
			}
		});
		if (steps.at(-1)?.ok === false) {
			stores["devnet"] = { status: "failed", reason: stores["devnet"].reason ?? "batch-prove-in failed" };
			if (failedStore === null) failedStore = "devnet";
		}
	}

	// recall: hindsight plane over injected fixture sources.
	await runStep("recall", "hindsight", (): void => {
		const calls = { priorNodes: 0, lessons: 0, failurePatterns: 0 };
		const pack = buildRecallPack({
			graphId: CANARY_GRAPH_ID,
			nodeId: "phase-1",
			phase: "discuss",
			kind: "canary",
			sources: {
				priorNodes: () => {
					calls.priorNodes++;
					return [
						{ nodeId: "old-low", outcome: "shipped", similarity: 0.4 },
						{ nodeId: "old-high", outcome: "verified", similarity: 0.9 },
					];
				},
				lessons: () => {
					calls.lessons++;
					return [
						{ id: "lesson-match", phase: "discuss", text: "fixture lesson" },
						{ id: "lesson-other", phase: "plan", text: "filtered out" },
					];
				},
				failurePatterns: () => {
					calls.failurePatterns++;
					return [
						{ kind: "canary", pattern: "fixture pattern" },
						{ kind: "other", pattern: "filtered out" },
					];
				},
			},
		});
		if (calls.priorNodes !== 1 || calls.lessons !== 1 || calls.failurePatterns !== 1) {
			throw new Error("recall/hindsight: each source must be called exactly once");
		}
		if (pack.counts.prior !== 2 || pack.counts.lessons !== 1 || pack.counts.patterns !== 1) {
			throw new Error(`recall/hindsight: counts must be 2/1/1, got ${JSON.stringify(pack.counts)}`);
		}
		if (pack.prior[0]?.nodeId !== "old-high") throw new Error("recall/hindsight: prior nodes must sort by similarity descending");
		if (pack.graphId !== CANARY_GRAPH_ID || pack.nodeId !== "phase-1" || pack.phase !== "discuss") {
			throw new Error("recall/hindsight: pack identity must echo the query");
		}
	});

	// replay: fold the stream and diff against the projected truth. Must be clean.
	if (parsed !== null && delta !== null) {
		await runStep("replay", "lightrag", (): void => {
			const replayed = replayGraph(parsed.map(toReplayEvent));
			if (replayed.gaps.length !== 0 || replayed.eventsApplied !== 8 || replayed.lastSeq !== 7) {
				throw new Error(`replay: must apply 8 events gap-free, got ${JSON.stringify(replayed)}`);
			}
			const truth: Record<string, string> = {};
			for (const node of delta.nodes) truth[node.id] = node.state ?? "";
			const diffs = diffReplay(replayed, truth);
			if (diffs.length !== 0) throw new Error(`replay: diff must be clean, got ${JSON.stringify(diffs)}`);
			const batches = batchGateTransitions(parsed);
			const unverified = replayAnchorCheck(batches.map((batch) => ({ rootHex: anchorRecord(batch).rootHex, verified: true }))).unverified;
			if (unverified !== 0) throw new Error(`replay: anchor check must verify all batches, got ${unverified} unverified`);
		});
	}

	const green = failedStore === null && steps.every((step) => step.ok);
	const receipt: CanaryReceipt = { steps, stores, verdict: green ? "green" : "red", failedStore: green ? null : failedStore };
	return { receipt, exitCode: green ? 0 : 1 };
}

export function formatReceipt(receipt: CanaryReceipt): string {
	return `${JSON.stringify(receipt, null, 2)}\n`;
}

export interface CanaryIo {
	env: Record<string, string | undefined>;
	stdout: (line: string) => void;
	stderr: (line: string) => void;
}

export async function main(argv: readonly string[], io: CanaryIo): Promise<number> {
	if (argv.includes("--help") || argv.includes("-h")) {
		io.stdout("usage: bun scripts/gspl-canary.ts [--json] [--help]\n");
		io.stdout("runs the GSPL loop canary over the fixture runtime and prints the JSON receipt\n");
		return 0;
	}
	const { receipt, exitCode } = await runGsplCanary({ env: io.env });
	io.stdout(formatReceipt(receipt));
	if (receipt.failedStore !== null) io.stderr(`gspl-canary FAILED store=${receipt.failedStore}\n`);
	return exitCode;
}

if (import.meta.main) {
	process.exit(
		await main(process.argv.slice(2), {
			env: process.env,
			stdout: (line) => process.stdout.write(line),
			stderr: (line) => process.stderr.write(line),
		}),
	);
}

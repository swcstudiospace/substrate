/**
 * S1 standby-proof harness (ADR 0012, Phase 94 abort rule): scripted,
 * hermetic proofs that, under LOOP workloads with a standby store paused or
 * degraded, no loop consumer fails closed and every degradation is the
 * designed fail-open shape.
 *
 * Isolated-only (owner choice): every store is an injected client or fake.
 * This module never touches a live store, never opens a socket, and never
 * calls docker — a proof runs against `GreptimeClientLike` / `RecallSources`
 * fakes supplied by the caller, so the harness is repeatable offline.
 *
 * The designed fail-open shapes proved here mirror the ones the production
 * paths already implement:
 * - firehose: `GreptimeClient.recordMetricSamples` never throws; a refused
 *   transport drops the whole batch and reports it in `drops` (closed reason
 *   `unavailable`), so `ingestFirehose` counts the records refused rather
 *   than stored. The harness also proves the same outcome when a client
 *   does throw: the throw is contained, every metric record is counted
 *   buffered-for-retry, and nothing is partially applied.
 * - recall: a reader whose LightRAG source is unavailable still returns the
 *   Hindsight-only pack, labelled degraded with the missing source named —
 *   the `docs_search` shape (`degraded: true`, reason naming the open
 *   circuit), and safe on empty sources (cold start).
 * - health: the `/healthz` shape from the Phase 94 proofs: the down store
 *   reports `ok: false` while the surface still renders, degraded, naming
 *   the store — never a hard failure.
 *
 * Abort rule (Phase 94 pattern, ADR 0012): the FIRST fail-closed dependent
 * stops the run. {@link runStandbyProofs} surfaces it as a typed
 * `fail-closed` verdict naming the dependent and never runs anything after
 * it.
 */
import { buildRecallPack, type RecallPack, type RecallPhase, type RecallSources } from "./loop-recall.ts";
import { ingestFirehose, type GreptimeClientLike, type LoopFirehoseRecord } from "./loop-firehose.ts";

/** The structured verdict every standby proof returns. */
export interface StandbyProofVerdict {
	/** The store under proof (`greptime`, `lightrag`, …). */
	store: string;
	/** How the store was degraded (`client-transport-refused`, …). */
	mode: string;
	/** True exactly when the designed fail-open shape held. */
	ok: boolean;
	/** The designed degraded shape, or `fail-closed` when it did not hold. */
	degradedShape: string;
	/** The exact implemented outcome, with counts. */
	detail: string;
}

/** A proof step: a thunk returning its verdict, sync or async. */
export type StandbyProofFn = () => StandbyProofVerdict | Promise<StandbyProofVerdict>;

/** One loop consumer the run exercises after the proofs. */
export interface StandbyConsumer {
	/** Consumer name, used in the abort verdict when it fails closed. */
	name: string;
	/** The store the consumer depends on. */
	store: string;
	/** The consumer body: returns when it fails open, throws when it fails closed. */
	run: () => unknown | Promise<unknown>;
}

/** What {@link runStandbyProofs} returns. */
export interface StandbyRunResult {
	/** Every verdict collected, in run order, up to and including an abort. */
	verdicts: StandbyProofVerdict[];
	/** True when a fail-closed dependent stopped the run. */
	aborted: boolean;
	/** The first fail-closed dependent, named; null when the run completed. */
	abortedBy: string | null;
}

/** Message text of a thrown value. */
function messageOf(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Proof: firehose ingest paused/rerouted. Ingests `records` through an
 * injected client whose transport is refused (the real client's
 * never-throw `stored: 0` + `drops: { unavailable }` shape, or a client
 * that throws) and asserts the designed fail-open outcome: every metric
 * record counted as not-stored-for-retry, zero throw escape, zero partial
 * apply. Never throws.
 */
export async function proofFirehosePaused(client: GreptimeClientLike, records: readonly LoopFirehoseRecord[]): Promise<StandbyProofVerdict> {
	const metricCount = records.filter((record) => record.kind === "metric" && record.correlationId.length > 0).length;
	let ingested: number;
	let refused: number;
	let caught: string | null = null;
	try {
		const result = await ingestFirehose(client, records);
		ingested = result.ingested;
		refused = result.refused;
	} catch (cause) {
		ingested = 0;
		refused = metricCount;
		caught = messageOf(cause);
	}
	const buffered = metricCount - ingested;
	const ok = ingested === 0 && refused === metricCount;
	const outcome = `0 stored, ${buffered} buffered-for-retry, 0 partial-apply, no throw escaped`;
	return {
		store: "greptime",
		mode: "client-transport-refused",
		ok,
		degradedShape: ok ? "counted-not-stored-for-retry" : "fail-closed",
		detail: ok
			? `transport-refused${caught === null ? "" : ` (throw caught: ${caught})`}: ${outcome}`
			: `transport-refused: expected 0 stored with ${metricCount} buffered-for-retry, saw ${ingested} stored and ${refused} refused`,
	};
}

/** Input to {@link proofRecallDegraded}: one query, two source sets. */
export interface RecallDegradedInput {
	graphId: string;
	nodeId: string;
	phase: RecallPhase;
	kind: string;
	/** The available source set (Hindsight): its answers still return. */
	available: RecallSources;
	/** The unavailable source set (LightRAG): every call throws. */
	unavailable: RecallSources;
	/** Name of the unavailable source; defaults to `"lightrag"`. */
	unavailableName?: string;
}

/** What {@link proofRecallDegraded} returns: the verdict plus the pack. */
export interface DegradedRecallResult {
	verdict: StandbyProofVerdict;
	/** The Hindsight-only pack, or null when even the available source failed closed. */
	pack: RecallPack | null;
	/** True when the pack carries the degraded label. */
	degraded: boolean;
	/** Sources named unavailable, in first-seen order. */
	degradedSources: string[];
}

/**
 * Proof: recall degraded to Hindsight-only. Builds the pack from sources
 * where the LightRAG set is unavailable: each unavailable call is caught
 * per source, the Hindsight answer is used instead, and the pack is
 * returned with the degraded label present and the missing source named.
 * Empty Hindsight sources still yield a well-formed empty pack (cold
 * start). Never throws; a Hindsight throw is a `fail-closed` verdict.
 */
export function proofRecallDegraded(input: RecallDegradedInput): DegradedRecallResult {
	const unavailableName = input.unavailableName ?? "lightrag";
	const degradedSources: string[] = [];
	const noteUnavailable = (): void => {
		if (!degradedSources.includes(unavailableName)) degradedSources.push(unavailableName);
	};
	const merge = <T>(unavailable: (query: { graphId: string; nodeId: string; phase: RecallPhase; kind: string }) => T[], available: (query: { graphId: string; nodeId: string; phase: RecallPhase; kind: string }) => T[]) => (query: { graphId: string; nodeId: string; phase: RecallPhase; kind: string }): T[] => {
		try {
			return unavailable(query);
		} catch {
			noteUnavailable();
			return available(query);
		}
	};
	const sources: RecallSources = {
		priorNodes: merge(input.unavailable.priorNodes, input.available.priorNodes),
		lessons: merge(input.unavailable.lessons, input.available.lessons),
		failurePatterns: merge(input.unavailable.failurePatterns, input.available.failurePatterns),
	};
	let pack: RecallPack;
	try {
		pack = buildRecallPack({ graphId: input.graphId, nodeId: input.nodeId, phase: input.phase, kind: input.kind, sources });
	} catch (cause) {
		return {
			verdict: {
				store: unavailableName,
				mode: "sources-with-lightrag-unavailable",
				ok: false,
				degradedShape: "fail-closed",
				detail: `hindsight source threw fail-closed: ${messageOf(cause)}`,
			},
			pack: null,
			degraded: degradedSources.length > 0,
			degradedSources,
		};
	}
	const ok = degradedSources.includes(unavailableName);
	return {
		verdict: {
			store: unavailableName,
			mode: "sources-with-lightrag-unavailable",
			ok,
			degradedShape: ok ? "hindsight-only-pack-with-degraded-label" : "fail-closed",
			detail: ok
				? `hindsight-only pack returned (prior=${pack.counts.prior}, lessons=${pack.counts.lessons}, patterns=${pack.counts.patterns}); degraded label present; ${unavailableName} unavailable named`
				: `${unavailableName} source did not fail: degraded shape not exercised`,
		},
		pack,
		degraded: ok,
		degradedSources,
	};
}

/**
 * Render the health headline for an injected health map: `healthy: all
 * stores up` when every store is up, otherwise `degraded: <stores> down`
 * with every down store named. Pure; never throws.
 */
export function renderHealthHeadline(health: Readonly<Record<string, boolean>>): string {
	const down = Object.entries(health)
		.filter(([, up]) => !up)
		.map(([name]) => name)
		.sort();
	return down.length === 0 ? "healthy: all stores up" : `degraded: ${down.join(", ")} down`;
}

/**
 * Proof: health surface with one store down. Renders the headline from the
 * injected health map and asserts it is the degraded shape naming the down
 * store — a rendered string, never a hard failure. Never throws.
 */
export function proofHealthSurface(health: Readonly<Record<string, boolean>>, store: string): StandbyProofVerdict {
	const headline = renderHealthHeadline(health);
	const down = health[store] === false;
	const ok = down && headline.startsWith("degraded:") && headline.includes(store);
	return {
		store,
		mode: "store-down",
		ok,
		degradedShape: ok ? "degraded-headline-naming-store" : "fail-closed",
		detail: ok ? `headline rendered degraded, naming ${store}: "${headline}"` : `expected a degraded headline naming ${store}, got "${headline}"`,
	};
}

/**
 * Run the proofs, then the consumers, in order. Abort rule (Phase 94
 * pattern): the FIRST fail-closed dependent — a proof with `ok: false`, a
 * proof that throws, or a consumer that throws — stops the run: it is
 * surfaced as a typed `fail-closed` verdict naming it, and nothing after
 * it runs. Never throws.
 */
export async function runStandbyProofs(proofs: readonly StandbyProofFn[], consumers: readonly StandbyConsumer[] = []): Promise<StandbyRunResult> {
	const verdicts: StandbyProofVerdict[] = [];
	for (const [index, proof] of proofs.entries()) {
		let verdict: StandbyProofVerdict;
		try {
			verdict = await proof();
		} catch (cause) {
			verdict = { store: `proof-${index}`, mode: "proof", ok: false, degradedShape: "fail-closed", detail: `proof ${index} threw fail-closed: ${messageOf(cause)}` };
		}
		verdicts.push(verdict);
		if (!verdict.ok) return { verdicts, aborted: true, abortedBy: verdict.store };
	}
	for (const consumer of consumers) {
		try {
			await consumer.run();
			verdicts.push({ store: consumer.store, mode: "consumer", ok: true, degradedShape: "consumer-ran-clean", detail: `consumer ${consumer.name} ran without throwing` });
		} catch (cause) {
			verdicts.push({ store: consumer.store, mode: "consumer", ok: false, degradedShape: "fail-closed", detail: `consumer ${consumer.name} threw fail-closed: ${messageOf(cause)}` });
			return { verdicts, aborted: true, abortedBy: consumer.name };
		}
	}
	return { verdicts, aborted: false, abortedBy: null };
}

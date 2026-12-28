/**
 * RAG module state shared by both doors (the MCP tools and the REST routes): the state machine singleton, the
 * LightRAG replay cache and the pure helpers around them. The flows that drive them are in `rag-flow.ts`.
 */
import { createHash } from "node:crypto";
import type { RagMachineSettings } from "./config.ts";
import { UNTRUSTED_DOCS_NOTICE, withInferredDegraded } from "./docs-search.ts";
import { LIGHTRAG_SNIPPET_CAP } from "./planes/lightrag.ts";
import type { Substrate } from "./service.ts";
import {
	canTransitionRagState,
	ragStateHash,
	type PlanningGraphRelation,
	type RagLightragChunk,
	type RagLightragResult,
	type RagState,
	type RagStateSnapshot,
	type SearchGraphStats,
	type Surface,
} from "./types.ts";

/**
 * Explicit RAG state machine (SPE-19388, SPE-19384). One process-wide
 * singleton (`ragMachine`, shared by the MCP tools and the REST routes);
 * both doors only report transitions into it, so the breaker
 * survives across turns. The machine never blocks serving: an illegal
 * transition is logged and ignored, and every mutation carries a fresh
 * `stateHash` so pollers detect change by hash comparison.
 *
 * Steering is prompt augmentation: the STEERING state carries entity hints
 * into the LightRAG query. Updates are idempotent under an operation key:
 * replaying a key returns the stored snapshot without re-transitioning.
 */
export class RagStateMachine {
	private state: RagState = "IDLE";
	private consecutiveFailures = 0;
	private consecutiveSuccesses = 0;
	private lastReason: string | undefined;
	private updatedAt = new Date().toISOString();
	private openedAt: number | null = null;
	private probing = false;
	private readonly seen = new Map<string, RagStateSnapshot>();

	snapshot(): RagStateSnapshot {
		const snapshot: RagStateSnapshot = {
			state: this.state,
			updatedAt: this.updatedAt,
			consecutiveFailures: this.consecutiveFailures,
			consecutiveSuccesses: this.consecutiveSuccesses,
			...(this.lastReason !== undefined ? { lastReason: this.lastReason } : {}),
			stateHash: ragStateHash(this.state, this.consecutiveFailures, this.consecutiveSuccesses, this.lastReason),
		};
		return snapshot;
	}

	/** Test seam: forget everything, including idempotency keys. */
	reset(): void {
		this.state = "IDLE";
		this.consecutiveFailures = 0;
		this.consecutiveSuccesses = 0;
		this.lastReason = undefined;
		this.updatedAt = new Date().toISOString();
		this.openedAt = null;
		this.probing = false;
		this.seen.clear();
	}

	private log(from: RagState, to: RagState, reason: string | undefined, duplicate: boolean): void {
		process.stderr.write(
			`${JSON.stringify({ source: "substrate", event: "rag-state", from, to, reason: reason ?? null, duplicate })}\n`,
		);
	}

	private store(operationKey: string | undefined, snapshot: RagStateSnapshot): RagStateSnapshot {
		if (operationKey === undefined) return snapshot;
		if (this.seen.size >= 200) {
			const oldest = this.seen.keys().next();
			if (!oldest.done) this.seen.delete(oldest.value);
		}
		this.seen.set(operationKey, snapshot);
		return snapshot;
	}

	transition(to: RagState, reason?: string, operationKey?: string): RagStateSnapshot {
		if (operationKey !== undefined) {
			const prior = this.seen.get(operationKey);
			if (prior !== undefined) {
				this.log(this.state, prior.state, reason, true);
				return prior;
			}
		}
		const from = this.state;
		if (!canTransitionRagState(from, to)) {
			this.log(from, to, reason ?? "illegal-transition-refused", false);
			return this.store(operationKey, this.snapshot());
		}
		this.state = to;
		if (reason !== undefined) this.lastReason = reason;
		if (to === "ERROR") this.openedAt = Date.now();
		if (to === "IDLE") this.openedAt = null;
		this.updatedAt = new Date().toISOString();
		this.log(from, to, reason, false);
		return this.store(operationKey, this.snapshot());
	}

	/**
	 * An ingest or a search steers and refreshes context through the machine. It does not while the breaker is open:
	 * ERROR is left only by the half-open probe (`admitQuery`), so the cooldown and the probe alone decide when the
	 * plane is tried again.
	 */
	enterRefresh(steerReason: string, refreshReason: string): void {
		if (this.state === "ERROR") return;
		this.transition("STEERING", steerReason);
		this.transition("CONTEXT_REFRESH", refreshReason);
	}

	/**
	 * Whether a report may move the machine. An open breaker takes no report but the probe's, and while the half-open
	 * probe is in flight only the probe's own report may: an ingest or search that overlaps it must not reset the
	 * failure count the probe's own failure is judged by. Probe ownership is tracked apart from the displayed state.
	 */
	private reportable(report: RagReport | undefined): boolean {
		if (this.state === "ERROR") return false;
		return !this.probing || report?.probe === true;
	}

	recordSuccess(reason?: string, report?: RagReport): RagStateSnapshot {
		if (!this.reportable(report)) return this.snapshot();
		this.consecutiveSuccesses += 1;
		this.consecutiveFailures = 0;
		if (this.state === "CONTEXT_REFRESH" || this.state === "DEGRADED") {
			return this.transition("IDLE", reason ?? "served");
		}
		return this.snapshot();
	}

	recordFailure(settings: RagMachineSettings, reason: string, report?: RagReport): RagStateSnapshot {
		if (!this.reportable(report)) return this.snapshot();
		this.consecutiveSuccesses = 0;
		this.consecutiveFailures += 1;
		if (this.state === "CONTEXT_REFRESH" || this.state === "STEERING") {
			this.transition("DEGRADED", reason);
		}
		if (this.consecutiveFailures >= settings.breakerThreshold && this.state === "DEGRADED") {
			this.transition("ERROR", `breaker open after ${this.consecutiveFailures} failures: ${reason}`);
		}
		return this.snapshot();
	}

	/** Whether the breaker is open and still cooling: `ERROR`, and `halfOpenMs` has not passed since it tripped. */
	private cooling(halfOpenMs: number): boolean {
		if (this.state !== "ERROR" || this.openedAt === null) return false;
		if (halfOpenMs <= 0) return false;
		return Date.now() - this.openedAt < halfOpenMs;
	}

	/**
	 * Whether a LightRAG query may reach the plane now: the breaker is not cooling and no half-open probe is in
	 * flight. It reserves nothing; `admitQuery` does.
	 */
	probeAllowed(halfOpenMs: number): boolean {
		return !this.probing && !this.cooling(halfOpenMs);
	}

	/**
	 * Admit one LightRAG query. `serve`: the plane may be asked. `probe`: the breaker tripped and has cooled, and this
	 * query is its single half-open probe; the caller must `settleProbe` when its attempt ends, whatever it found.
	 * `refuse`: the breaker is cooling or a probe is in flight, so the plane must not be asked. Only one probe is ever
	 * admitted, so a burst after the cooldown sends one request to a failing plane, not one per query.
	 */
	admitQuery(halfOpenMs: number): "serve" | "probe" | "refuse" {
		if (!this.probeAllowed(halfOpenMs)) return "refuse";
		if (this.state !== "ERROR") return "serve";
		this.probing = true;
		return "probe";
	}

	/** The half-open probe's attempt has ended; the next query is judged on the state the attempt left. */
	settleProbe(): void {
		this.probing = false;
	}
}

/**
 * Where a RAG outcome came from. The half-open probe reports its own attempt with `probe: true`: while the probe is in
 * flight, that report alone settles recovery.
 */
export interface RagReport {
	probe?: boolean;
}

/** Process-wide RAG machine, shared by the MCP tools and the REST routes. */
export const ragMachine = new RagStateMachine();

/** Test seam: reset the process-wide RAG machine and its cached answers, so no test is served another's answer. */
export function resetRagMachine(): void {
	ragMachine.reset();
	ragResultCache.clear();
}

/**
 * The ingest refusals the gate names before any plane is asked: the request or the dataset is wrong, not the plane.
 * They never count toward the RAG breaker, so a run of bad requests cannot take a healthy plane out of service.
 * Every other refusal is a plane error (a listing, upload or parse that failed), and those do count.
 */
const INGEST_GATE_REFUSALS: Record<string, true> = {
	unauthenticated: true,
	"vm-guest": true,
	"no-pages": true,
	"no-source-url": true,
	"outside-roots": true,
	"page-too-large": true,
	"call-too-large": true,
	"secret-findings": true,
	"unknown-dataset": true,
	"version.stale": true,
	"dataset-lock-timeout": true,
	"lightrag-not-configured": true,
	"doc-index-not-configured": true,

};

/** Whether an ingest refusal is a gate refusal. A LightRAG secret finding carries its rule names after a colon. */
export function ingestRefusalIsGate(reason: string): boolean {
	const head = reason.startsWith("secret-findings:") ? "secret-findings" : reason;
	return Object.hasOwn(INGEST_GATE_REFUSALS, head);
}

/**
 * Replay cache for LightRAG query replies. A repeat of the same `idempotency_key`,
 * or of the same derived request key, returns the stored reply without another
 * plane call or transition. Only LightRAG-served answers are kept: a degraded or
 * Hindsight-fallback reply is an outage answer and is never replayed. Every entry
 * expires after `RAG_RESULT_TTL_MS`, so a recovered plane or a fresh ingest shows
 * on the next question rather than after eviction.
 */
const RAG_RESULT_TTL_MS = 5 * 60_000;
const RAG_RESULT_CAP = 200;
const ragResultCache = new Map<string, { result: RagLightragResult; expiresAt: number }>();

/** Deep copy for the replay cache (F-80/F-102): `structuredClone` clones nested values inside `chunks`/`graph`/`state` entries too, so a holder mutating any nested value cannot reach the cached entry (and vice versa at the store boundary). */
function cloneRagResult(result: RagLightragResult): RagLightragResult {
	try {
		return structuredClone(result);
	} catch {
		// F-109: the fallback must still be deep, or nested chunk provenance/graph hints
		// stay shared with the cached entry. Recursively clone plain objects/arrays.
		const seen = new WeakMap<object, unknown>();
		const deep = (value: unknown): unknown => {
			if (value === null || typeof value !== "object") return value;
			const prior = seen.get(value);
			if (prior !== undefined) return prior;
			if (Array.isArray(value)) {
				const copy: unknown[] = [];
				seen.set(value, copy);
				for (const item of value) copy.push(deep(item));
				return copy;
			}
			const proto = Object.getPrototypeOf(value) as object | null;
			if (proto !== Object.prototype && proto !== null) {
				// F-128: never share a non-plain nested value with the cache entry. Clone it
				// individually (Date/Map/class instances structuredClone can handle); if even
				// that throws, deep-copy own properties onto the same prototype.
				try {
					const copy = structuredClone(value);
					seen.set(value, copy);
					return copy;
				} catch {
					const copy: Record<string, unknown> = Object.create(proto) as Record<string, unknown>;
					seen.set(value, copy);
					for (const key of Reflect.ownKeys(value as object)) {
						const desc = Object.getOwnPropertyDescriptor(value, key);
						if (desc && "value" in desc) copy[key as string] = deep(desc.value);
					}
					return copy;
				}
			}
			const copy: Record<string, unknown> = {};
			seen.set(value, copy);
			for (const [key, item] of Object.entries(value as Record<string, unknown>)) copy[key] = deep(item);
			return copy;
		};
		return deep(result) as RagLightragResult;
	}
}

export function getCachedRagResult(key: string): RagLightragResult | undefined {
	const entry = ragResultCache.get(key);
	if (entry === undefined) return undefined;
	if (entry.expiresAt <= Date.now()) {
		ragResultCache.delete(key);
		return undefined;
	}
	// F-51/F-66/F-80: `setCachedRagResult` is the store boundary, so a corrected entry here is only a
	// defensive fix for a holder-mutated entry. Write the correction back (and evict a now-degraded
	// entry) so future cache reads are sound; set/get clone nested chunks/graph/state, so holders
	// cannot mutate the entry through a returned (or stored) reference.
	const corrected = withInferredDegraded(entry.result);
	// F-142: `withInferredDegraded` now always returns a clone, so identity no longer
	// signals a correction — compare the flag itself.
	if (corrected.degraded !== entry.result.degraded) {
		if (corrected.degraded === true || corrected.fallback !== undefined) {
			ragResultCache.delete(key);
			return undefined;
		}
		// F-88: clone at the store boundary — `corrected` shares nested chunks/graph/state with the pre-correction entry.
		entry.result = cloneRagResult(corrected);
	}
	return cloneRagResult(entry.result);
}

export function setCachedRagResult(key: string, result: RagLightragResult): void {
	// Rehydrate/enforce invariants at this store boundary: a contradictory `degraded: false` on a
	// fallback/`none` reply must never enter (or be replayed from) the replay cache healthy. Bare
	// `hindsight` (no fallback marker) DOES imply degraded (F-100: never a configured backend, so
	// `withInferredDegraded` marks it degraded and it is refused/evicted here, not replayed healthy).
	result = withInferredDegraded(result);
	if (result.degraded === true || result.fallback !== undefined) return;
	if (ragResultCache.size >= RAG_RESULT_CAP) {
		const oldest = ragResultCache.keys().next();
		if (!oldest.done) ragResultCache.delete(oldest.value);
	}
	ragResultCache.set(key, { result: cloneRagResult(result), expiresAt: Date.now() + RAG_RESULT_TTL_MS });
}

/**
 * The replay key for one LightRAG query. It is scoped by the caller's surface:
 * the Hindsight fallback answers from that caller's private memories, so another
 * surface replaying the same key or question must not receive them. An explicit
 * `idempotency_key` names the reply; otherwise the key is a SHA-256 of the whole
 * normalized request, so two different requests never share a reply.
 */
export function lightragReplayKey(
	callerSurface: Surface | null,
	request: {
		question: string;
		mode?: string;
		topK?: number;
		entities: readonly string[];
		relations: readonly PlanningGraphRelation[];
	},
	idempotencyKey?: string,
): string {
	const caller = callerSurface ?? "unattributed";
	if (idempotencyKey !== undefined) return `key:${caller}:${idempotencyKey}`;
	const canonical = JSON.stringify([
		request.question,
		request.mode ?? null,
		request.topK ?? null,
		request.entities,
		request.relations.map((relation) => [relation.source, relation.target, relation.kind]),
	]);
	return `request:${caller}:${createHash("sha256").update(canonical).digest("hex")}`;
}

/** The reply body for a LightRAG query: the result with the warning docs_search carries on every reply. */
export function withLightragNotice(result: RagLightragResult): RagLightragResult & { untrusted: string } {
	return {
		...result,
		untrusted: result.fallback === undefined ? UNTRUSTED_DOCS_NOTICE : `${UNTRUSTED_DOCS_NOTICE} Served from Hindsight fallback.`,
	};
}

/**
 * Prompt augmentation for the STEERING state (directory hierarchy default):
 * hint entities ride in the query text, and relations whose endpoints are
 * directory-rooted paths bias retrieval toward the plan's slice. Empty
 * hints mean no bias.
 */
export function augmentRagQuery(
	question: string,
	entities: readonly string[],
	relations: readonly PlanningGraphRelation[],
): string {
	const names = entities.map((entity) => entity.trim()).filter((entity) => entity.length > 0);
	if (names.length === 0) return question;
	const paths = relations
		.map((relation) => relation.source.trim())
		.filter((source) => source.includes("/"))
		.slice(0, 10);
	const bias = paths.length > 0 ? ` (planning paths: ${paths.join(", ")})` : "";
	return `${question}\nRelated entities: ${names.slice(0, 50).join(", ")}${bias}`;
}

/**
 * Graph coverage behind a LightRAG reply: the hint entities named in any
 * chunk, and the hint relations whose endpoints both matched. 0 means none
 * or unknown — never undefined, per `SearchGraphStats`.
 */
export function ragGraphCounts(
	chunks: readonly RagLightragChunk[],
	entities: readonly string[],
	relations: readonly PlanningGraphRelation[],
): SearchGraphStats {
	const haystack = chunks.map((chunk) => `${chunk.title}\n${chunk.content}`.toLowerCase());
	const matched = new Set<string>();
	for (const entity of entities) {
		const name = entity.trim().toLowerCase();
		if (name.length > 0 && haystack.some((chunk) => chunk.includes(name))) matched.add(name);
	}
	const relationsMatched = relations.filter(
		(relation) => matched.has(relation.source.trim().toLowerCase()) && matched.has(relation.target.trim().toLowerCase()),
	).length;
	return { entities: matched.size, relations: relationsMatched };
}

/**
 * Graceful degradation to Hindsight recall (SPE-19384 fallback). Snippets are redacted and capped before reply, like
 * docs_search (D25-04); the plane client applies the same cap. Reads only
 * through `substrate.recallMemories` — no Hindsight module changes — and
 * maps redacted hits onto the LightRAG chunk shape. Every reply it serves is `degraded`, and `reason` names
 * the LightRAG failure it stands in for, as the docs_search fallback does.
 */
export async function hindsightRagFallback(
	substrate: Substrate,
	callerSurface: Surface | null,
	question: string,
	entities: readonly string[],
	relations: readonly PlanningGraphRelation[],
	cause: string,
): Promise<RagLightragResult> {
	let chunks: RagLightragChunk[] = [];
	let reason = cause;
	try {
		const reply = await substrate.recallMemories({ query: question }, callerSurface);
		chunks = reply.results.slice(0, 10).map((hit) => ({
			content: hit.text.slice(0, LIGHTRAG_SNIPPET_CAP),
			title: hit.document_id ?? hit.id,
			sourceUrl: `hindsight:${hit.bank}/${hit.document_id ?? hit.id}`,
			score: hit.score ?? 0,
		}));
		if (chunks.length === 0) reason = `${cause}; ${reply.reason ?? "hindsight empty"}`;
	} catch (fallbackCause) {
		reason = `${cause}; hindsight threw: ${String(fallbackCause instanceof Error ? fallbackCause.message : fallbackCause).slice(0, 200)}`;
	}
	// A Hindsight hit is not a LightRAG success. The breaker counts the plane's own
	// failures, and serving from memory must not reset them: the machine only moves
	// to DEGRADED. An unconfigured plane (CONTEXT_REFRESH) is degraded too.
	const state =
		chunks.length === 0 || ragMachine.snapshot().state === "CONTEXT_REFRESH"
			? ragMachine.transition("DEGRADED", reason)
			: ragMachine.snapshot();
	const result: RagLightragResult = {
		backend: chunks.length === 0 ? "none" : "hindsight",
		chunks,
		graph: ragGraphCounts(chunks, entities, relations),
		state,
		fallback: "hindsight",
		degraded: true as const,
		reason,
	};
	return result;
}

/**
 * Wave B service wiring for the Cognitive Nexus (docs/anda-roadmap.md): the service-path call sites of
 * F2 (recall composition), F3 (formation dual-write) and Feature B (decision ledgering), behind the
 * per-feature modes of `config.ts`.
 *
 * Everything here is an adapter: the feature modules stay pure, this module owns the effects they are
 * fed — the plane client (through a capturing proxy, never a second client), the Greptime evidence
 * tables, the service's source answers — and the mode gates decide how far an answer may travel:
 *
 * - F2: `shadow` composes, scores the F20 parity comparison and records the run; the caller's served
 *   answer is untouched. `enforce` additionally hands the composed nexus/lightrag hits back for the
 *   caller to serve as derived hits.
 * - F13: the composition's nexus leg is probe-gated (reliability.ts `probeFirst` over a wiring-lifetime
 *   probe cache): a definitive probe negative answers the leg with no hits and the full recall fan-out
 *   never runs; a positive or an uncertain probe (port failure, unprobeable topic) always fans out —
 *   the gate may only ever save work, never suppress an answer the nexus might have had. A gated leg
 *   still records `nexus: "used"` in the run: the nexus WAS consulted, through the probe, and its
 *   negative knowledge is part of the composed answer. The gate's counters ride {@link AndaWiringStats}.
 * - F3: formation follows the global mode — accepted, verified writes are mirrored to the nexus
 *   through the library outbox whenever the brain is on at all (shadow included: mirroring is what
 *   shadow means on the write path).
 * - Feature B: each formation the nexus accepts is scored for salience from its observe receipt
 *   (`formed / (formed + 1)`) and decided through `decideAndLedger`. The devnet send is operator-gated
 *   (the first-submit authorisation): with no submitter injected the send leg throws its deferral and
 *   the decision records as the prompt's Ledger-Deferred outcome — memo formed, link row written, no
 *   transaction. In `shadow` the send never runs by definition.
 *
 * Nothing in this module throws into a caller: a nexus, ledger or store failure degrades the feature,
 * never the memory path it rides on.
 */
import { createHash } from "node:crypto";
import { appendFile } from "node:fs/promises";
import type { AndaMode } from "../config.ts";
import type { AndaRecallRunRow, GreptimeClient } from "../greptime.ts";
import { createFormationOutbox, type DrainResult, type EnqueueResult, type FormationEntry, type FormationMemory, type FormationOutbox } from "./formation.ts";
import { decisionEnvelope, type DecisionEnvelope, type DecisionReadBack } from "./decision-events.ts";
import { decideAndLedger, type DecisionOutcome, type DecisionState, type LedgerDeps, type LedgerLink } from "./ledger-decision.ts";
import { spaceForSurface, type NexusPort, type ObserveReceipt, type RecallInput } from "./port.ts";
import { composeRecall, type ComposedRecall, type ComposeRecallInput, type RecallRunRecord, type RecallSourceName, type SourceHit } from "./recall-compose.ts";
import { createProbeCache, probeFirst, scoreParity, type ParityReport, type ProbeCache } from "./reliability.ts";

/** The Greptime surface the wiring persists through (the Wave B evidence tables); null when no ledger is configured. */
export type AndaEvidenceStore = Pick<GreptimeClient, "andaDecisionLink" | "insertAndaDecisionLink" | "insertAndaRecallRun">;

/** What the wiring needs from its host. Every effect is injected; the module itself opens nothing. */
export interface AndaWiringDeps {
	/** The service's one Anda plane client (F1). */
	port: NexusPort;
	/** The global `SUBSTRATE_ANDA` mode: gates formation (F3). */
	globalMode: AndaMode;
	/** Feature A's mode (`SUBSTRATE_ANDA_RECALL`). */
	recallMode: AndaMode;
	/** Feature B's mode (`SUBSTRATE_ANDA_LEDGER`). */
	ledgerMode: AndaMode;
	/** Feature B's salience threshold, 0..1. */
	ledgerThreshold: number;
	/** The devnet RPC URL the decision gate judges first (`config.solana.rpcUrl`); never echoed into an outcome. */
	rpcUrl: string;
	/** The evidence store, or null when the substrate runs without its ledger. */
	store: AndaEvidenceStore | null;
	/**
	 * The real devnet submitter, resolving the transaction signature. Absent until the first-submit
	 * operator gate opens; while absent, above-threshold decisions record as Ledger-Deferred.
	 */
	submitMemo?: (memo: string) => Promise<string>;
	/** An above-threshold decision that did not reach the chain in enforce, for a later send (CF-RECALL-14). */
	onDeferred?: (decision: DeferredDecision) => Promise<void>;
	/** Whether a formation into `space` should be tried now (CF-RECALL-15). */
	formationGate?: (space: string) => Promise<boolean>;
	/**
	 * XFD-69: the devnet read-back and the fabric publish of a threshold-passing decision. Present only when the real submitter is
	 * enforcing and NATS is not off; absent, a decision settles exactly as before and nothing is read back or published.
	 */
	decisionEvents?: { readBack: DecisionReadBack; publish(envelope: DecisionEnvelope): Promise<void> } | undefined;
	/** The clock, ms since the epoch. */
	now?: () => number;
	/** XFD-78: per-plane sync lag (ms) forwarded to every composition; per-hit `lagMs` on a source hit takes precedence per hit over the plane value. A per-call value replaces this whole object (an explicit `{}` disables deps lag for that call; `undefined` falls back); no per-plane merge. */
	planeLagMs?: Partial<Record<RecallSourceName, number>>;
	/** XFD-72: per-plane deadlines (ms) forwarded to every composition when explicitly set; omitted stays unbounded, as before. A per-call value merges per-plane over this object (a named plane overrides, unnamed planes keep the deps value). */
	planeDeadlinesMs?: Partial<Record<RecallSourceName, number>>;
}

export interface DeferredDecision {
	readonly space: string;
	readonly subject: string;
	readonly payload: string;
	readonly salience: number;
	readonly deferredReason: "no-submitter" | "submit-failed" | "outcome-unknown";
}

/** The per-call sources of one composed recall: the service's own answers, adapted. */
export interface AndaSearchSources {
	/** The index entries the caller is already serving, adapted to source hits. */
	indexHits: SourceHit[];
	/** The hindsight recall hits the caller is already serving, adapted to source hits. */
	hindsightHits: SourceHit[];
	/** A live LightRAG query (the one source `memory_search` does not already fetch). */
	lightragSearch(query: string, limit: number): Promise<SourceHit[]>;
}

/** What one shadow/enforce composition produced: the composed answer and its parity row, when scored. */
export interface AndaComposedSearch {
	composed: ComposedRecall;
	parity: ParityReport | null;
}

/** The wiring's operator surface: modes, outbox depth, the last run and the decision tally. Counts only. */
export interface AndaWiringStats {
	globalMode: AndaMode;
	recallMode: AndaMode;
	ledgerMode: AndaMode;
	outboxPending: number;
	outboxDeadLettered: number;
	lastRun: { state: ComposedRecall["state"]; hitCount: number; at: string } | null;
	lastParity: ParityReport | null;
	decisions: Record<DecisionState, number>;
	lastDecision: { state: DecisionState; reason?: string } | null;
	persistFailures: number;
	/** Decision-envelope publish failures, counted separately from ledger/store persist failures. */
	eventPublishFailures: number;
	/** F13 probe-gate tallies: compositions whose nexus leg was probe-checked, and how many the gate closed. */
	probeGate: { checks: number; skips: number };
}

/** The dedup key of one hit's text, the composer's own rule: trimmed, lowercased, whitespace collapsed. */
export function normalizeRecallText(text: string): string {
	return text.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * The Nexus salience of one formed write, from its observe receipt: `formed / (formed + 1)` — a write
 * that only reinforced what the nexus already knew scores 0, a write forming one new concept scores
 * 0.5, and the score rises with diminishing returns per concept. Deterministic in the receipt alone.
 */
export function salienceFromReceipt(receipt: ObserveReceipt): number {
	const formed = Number.isFinite(receipt.formed) && receipt.formed > 0 ? Math.floor(receipt.formed) : 0;
	return formed / (formed + 1);
}

const DECISION_STATES: readonly DecisionState[] = ["below-threshold", "ledgered", "replayed", "ledger-failed", "ledger-unknown", "error"];

/**
 * Durable formation dead-letter sink (v1.15 W2): the formation outbox keeps its dead letters in
 * memory only, so a restart loses them and no warehouse source can read them. Newly dead-lettered
 * entries are appended here as JSONL (one `{id, surface, text, attempts, deadLetteredAt}` object
 * per line) for the Databend sync's `wh_anda_formation` source to read. Path precedent:
 * `SUBSTRATE_LEDGER_DEAD_LETTER_PATH` / `SUBSTRATE_RETAIN_OUTBOX_PATH` in `../config.ts`.
 * NOTE: `SUBSTRATE_ANDA_FORMATION_DEAD_PATH` needs a flag-registry row (orchestrator-owned).
 */
export const ANDA_FORMATION_DEAD_FALLBACK_PATH = "/var/lib/substrate/anda-formation-dead.jsonl";

/** The formation dead-letter sink path: `SUBSTRATE_ANDA_FORMATION_DEAD_PATH` (trimmed) when set, else the StateDirectory fallback. */
export function formationDeadLetterPath(env: Record<string, string | undefined> = process.env): string {
	const path = env.SUBSTRATE_ANDA_FORMATION_DEAD_PATH?.trim();
	return path ? path : ANDA_FORMATION_DEAD_FALLBACK_PATH;
}

/** Formation queue journal fallback (NX-1): every enqueue settlement and drain resolution, one `{id, surface, action, at}` object per line. */
export const ANDA_FORMATION_QUEUE_FALLBACK_PATH = "/var/lib/substrate/anda-formation-queue.jsonl";

/** The formation queue journal path: `SUBSTRATE_ANDA_FORMATION_QUEUE_PATH` (trimmed) when set, else the StateDirectory fallback. */
export function formationQueueJournalPath(env: Record<string, string | undefined> = process.env): string {
	const path = env.SUBSTRATE_ANDA_FORMATION_QUEUE_PATH?.trim();
	return path ? path : ANDA_FORMATION_QUEUE_FALLBACK_PATH;
}


/** Salience journal fallback (NX-2): one `{id, surface, salience, space, at}` object per formed write decided. */
export const ANDA_SALIENCE_FALLBACK_PATH = "/var/lib/substrate/anda-salience.jsonl";

/** The salience journal path: `SUBSTRATE_ANDA_SALIENCE_PATH` (trimmed) when set, else the StateDirectory fallback. */
export function salienceJournalPath(env: Record<string, string | undefined> = process.env): string {
	const path = env.SUBSTRATE_ANDA_SALIENCE_PATH?.trim();
	return path ? path : ANDA_SALIENCE_FALLBACK_PATH;
}

/** Wrap a port so observe receipts and recall hits are captured as they pass; every method delegates. */
function wrapPort(
	port: NexusPort,
	hooks: {
		onObserve?: (idempotencyKey: string, receipt: ObserveReceipt) => void;
		onRecall?: (hits: readonly { concept: string }[]) => void;
		/** F13: consulted before a recall delegates; a false answer settles the leg with no hits. */
		gateRecall?: (input: RecallInput) => Promise<boolean>;
	},
): NexusPort {
	return {
		configured: port.configured,
		health: (timeoutMs) => port.health(timeoutMs),
		executeKip: (space, command, timeoutMs) => port.executeKip(space, command, timeoutMs),
		observe: async (input) => {
			const answer = await port.observe(input);
			if (answer.ok) hooks.onObserve?.(input.idempotencyKey, answer.value);
			return answer;
		},
		recall: async (input) => {
			if (hooks.gateRecall !== undefined && !(await hooks.gateRecall(input))) {
				return { ok: true, value: { hits: [], briefing: null } };
			}
			const answer = await port.recall(input);
			if (answer.ok) hooks.onRecall?.(answer.value.hits);
			return answer;
		},
		revise: (input) => port.revise(input),
		forget: (input) => port.forget(input),
		probe: (space, topic) => port.probe(space, topic),
		attention: (space, limit) => port.attention(space, limit),
		maintain: (space, scope) => port.maintain(space, scope),
		exportDigest: (space) => port.exportDigest(space),
		exactRead: (space, assertionId) => port.exactRead(space, assertionId),
	};
}

export class AndaWiring {
	readonly #deps: AndaWiringDeps;
	readonly #now: () => number;
	readonly #outbox: FormationOutbox = createFormationOutbox();
	readonly #receipts = new Map<string, ObserveReceipt>();
	#lastRun: AndaWiringStats["lastRun"] = null;
	#lastParity: ParityReport | null = null;
	readonly #decisions: Record<DecisionState, number> = { "below-threshold": 0, ledgered: 0, replayed: 0, "ledger-failed": 0, "ledger-unknown": 0, error: 0 };
	#lastDecision: AndaWiringStats["lastDecision"] = null;
	#persistFailures = 0;
	#eventPublishFailures = 0;
	readonly #probeCache: ProbeCache;
	#probeGateChecks = 0;
	#probeGateSkips = 0;

	constructor(deps: AndaWiringDeps) {
		this.#deps = deps;
		this.#now = deps.now ?? (() => Date.now());
		this.#probeCache = createProbeCache({ now: this.#now });
	}

	/** Whether recall composition runs at all (shadow or enforce). */
	get recallActive(): boolean {
		return this.#deps.recallMode !== "off";
	}

	/** Whether composed hits may be served (enforce only; shadow records and discards). */
	get recallServes(): boolean {
		return this.#deps.recallMode === "enforce";
	}

	/** Whether accepted writes mirror to the nexus (the global mode is not off). */
	get formationActive(): boolean {
		return this.#deps.globalMode !== "off";
	}

	/** Whether formation receipts are decided into the ledger at all. */
	get ledgerActive(): boolean {
		return this.#deps.ledgerMode !== "off";
	}

	/**
	 * Compose one recall for a `memory_search` the service is already answering. The index and hindsight
	 * legs are the caller's own fetched answers (no second fan-out); the nexus and LightRAG legs are
	 * fetched by the composition. The run record and the F20 parity row (expected concepts = the served
	 * index entries' subjects) persist to the evidence store when one is configured. Never rejects; a
	 * surface with no nexus space, or the feature off, answers null and the caller serves its own answer.
	 */
	async composeForSearch(input: {
		query: string;
		surface: string;
		limit?: number;
		servedConcepts: readonly string[];
		sources: AndaSearchSources;
		/** Whether the composed run's row is written to `anda_recall_runs`. Absent or true: written (memory_search). False: a read only (the brief). */
		persist?: boolean;
		/** XFD-65: stores the recall router skipped, passed through to the composition. */
		skipped?: ComposeRecallInput["skipped"];
		/** XFD-78: per-plane sync lag for this composition, merged per-plane over the wiring deps' value (a named plane overrides, unnamed planes keep the deps value). */
		planeLagMs?: Partial<Record<RecallSourceName, number>>;
		/** XFD-72: per-plane deadlines for this composition, merged per-plane over the wiring deps' value (absent everywhere is unbounded). */
		planeDeadlinesMs?: Partial<Record<RecallSourceName, number>>;
	}): Promise<AndaComposedSearch | null> {
		if (!this.recallActive) return null;
		const space = spaceForSurface(input.surface);
		if (space === null) return null;
		const andaConcepts: string[] = [];
		const lightragConcepts: string[] = [];
		let capturedRun: RecallRunRecord | null = null;
		const port = wrapPort(this.#deps.port, {
			onRecall: (hits) => {
				andaConcepts.push(...hits.map((hit) => hit.concept));
			},
			gateRecall: async (recallInput) => {
				this.#probeGateChecks += 1;
				const verdict = await probeFirst(this.#deps.port, this.#probeCache, recallInput.space, recallInput.query);
				if (verdict.known === false) {
					this.#probeGateSkips += 1;
					return false;
				}
				return true;
			},
		});
		const composeStartedAtMs = performance.now();
		let composed: ComposedRecall;
		try {
			composed = await composeRecall(
				{
					query: input.query,
					space,
					surface: input.surface,
					...(input.limit !== undefined ? { limit: input.limit } : {}),
					...(input.skipped !== undefined ? { skipped: input.skipped } : {}),
					...((input.planeDeadlinesMs !== undefined || this.#deps.planeDeadlinesMs !== undefined) ? { planeDeadlinesMs: { ...this.#deps.planeDeadlinesMs, ...input.planeDeadlinesMs } } : {}),
					...((input.planeLagMs !== undefined || this.#deps.planeLagMs !== undefined) ? { planeLagMs: { ...this.#deps.planeLagMs, ...input.planeLagMs } } : {}),
				},
				{
					nexus: port,
					indexSearch: async () => input.sources.indexHits,
					hindsightRecall: async () => input.sources.hindsightHits,
					lightragSearch: async (query, limit) => {
						const hits = await input.sources.lightragSearch(query, limit);
						lightragConcepts.push(...hits.map((hit) => hit.concept));
						return hits;
					},
					// The service's own read-through cache already governs this path with generation-correct
					// invalidation; a second, generation-blind cache here would serve pre-write compositions
					// after a write. The composer's cache dep belongs to standalone consumers.
					cache: null,
					persistRun: async (run) => {
						capturedRun = run;
					},
					now: this.#now,
				},
			);
		} catch {
			this.#persistFailures += 1;
			return null;
		}
		const expected = input.servedConcepts.filter((concept) => typeof concept === "string" && concept.trim() !== "");
		const parity: ParityReport | null =
			expected.length === 0
				? null
				: scoreParity([{ query: input.query, expectedConcepts: [...expected] }], {
						anda: [{ query: input.query, concepts: andaConcepts }],
						hindsight: [{ query: input.query, concepts: input.sources.hindsightHits.map((hit) => hit.concept) }],
						lightrag: [{ query: input.query, concepts: lightragConcepts }],
					});
		this.#lastParity = parity;
		if (capturedRun !== null) {
			const run: RecallRunRecord = capturedRun;
			this.#lastRun = { state: run.state, hitCount: run.hitCount, at: run.at };
			if (this.#deps.store !== null && input.persist !== false) {
				const row: AndaRecallRunRow = {
					run_id: run.runId,
					at: run.at,
					query_hash: run.queryHash,
					space: run.space,
					state: run.state,
					hit_count: run.hitCount,
					sources_used: run.sourcesUsed.join(","),
					cache: composed.cache,
					nexus: composed.nexus,
					parity: parity === null ? null : JSON.stringify(parity),
					latencyMs: Math.max(0, Math.round(performance.now() - composeStartedAtMs)),
				};
				try {
					await this.#deps.store.insertAndaRecallRun(row);
				} catch {
					this.#persistFailures += 1;
				}
			}
		}
		return { composed, parity };
	}

	/**
	 * Offer one accepted, verified write to the formation outbox. The governance verdict is the caller's
	 * (an accepted write is `accepted: true` by construction of the call site); refusals, oversize texts
	 * and unnameable surfaces settle as the outbox's own result and are the caller's to ignore. Null when
	 * formation is off — the write path then does nothing at all.
	 */
	noteWrite(memory: FormationMemory): EnqueueResult | null {
		if (!this.formationActive) return null;
		const result = this.#outbox.enqueue(memory);
		// NX-1: journal the settled actions (queued/replayed/full) per entry; fire-and-forget, never breaks the write path.
		const at = new Date(this.#now()).toISOString();
		if (result.status === "queued" || result.status === "replayed") {
			void this.#appendJournalLine(formationQueueJournalPath(), {
				id: result.entry.id,
				surface: result.entry.surface,
				action: result.status === "queued" ? "enqueued" : "replayed",
				at,
			});
		} else if (result.status === "full") {
			void this.#appendJournalLine(formationQueueJournalPath(), { id: memory.id, surface: memory.surface, action: "full", at });
		}
		return result;
	}

	/**
	 * One drain pass: send the queued formations to the nexus, then decide each newly formed write into
	 * the ledger (Feature B) from its captured observe receipt. Never rejects; a drain with the feature
	 * off, or an empty outbox, is a zero pass.
	 */
	async drainFormation(max = 32): Promise<{ drain: DrainResult; decisions: DecisionOutcome[] }> {
		const zero: DrainResult = { sent: 0, failed: 0, deadLettered: 0, remaining: this.#outbox.size() };
		if (!this.formationActive || this.#outbox.size() === 0) return { drain: zero, decisions: [] };
		const queuedBefore = this.#outbox.pending();
		const deadBefore = new Set(this.#outbox.deadLetters().map((entry) => entry.id));
		const port = wrapPort(this.#deps.port, {
			onObserve: (idempotencyKey, receipt) => {
				if (idempotencyKey.startsWith("formation:")) this.#receipts.set(idempotencyKey.slice("formation:".length), receipt);
			},
		});
		let drain: DrainResult;
		try {
			drain = await this.#outbox.drain(port, { max, ...(this.#deps.formationGate === undefined ? {} : { gate: this.#deps.formationGate }) });
		} catch {
			this.#persistFailures += 1;
			for (const entry of queuedBefore) this.#receipts.delete(entry.id);
			return { drain: { sent: 0, failed: queuedBefore.length, deadLettered: 0, remaining: this.#outbox.size() }, decisions: [] };
		}
		const newDead = this.#outbox.deadLetters().filter((entry) => !deadBefore.has(entry.id));
		if (newDead.length > 0) await this.#appendDeadLetters(newDead);
		// NX-1: journal drain outcomes per entry — `dead` for newly dead-lettered, `resolved` for entries the nexus formed.
		{
			const at = new Date(this.#now()).toISOString();
			const journalPath = formationQueueJournalPath();
			const stillQueuedNow = new Set(this.#outbox.pending().map((entry) => entry.id));
			const deadNow = new Set(this.#outbox.deadLetters().map((entry) => entry.id));
			const journalLines = [];
			for (const entry of newDead) journalLines.push(this.#appendJournalLine(journalPath, { id: entry.id, surface: entry.surface, action: "dead", at }));
			for (const entry of queuedBefore) {
				if (!stillQueuedNow.has(entry.id) && !deadNow.has(entry.id)) journalLines.push(this.#appendJournalLine(journalPath, { id: entry.id, surface: entry.surface, action: "resolved", at }));
			}
			await Promise.all(journalLines);
		}
		const decisions: DecisionOutcome[] = [];
		if (this.ledgerActive && drain.sent > 0) {
			const stillQueued = new Set(this.#outbox.pending().map((entry) => entry.id));
			const dead = new Set(this.#outbox.deadLetters().map((entry) => entry.id));
			for (const entry of queuedBefore) {
				if (stillQueued.has(entry.id) || dead.has(entry.id)) continue;
				const receipt = this.#receipts.get(entry.id);
				this.#receipts.delete(entry.id);
				if (receipt === undefined) {
					this.#decisions.error += 1;
					this.#persistFailures += 1;
					const outcome: DecisionOutcome = {
						state: "error",
						idempotencyKey: entry.id,
						payloadDigest: "",
						txRef: null,
						memo: null,
						statePath: ["idle", "loading", "error"],
						reason: "missing-observe-receipt",
					};
					this.#lastDecision = { state: outcome.state, ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}) };
					decisions.push(outcome);
					continue;
				}
				try {
					const outcome = await this.#decide(entry, receipt);
					decisions.push(outcome);
				} catch {
					this.#decisions.error += 1;
					this.#persistFailures += 1;
					const outcome: DecisionOutcome = {
						state: "error",
						idempotencyKey: entry.id,
						payloadDigest: "",
						txRef: null,
						memo: null,
						statePath: ["idle", "loading", "error"],
						reason: "decision-failed",
					};
					this.#lastDecision = { state: outcome.state, ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}) };
					decisions.push(outcome);
				}
			}
		} else {
			for (const entry of queuedBefore) this.#receipts.delete(entry.id);
		}
		return { drain, decisions };
	}
	/** Append one JSONL journal line (NX-1/NX-2), fail-soft: a failure counts as a persist failure and never breaks the caller. */
	async #appendJournalLine(path: string, line: object) {
		try {
			await appendFile(path, `${JSON.stringify(line)}\n`, "utf8");
		} catch {
			this.#persistFailures += 1;
		}
	}


	/**
	 * Append newly dead-lettered formations to the durable JSONL sink (see {@link formationDeadLetterPath}):
	 * one `{id, surface, text, attempts, deadLetteredAt}` object per line, for the warehouse sync's
	 * formation source to read. An entry dead-letters once per outbox lifetime, so each line is written
	 * once here; a restart re-queues nothing, so the sink holds at most one line per entry id per process.
	 * Fail-soft like every effect in this module: a sink failure counts as a persist failure (visible in
	 * `stats()`) and never breaks the drain or the write path it rides on.
	 */
	async #appendDeadLetters(entries: readonly FormationEntry[]): Promise<void> {
		const at = new Date(this.#now()).toISOString();
		const lines = entries.map((entry) => JSON.stringify({ id: entry.id, surface: entry.surface, text: entry.text, attempts: entry.attempts, deadLetteredAt: at }));
		try {
			await appendFile(formationDeadLetterPath(), `${lines.join("\n")}\n`, "utf8");
		} catch {
			this.#persistFailures += 1;
		}
	}

	/** Decide one formed write into the ledger. The deps are the wiring's; the module's gates rule. */
	async #decide(entry: FormationEntry, receipt: ObserveReceipt): Promise<DecisionOutcome> {
		const space = spaceForSurface(entry.surface) ?? "sub-unattributed";
		const payload = JSON.stringify({
			id: entry.id,
			surface: entry.surface,
			text_sha256: createHash("sha256").update(entry.text).digest("hex"),
		});
		const store = this.#deps.store;
		const deps: LedgerDeps = {
			rpcUrl: this.#deps.rpcUrl,
			now: this.#now,
			seen: async (key) => {
				if (store === null) return null;
				const row = await store.andaDecisionLink(key);
				return row === null
					? null
					: { idempotencyKey: row.idempotency_key, payloadDigest: row.payload_digest, memo: row.memo, txRef: row.tx_ref, at: row.at };
			},
			record: async (link: LedgerLink) => {
				if (store === null) return;
				await store.insertAndaDecisionLink({
					idempotency_key: link.idempotencyKey,
					payload_digest: link.payloadDigest,
					memo: link.memo,
					tx_ref: link.txRef,
					at: link.at,
				});
			},
			submit:
				this.#deps.submitMemo !== undefined && this.#deps.ledgerMode === "enforce"
					? this.#deps.submitMemo
					: async () => {
							throw new Error(
								this.#deps.ledgerMode === "shadow"
									? "anda ledger shadow: the decision records; the devnet send does not run in shadow"
									: "anda ledger send deferred: no devnet submitter is wired (the first-submit operator gate is closed)",
							);
						},
		};
		const salience = salienceFromReceipt(receipt);
		await this.#appendJournalLine(salienceJournalPath(), { id: entry.id, surface: entry.surface, salience, space, at: new Date(this.#now()).toISOString() });
		const outcome = await decideAndLedger(
			{ space, subject: entry.id, score: salience, threshold: this.#deps.ledgerThreshold, payload },
			deps,
		);
		if ((DECISION_STATES as readonly string[]).includes(outcome.state)) this.#decisions[outcome.state] += 1;
		this.#lastDecision = { state: outcome.state, ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}) };
		if (this.#deps.ledgerMode === "enforce" && (outcome.state === "ledger-failed" || outcome.state === "ledger-unknown")) {
			const deferredReason = outcome.state === "ledger-unknown" ? "outcome-unknown" : this.#deps.submitMemo === undefined ? "no-submitter" : "submit-failed";
			await this.#deps.onDeferred?.({ space, subject: entry.id, payload, salience, deferredReason }).catch(() => { this.#persistFailures += 1; });
		}
		const events = this.#deps.decisionEvents;
		if (events !== undefined && this.#deps.ledgerMode === "enforce") {
			const envelope = await decisionEnvelope(outcome, events.readBack);
			// The decision stands whatever the bus does: a lost envelope is counted, never retried into a second send.
			if (envelope !== null) await events.publish(envelope).catch(() => { this.#eventPublishFailures += 1; });
		}
		return outcome;
	}

	/** The operator surface: modes, outbox depth, the last run and parity row, the decision tally. */
	stats(): AndaWiringStats {
		return {
			globalMode: this.#deps.globalMode,
			recallMode: this.#deps.recallMode,
			ledgerMode: this.#deps.ledgerMode,
			outboxPending: this.#outbox.size(),
			outboxDeadLettered: this.#outbox.deadLetters().length,
			lastRun: this.#lastRun,
			lastParity: this.#lastParity,
			decisions: { ...this.#decisions },
			lastDecision: this.#lastDecision,
			persistFailures: this.#persistFailures,
			eventPublishFailures: this.#eventPublishFailures,
			probeGate: { checks: this.#probeGateChecks, skips: this.#probeGateSkips },
		};
	}
}

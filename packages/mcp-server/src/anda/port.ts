/**
 * The Cognitive Nexus (Anda Brain) domain port (SPE-45773).
 *
 * This is the contract features consume; the plane client implements it over the KIP wire (Cognitive Nexus
 * JSON-RPC `POST /kip`, method `execute_kip`) and the Brain memory interface (observe / recall / revise /
 * feedback / forget, with idempotent receipts). Nothing here imports a plane: the vocabulary is the domain's —
 * spaces, concepts, assertions, attention and settlement — never the transport's.
 *
 * Every method settles to a {@link NexusResult} and never rejects: `{ ok: true, value }` or
 * `{ ok: false, reason }` with a closed reason. With no configuration every call answers `not-configured` and
 * sends nothing.
 *
 * A space is one memory namespace on the nexus. Each substrate surface gets its own space, `sub-<surface>`, via
 * {@link spaceForSurface}; {@link SHARED_SPACE} is the one space every surface may read and write.
 */

/** Why a call returned no value. Closed: the fabric and the callers switch on it. */
export const NEXUS_REASONS = [
	"not-configured",
	"breaker-open",
	"timeout",
	"unavailable",
	"bad-response",
	"input-refused",
	"space-refused",
] as const;
export type NexusReason = (typeof NEXUS_REASONS)[number];

/** An answer from the nexus: the value, or the closed reason there is none. */
export type NexusResult<T> = { ok: true; value: T } | { ok: false; reason: NexusReason };

/** The facts of a health read. A fact the nexus did not report is null, never a guess. */
export interface NexusHealth {
	/** The nexus version it named; null when it named none. */
	version: string | null;
	/** How many spaces it holds; null when it did not say. */
	spaces: number | null;
	/** The round trip of the health read itself, ms. */
	latencyMs: number;
}

/** One observation to form into memory. */
export interface ObserveInput {
	/** The space the observation lands in. */
	space: string;
	/** What was observed, in the observer's words. */
	text: string;
	/** Who observed it; carried as provenance on what is formed. */
	actor: string;
	/** Replaying the same key in the same space returns the original receipt instead of forming twice. */
	idempotencyKey: string;
}

/** The receipt an observe settles to. */
export interface ObserveReceipt {
	/** The nexus's id for this observation; stable across idempotent replays. */
	receiptId: string;
	/** How many concepts the observation formed (0 when it only reinforced what was known). */
	formed: number;
}

/** One recall question. */
export interface RecallInput {
	space: string;
	query: string;
	/** Most hits to return; the nexus default when unset. */
	limit?: number;
	/** Most tokens of briefing and hit text to spend; the nexus default when unset. */
	tokenBudget?: number;
}

/** One thing recall found. */
export interface RecallHit {
	/** The concept the hit is about. */
	concept: string;
	text: string;
	/** The nexus's relevance score for this hit; comparable only within one recall. */
	score: number;
	/** Who asserted it; null when the nexus did not say. */
	actor: string | null;
	/** Where it came from (a receipt id, a source name); null when the nexus did not say. */
	provenance: string | null;
}

/** What recall returns: the hits, and the briefing the nexus composed from them when it composed one. */
export interface RecallOutput {
	hits: RecallHit[];
	briefing: string | null;
}

/** One correction to an assertion already in memory. */
export interface ReviseInput {
	space: string;
	assertionId: string;
	/** The corrected text, replacing the assertion's. */
	text: string;
	/** Replaying the same key in the same space revises once. */
	idempotencyKey: string;
}

/** One request to forget an assertion. */
export interface ForgetInput {
	space: string;
	assertionId: string;
	/** When true, report whether the assertion would be forgotten without forgetting it. */
	dryRun: boolean;
}

/** What forget did, or — on a dry run — what it would do. */
export interface ForgetOutput {
	forgotten: boolean;
	dryRun: boolean;
}

/** One assertion as the nexus holds it now: its current words, verbatim, and the concept they belong to. */
export interface ExactAssertion {
	assertionId: string;
	text: string;
	/** The element's name when it has one, else its id (the {@link RecallHit.concept} rule). */
	concept: string;
}

/** The kinds of thing the nexus asks a surface to attend to. Closed. */
export const ATTENTION_KINDS = ["commitment", "watch"] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

/** One commitment or watch the nexus surfaces for attention. */
export interface AttentionItem {
	kind: AttentionKind;
	id: string;
	text: string;
	/** When it falls due, as the nexus named it (ISO 8601); null when it has no due time. */
	dueAt: string | null;
}

/**
 * The maintenance (sleep) scopes, narrowest first. Closed. `daydream` settles the most recent stretch of formed
 * memory, `quick` a larger one, `full` everything formed in the window the nexus keeps hot.
 */
export const SETTLEMENT_SCOPES = ["daydream", "quick", "full"] as const;
export type SettlementScope = (typeof SETTLEMENT_SCOPES)[number];

/** What one maintenance run settled. Counts only; no memory text rides along. */
export interface SettlementReport {
	scope: SettlementScope;
	/** Concepts formed since the previous run of any scope. */
	formedSinceLast: number;
	/** Assertions this run corrected or merged away. */
	corrections: number;
	/** Commitments now due. */
	commitmentsDue: number;
	/** Assertions this run archived out of the hot graph. */
	archived: number;
}

/**
 * The nexus as features see it. Every method never rejects; a refusal, a timeout or an absent configuration is a
 * `{ ok: false, reason }` answer, and nothing here ever carries a secret.
 */
export interface NexusPort {
	/** Whether a nexus endpoint is configured. When false every call answers `not-configured` and sends nothing. */
	readonly configured: boolean;
	/** Whether the nexus answers, and the facts it reports about itself. Never rejects. */
	health(timeoutMs?: number): Promise<NexusResult<NexusHealth>>;
	/**
	 * One raw KIP command (`DESCRIBE`, `FIND`, `UPSERT`, `SEARCH`, ...) against `space`, answering the nexus's
	 * response text verbatim. The escape hatch under the typed methods; prefer them. Never rejects.
	 */
	executeKip(space: string, command: string, timeoutMs?: number): Promise<NexusResult<string>>;
	/** Form one observation into memory. Idempotent per `input.idempotencyKey`. Never rejects. */
	observe(input: ObserveInput): Promise<NexusResult<ObserveReceipt>>;
	/**
	 * Erase the copy of one observation held by a second backend (the Anda Brain); absent when there is none.
	 * `input` must be what was observed, byte for byte. Never rejects.
	 */
	forgetObservation?(input: ObserveInput): Promise<NexusResult<{ state: "erased" | "unverified" | "excluded" | "busy" }>>;
	/** Recall what the space knows about `input.query`. Never rejects. */
	recall(input: RecallInput): Promise<NexusResult<RecallOutput>>;
	/** Correct one assertion's text. Idempotent per `input.idempotencyKey`. Never rejects. */
	revise(input: ReviseInput): Promise<NexusResult<{ revised: boolean }>>;
	/** Forget one assertion, or — with `input.dryRun` — only report whether it would be forgotten. Never rejects. */
	forget(input: ForgetInput): Promise<NexusResult<ForgetOutput>>;
	/** Whether the space knows anything about `topic`, without spending a recall. Never rejects. */
	probe(space: string, topic: string): Promise<NexusResult<{ known: boolean }>>;
	/** The commitments and watches the space wants attended to, most urgent first. Never rejects. */
	attention(space: string, limit?: number): Promise<NexusResult<AttentionItem[]>>;
	/** Run one maintenance (sleep) settlement at `scope`. Never rejects. */
	maintain(space: string, scope: SettlementScope): Promise<NexusResult<SettlementReport>>;
	/** Export the space's digest: the digest text and its length in bytes. Never rejects. */
	exportDigest(space: string): Promise<NexusResult<{ digest: string; bytes: number }>>;
	/**
	 * Fetch one assertion by its stable id, verbatim: a verification read (MF16), not a recall leg. Off
	 * (`SUBSTRATE_ANDA_EXACT_READ`) answers `not-configured`; a blank or unreadable id, or a space the
	 * caller may not name, `input-refused`; an element the space does not hold, `unavailable`. Never rejects.
	 */
	exactRead(space: string, assertionId: string): Promise<NexusResult<ExactAssertion>>;
}

/** The one space every surface may read and write. */
export const SHARED_SPACE = "sub-shared";

/** What a surface name may look like before it may name a space: lowercase slug, 1–64 chars, no leading dash. */
const SURFACE_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * The space for one substrate surface, `sub-<surface>`; null when `surface` is not a name a space may carry.
 * Callers treat null as "no space" and skip the nexus, never as a space to fall back to.
 */
export function spaceForSurface(surface: string): string | null {
	return typeof surface === "string" && SURFACE_PATTERN.test(surface) ? `sub-${surface}` : null;
}

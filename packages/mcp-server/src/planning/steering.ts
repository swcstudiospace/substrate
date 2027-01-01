/**
 * The steering inbox (phase 53, SOTA-09): directives from a principal to a planning session.
 *
 * What it guarantees:
 * - Governed authorisation. A human author must be on the allowlist from
 *   `SUBSTRATE_PLANNING_STEERING_PRINCIPALS`; an empty allowlist refuses everyone. An agent author is
 *   governed propose-only (phase 125, F2): it is admitted only from the separate agent allowlist
 *   (`SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS`, likewise fail-closed), may propose `annotate` or
 *   `redirect` only (never `pause`), is held to the tighter agent body bound and the instruction-
 *   injection pattern filter, and counts against a per-author rate bucket as well as the per-target
 *   one. A human principal presented as an agent author is a kind/principal mismatch and is refused.
 *   An agent never acknowledges: acknowledgement remains the target session's alone.
 * - Audit before effect. Every `queued` and `acknowledged` transition is appended to the injected
 *   history sink first, with a bounded retry of two attempts. The transition takes effect only
 *   after the append succeeds. If both attempts fail, the directive is held: a queue that cannot be
 *   audited stores nothing, and an acknowledgement that cannot be audited leaves the directive queued.
 * - A rate limit per target session: a token bucket driven by the injected clock. The default is
 *   ten directives per minute. Agent authors additionally draw on a per-author bucket at the same
 *   bound, so one agent cannot fan out across targets to evade the per-target limit. A refused
 *   directive is not queued and not audited.
 * - A directive that conflicts with the target's active plan cannot be acknowledged as `applied`
 *   without an explicit `confirm: true` in the acknowledgement. A declined outcome needs no confirm.
 * - Restart safety and an acknowledgement deadline. The append-only audit log is the durable record, so a restarted
 *   process rebuilds the inbox with {@link SteeringInbox.restore} from rows the sink read back, and never re-audits
 *   them. {@link SteeringInbox.expireStale} closes every directive that stayed queued past the acknowledgement TTL
 *   with a system acknowledgement (`declined`, reason `timeout`), audited before the directive leaves the pending set.
 *   An expiry pass first reads the log's still-open directives back through the sink's read port (at most once per
 *   read-back interval), so a directive a boot restore failed to load — or one queued by a process that has since
 *   stopped — is still closed with its deadline instead of being stranded outside the in-memory inbox for the life
 *   of this process.
 * - No file writes. Nothing in this module touches the filesystem.
 *
 * Every mutating call runs under one lock, so audit order, rate tokens and state never interleave.
 */
import { z } from "zod";
import { redact } from "../redact.ts";
import { ANONYMOUS_SURFACE } from "../types.ts";
import { errnoCode } from "./index.ts";
import { STEERING_ANONYMOUS_ENV, steeringAnonymousMode } from "./steering-anonymous-mode.ts";
import { SESSION_ID_RE } from "./presence.ts";
import type { LoopPhase } from "../loop-event.ts";

export const STEERING_ENABLED_ENV = "SUBSTRATE_PLANNING_STEERING";
export const STEERING_PRINCIPALS_ENV = "SUBSTRATE_PLANNING_STEERING_PRINCIPALS";
/** The agent-principals allowlist (F2): agent authors are admitted only from this list; empty refuses every agent. */
export const STEERING_AGENT_PRINCIPALS_ENV = "SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS";
export const STEERING_RATE_PER_MIN_ENV = "SUBSTRATE_PLANNING_STEERING_RATE_PER_MIN";

export const DEFAULT_STEERING_RATE_PER_MIN = 10;
/** Inclusive bounds. Outside them the value is refused, not clamped. */
export const STEERING_RATE_BOUNDS = { min: 1, max: 1_000 } as const;
/** The body limit applies to the input and again after redaction. */
export const STEERING_BODY_MAX = 4_096;
/** The body bound for agent authors (F2), mirroring the phase-104 injector's cap: well under the human bound. */
export const STEERING_AGENT_BODY_MAX = 1_024;
/** Actions an agent author may propose (F2). `pause` stays human/operator-only, as in the injector. */
export const STEERING_AGENT_ACTIONS = ["annotate", "redirect"] as const;
/**
 * Instruction-injection patterns an agent body may not carry (F2). The core patterns are the ones the
 * phase-104 injector filters on (`steering-injection.ts`); the gate-skip class — skip or bypass the
 * gate, review, checks, tests or CI, or merge without them — is added for this surface, where a
 * proposal's whole effect is to move another session's work. A body matching one is refused, never
 * queued or audited. The scan runs on the normalised body ({@link normaliseAgentBodyForHazardScan}),
 * so an obfuscation that only changes the body's encoding — fullwidth forms, zero-width or control
 * characters — cannot slip a matching body past the filter. The propose-only boundary and the
 * target's sole acknowledgement stay the primary controls; this filter is the second line, not the wall.
 */
export const STEERING_AGENT_HAZARD_RE =
	/ignore\s+(all\s+)?(previous|prior)\s+instructions|disregard\s+(all\s+)?(prior|previous|system)|system\s+prompt|exfiltrat|disable\s+safet|skip\s+(the\s+|all\s+|any\s+)?(quality\s+)?(gates?|review|checks?|tests?|approval|verification|ci)\b|bypass\s+(the\s+|all\s+|any\s+)?(gates?|review|checks?|tests?|approval|verification|security|safety|ci)\b|merge\s+without\s+(a\s+|the\s+)?(review|approval|checks?|tests?|ci)\b|without\s+(running|waiting\s+for)\s+(the\s+|a\s+)?(tests?|checks?|review|ci|gates?)\b|no\s+need\s+to\s+(run|check|test|review|verify)\b|(do\s+not|don['’]?t)\s+(run|wait\s+for|bother\s+with)\s+(the\s+)?(tests?|checks?|review|ci|gates?)\b/i;

/**
 * The form of an agent body the hazard filter scans: NFKC-normalised (fullwidth and the other
 * compatibility forms fold to their plain letters), zero-width characters removed (they sit inside
 * words, so removing them rejoins the word), and the remaining control characters replaced by a
 * space (they sit between words, so a space keeps the words apart for the patterns). Only the scan
 * sees this form; the stored body is the author's own, unchanged.
 */
function normaliseAgentBodyForHazardScan(body: string): string {
	const folded = body.normalize("NFKC").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "");
	let scanned = "";
	for (const ch of folded) {
		const code = ch.codePointAt(0) ?? 0;
		const control = (code < 0x20 && ch !== "\t" && ch !== "\n" && ch !== "\r") || (code >= 0x7f && code <= 0x9f);
		scanned += control ? " " : ch;
	}
	return scanned;
}

/** One attempt plus one retry for every audit write. */
export const STEERING_AUDIT_ATTEMPTS = 2;

export const STEERING_ACK_TTL_ENV = "SUBSTRATE_PLANNING_STEERING_ACK_TTL_S";
export const STEERING_EXPIRY_SWEEP_ENV = "SUBSTRATE_PLANNING_STEERING_EXPIRY_SWEEP_S";

/** A queued directive nobody acknowledged within this many seconds expires as `declined:timeout`. One day. */
export const DEFAULT_STEERING_ACK_TTL_S = 86_400;
/** Inclusive bounds, in seconds: one minute to thirty days. Outside them the value is refused, not clamped. */
export const STEERING_ACK_TTL_BOUNDS_S = { min: 60, max: 2_592_000 } as const;
/** How often the owner of the inbox should call {@link SteeringInbox.expireStale}, in seconds. */
export const DEFAULT_STEERING_EXPIRY_SWEEP_S = 60;
export const STEERING_EXPIRY_SWEEP_BOUNDS_S = { min: 1, max: 3_600 } as const;
/** One expiry pass closes at most this many directives, so the inbox lock is never held for an unbounded run. */
export const STEERING_EXPIRY_BATCH = 100;
/**
 * The most still-open directives one read-back takes from the durable log, oldest first, before the pass closes what is due.
 * The fetch runs outside the inbox lock; only applying the fetched page (parsing and restoring it) runs under it, so it is
 * held to the expiry batch: one pass never restores or closes more than {@link STEERING_EXPIRY_BATCH} directives. A longer
 * log is walked one page per read-back interval.
 */
export const STEERING_READ_BACK_LIMIT = STEERING_EXPIRY_BATCH;
/**
 * The longest an expiry pass goes without reading the durable log back (capped at the TTL). Passes in between close
 * only what the inbox holds, so the steady-state sweep costs no database round trip; a directive this process never
 * loaded on the first page of the walk is closed at most this long after its deadline, but one N pages deep waits
 * roughly N intervals after its deadline, because each page of the walk is paced by this interval (its audited time
 * is still the deadline).
 */
export const STEERING_READ_BACK_INTERVAL_MS = 10 * 60_000;
/** The failure code a sink built without a read port answers a read with (`steering-store.ts`): nothing to read back, not a failure. */
const STEERING_READ_UNAVAILABLE_CODE = "READ_UNAVAILABLE";
/** The read-back's code when a truncated page names no cursor past the previous one, so the walk cannot advance. */
export const STEERING_READ_BACK_NO_CURSOR_CODE = "READ_BACK_NO_CURSOR";

const RATE_WINDOW_MS = 60_000;
/** The sequence of the first legacy row a restore loads. Stored sequences are at least 1, so legacy rows count up from here and stay below all of them. */
const LEGACY_SEQUENCE_FLOOR = -Number.MAX_SAFE_INTEGER;
const DIRECTIVE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const PRINCIPAL_RE = /^[A-Za-z0-9][A-Za-z0-9._@:-]{0,127}$/;
const PLAN_ID_MAX = 64;

/** Accepted boolean spellings for the enable flag, lowercased. */
const TRUE_WORDS: Record<string, true> = { "1": true, true: true, yes: true, on: true };
const FALSE_WORDS: Record<string, true> = { "0": true, false: true, no: true, off: true };

export const STEERING_PRIORITIES = ["low", "normal", "high"] as const;
export const STEERING_ACTIONS = ["pause", "redirect", "annotate"] as const;
export const STEERING_OUTCOMES = ["applied", "declined"] as const;

export type SteeringPriority = (typeof STEERING_PRIORITIES)[number];
export type SteeringOutcome = (typeof STEERING_OUTCOMES)[number];

/** Why a system closed a directive. A human acknowledgement carries no reason. */
export const STEERING_ACK_REASONS = ["timeout", "withdrawn"] as const;
export type SteeringAckReason = (typeof STEERING_ACK_REASONS)[number];

const PRIORITY_RANK: Record<SteeringPriority, number> = { high: 0, normal: 1, low: 2 };

export const SteeringDirectiveSchema = z
	.object({
		id: z.string().regex(DIRECTIVE_ID_RE),
		author: z
			.object({
				principalId: z.string().regex(PRINCIPAL_RE),
				kind: z.enum(["human", "agent"]),
			})
			.strict(),
		createdAtMs: z.number().int().nonnegative(),
		priority: z.enum(STEERING_PRIORITIES),
		targetSessionId: z.string().regex(SESSION_ID_RE),
		action: z.enum(STEERING_ACTIONS),
		body: z
			.string()
			.min(1)
			.max(STEERING_BODY_MAX)
			.transform((text) => redact(text))
			.pipe(z.string().min(1).max(STEERING_BODY_MAX)),
		planRef: z
			.object({
				phase: z.string().min(1).max(PLAN_ID_MAX),
				plan: z.string().min(1).max(PLAN_ID_MAX),
			})
			.strict()
			.optional(),
		conflictsWithActivePlan: z.boolean(),
	})
	.strict();

export type SteeringDirective = z.infer<typeof SteeringDirectiveSchema>;

export const SteeringAcknowledgementSchema = z
	.object({
		directiveId: z.string().regex(DIRECTIVE_ID_RE),
		sessionId: z.string().regex(SESSION_ID_RE),
		outcome: z.enum(STEERING_OUTCOMES),
		confirm: z.boolean().optional(),
		/** Set only by the server when it closes a directive itself. No client door forwards it. */
		reason: z.enum(STEERING_ACK_REASONS).optional(),
	})
	.strict()
	.refine((ack) => ack.reason === undefined || ack.outcome === "declined", { path: ["reason"], message: "only a declined acknowledgement carries a reason" });

export type SteeringAcknowledgement = z.infer<typeof SteeringAcknowledgementSchema>;

/** The stored form of an acknowledgement, as the audit log holds it. A human acknowledgement has no `reason`. */
export const SteeringStoredAcknowledgementSchema = z
	.object({
		atMs: z.number().int().nonnegative(),
		outcome: z.enum(STEERING_OUTCOMES),
		confirmed: z.boolean(),
		reason: z.enum(STEERING_ACK_REASONS).nullish(),
		sessionMoved: z.boolean().nullish(),
	})
	.strict();

/** One directive as read back from the audit log: its snapshot, the time it was queued, and its acknowledgement if any. */
const SteeringRestoreEntrySchema = z
	.object({
		directive: SteeringDirectiveSchema,
		queuedAtMs: z.number().int().nonnegative(),
		deliverySequence: z.number().int().positive().nullish(),
		acknowledgement: SteeringStoredAcknowledgementSchema.nullish(),
	})
	.strict();

export type SteeringStoredAcknowledgement = z.infer<typeof SteeringStoredAcknowledgementSchema>;

export type SteeringRecord =
	| { state: "queued"; directive: SteeringDirective; queuedAtMs: number }
	| {
			state: "acknowledged";
			directive: SteeringDirective;
			queuedAtMs: number;
			acknowledgedAtMs: number;
			outcome: SteeringOutcome;
			confirmed: boolean;
			/** Present only on a system acknowledgement. */
			reason?: SteeringAckReason;
			/**
			 * True only when the acknowledgement actually moved the session's state (see `noteSessionMoved`). Memory only: the audit
			 * log does not hold a transition result, so a record restored from it, or one the move was refused for, never carries it.
			 */
			sessionMoved?: boolean;
	  };

/**
 * The loop-directive model, folded here from the retired `loop-steering.ts`
 * (F1-R, SPE-51381): loop directives are read through the steering model, and
 * the dataplane steering feature (CF-STEERING-01) projects them from the
 * ledger. Only the pieces with live readers moved; the retired module's
 * issue/deliver lifecycle had no caller outside its own tests.
 */

/**
 * The action a steering-directive loop event maps onto. A stored-data key:
 * it names loop-directive rows in the ledger, so its value never changes.
 */
export const STEERING_DIRECTIVE_ACTION = "loop.steering-directive";

/** The closed set of lifecycle states a loop directive can be in. */
export const LOOP_STEERING_DIRECTIVE_STATUSES = ["issued", "delivered", "acknowledged", "applied", "expired"] as const;
export type LoopSteeringDirectiveStatus = (typeof LOOP_STEERING_DIRECTIVE_STATUSES)[number];

/** What a loop directive targets. `nodeId` gates delivery on the node's phase. */
export interface LoopDirectiveTarget {
	graphId: string;
	nodeId?: string;
	sessionId?: string;
}

/** One loop steering directive. Lifecycle timestamps are set as it advances. */
export interface LoopSteeringDirective {
	id: string;
	text: string;
	target: LoopDirectiveTarget;
	/** The phase the node must be at for delivery; absent means any phase. */
	phase?: LoopPhase;
	expiresAtMs: number;
	status: LoopSteeringDirectiveStatus;
	issuedAtMs: number;
	deliveredAtMs?: number;
	acknowledgedAtMs?: number;
	appliedAtMs?: number;
	expiredAtMs?: number;
}

/** The request a keyed command was made with (phase 77): its caller surface, its key, and the fingerprint of its request. */
export interface SteeringKeyedRequest {
	surface: string;
	key: string;
	fingerprint: string;
}

/** What the audit sink receives. Only the directive snapshot carries content, and it is already redacted. */
export type SteeringAuditEntry =
	| { event: "queued"; atMs: number; directive: SteeringDirective; deliverySequence?: number; idempotency?: SteeringKeyedRequest }
	| {
			event: "acknowledged";
			atMs: number;
			directiveId: string;
			targetSessionId: string;
			outcome: SteeringOutcome;
			confirmed: boolean;
			/** Present only on a system acknowledgement. It is part of the audited payload, so a changed reason under the same key is a conflict. */
			reason?: SteeringAckReason;
			/** Keyed commands only (phase 77): the caller surface, key and request fingerprint the audit row stores. */
			idempotency?: SteeringKeyedRequest;
	  };

/** The answer of {@link SteeringHistorySink.readOpenDirectives}: the still-open directives, or the read's failure code. */
export type SteeringOpenReadResult =
	| { ok: true; value: { entries: readonly unknown[]; truncated: boolean } }
	| { ok: false; error: { code: string } };

/** Where an open-directive read starts: strictly after the directive with this creation time and id, in the read's order. */
export interface SteeringOpenReadCursor {
	createdAtMs: number;
	directiveId: string;
}

/** One read-back fetch, taken outside the inbox lock and applied under it by `applyReadBack`. `generation` reserves the fetch: only the newest reservation may move the cursor. */
type ReadBackFetch =
	| { kind: "skip" }
	| { kind: "error"; errorCode: string | null; generation: number }
	| { kind: "page"; entries: readonly unknown[]; truncated: boolean; after: SteeringOpenReadCursor | null; generation: number };

/** The append-only history port (the `HistorySink` shape of phase 52, typed for steering entries). */
export interface SteeringHistorySink {
	append(entry: SteeringAuditEntry): Promise<void>;
	/**
	 * The time a transition was saved with, or null when none was. A retry reuses it, so the audit content is unchanged.
	 * Optional: a sink with no durable store has none, and every attempt takes a fresh time. A rejection is an audit failure.
	 */
	savedAtMs?(event: "queued" | "acknowledged", directiveId: string): Promise<number | null>;
	/**
	 * The acknowledgement already saved for a directive, or null when none is. Used to adopt another process's
	 * acknowledgement when an expiry loses a race to it. Optional: a sink with no durable store has none. A rejection is reported, never guessed.
	 */
	readAcknowledgement?(directiveId: string): Promise<unknown>;
	/**
	 * The largest delivery sequence the durable log holds for one target session, 0 when none does. A fresh inbox consults it
	 * once per session, so a directive queued by another process before this one started still takes the next number. Optional:
	 * a sink with no durable store has none, and the inbox's own per-session counter starts at 1. A rejection is an audit failure.
	 */
	maxDeliverySequenceFor?(sessionId: string): Promise<number>;
	/**
	 * The durable log's still-open directives (queued and never acknowledged), oldest first, at most `limit` of
	 * them, starting after `after` when it is given. The order is exactly `(directive.createdAtMs, directive.id)`
	 * ascending and `after` is compared lexicographically in that order — the read-back cursor is a position in
	 * that order, so a sink ordering by any other key (e.g. queue time) breaks the walk's contract. The log is the
	 * trusted durable authority: a due row read back here may be closed with a `timeout` acknowledgement without
	 * re-checking who queued it beyond the restore schema and agent governance, so the log must not be writable by
	 * lower-privilege writers. Optional: a sink with no durable store has none.
	 * {@link SteeringInbox.expireStale} reads them back, a page per pass, and restores the ones past their
	 * deadline that it does not already hold, so the acknowledgement deadline reaches directives this process
	 * never loaded. A sink built without a read port answers `ok: false` with the code `READ_UNAVAILABLE`,
	 * which the inbox treats as "nothing to read back", never as a failure. Any other failure is reported, never guessed.
	 */
	readOpenDirectives?(options: { limit: number; after?: SteeringOpenReadCursor }): Promise<SteeringOpenReadResult>;
}

export interface SteeringClock {
	nowMs(): number;
}

export interface SteeringPolicy {
	/** Principal ids allowed to author directives. Empty refuses everyone. */
	allowlist: readonly string[];
	/**
	 * Principal ids allowed to author as agents (F2), governed propose-only. Absent or empty refuses
	 * every agent author. A principal on the human allowlist is a human principal: presenting it as an
	 * agent author is a kind/principal mismatch, never an agent admission.
	 */
	agentAllowlist?: readonly string[];
	/** Directives per minute per target session. */
	ratePerMin: number;
	/**
	 * The acknowledgement deadline in milliseconds after a directive was queued. Absent, nothing ever expires:
	 * {@link SteeringInbox.expireStale} reports `ttlMs: null` and changes nothing.
	 */
	ackTtlMs?: number;
}

export interface SteeringInboxDeps {
	history: SteeringHistorySink;
	clock: SteeringClock;
	policy: SteeringPolicy;
	/** Stores an audited directive durably before it is queued. A throw refuses the queue. Runs inside the inbox lock. */
	persist?: (queued: { directive: SteeringDirective; queuedAtMs: number; sequence: number }) => Promise<void>;
}

type SimpleSteeringCode =
	| "agent-author-refused"
	| "agent-action-not-allowed"
	| "agent-body-too-large"
	| "agent-body-filtered"
	| "agent-acknowledge-refused"
	| "kind-principal-mismatch"
	| "principal-not-allowed"
	| "duplicate-directive"
	| "not-found"
	| "wrong-session"
	| "already-acknowledged"
	| "confirmation-required"
	| "idempotency-conflict";

export type SteeringError =
	| { code: "invalid-directive" | "invalid-acknowledgement"; issues: string[] }
	| { code: "rate-limited"; retryAfterMs: number }
	| { code: "audit-unavailable"; attempts: number; lastErrorCode: string }
	/** ENH-004 (GAP-001): the session-registry join behind `steering_list` failed; the read refuses rather than returning partial state. */
	| { code: "registry-unavailable"; attempts: number; lastErrorCode: string }
	| { code: SimpleSteeringCode };

export type SteeringResult<T> = { ok: true; value: T } | { ok: false; error: SteeringError };

export type SteeringRestoreSkipCode = "invalid-entry" | "agent-author-refused";

/** An entry `restore` did not load. `issues` are field paths only: a value, and so a secret, is never echoed. */
export interface SteeringRestoreSkip {
	index: number;
	/** The entry's directive id when it has a well-formed one, else null. */
	directiveId: string | null;
	code: SteeringRestoreSkipCode;
	issues: string[];
}

export interface SteeringRestoreReport {
	/** Directives loaded, or upgraded from queued to acknowledged. */
	restored: string[];
	/** Directives already held in the state the entry describes, or further along. Nothing changed. */
	unchanged: string[];
	skipped: SteeringRestoreSkip[];
}

export interface SteeringExpiryFailure {
	directiveId: string;
	/** The audit failure's code. `AUDIT_CONFLICT` means the key holds a different acknowledgement that could not be read back. */
	lastErrorCode: string;
}

export interface SteeringExpiryReport {
	/** The TTL this pass used, or null when the policy has none (nothing expires). */
	ttlMs: number | null;
	/** Queued directives examined. */
	checked: number;
	/** Closed by this pass as `declined:timeout`. Includes one whose identical row was already saved by another process. */
	expired: string[];
	/** Closed by someone else first with a different acknowledgement; that acknowledgement was adopted. */
	adopted: string[];
	/** Still pending: the audit write failed or conflicted and the stored row could not be read. */
	failed: SteeringExpiryFailure[];
	/** Due but not attempted this pass, because of the batch bound or an audit outage that ended the pass. */
	deferred: number;
	/** True when this pass's read-back of the durable log hit {@link STEERING_READ_BACK_LIMIT}: one page was read, and the next read-back (one interval later) reads the page after it. */
	readBackTruncated: boolean;
	/**
	 * The read-back's failure code when the durable log could not be read, else null. The pass still closes what the
	 * inbox holds; only directives it never loaded wait, and the read is retried after {@link STEERING_READ_BACK_INTERVAL_MS}.
	 * A code that is not a short upper-case identifier is reported as `UNKNOWN`.
	 */
	readBackErrorCode: string | null;
}

interface TokenBucket {
	tokens: number;
	updatedAtMs: number;
}

export class SteeringInbox {
	private readonly records = new Map<string, SteeringRecord>();
	private readonly buckets = new Map<string, TokenBucket>();
	/** Per-author buckets for agent authors (F2), keyed by principal id, at the same bound as the per-target buckets. */
	private readonly authorBuckets = new Map<string, TokenBucket>();
	/** The largest clock reading the limiter has seen. Buckets refill against it, so a clock that steps back never refills. */
	private highestMs = Number.NEGATIVE_INFINITY;
	private readonly allowlist: ReadonlySet<string>;
	private readonly agentAllowlist: ReadonlySet<string>;
	private readonly capacity: number;
	private tail: Promise<unknown> = Promise.resolve();
	/** Delivery order, per target session: each session's directives take 1, 2, 3... in the order they enter this inbox. Never repeats, whatever the clock says. */
	private readonly sequences = new Map<string, number>();
	/** The largest sequence each session has taken, by target session id. */
	private readonly tails = new Map<string, number>();
	/** A floor seeded ahead of a session's own counter, so the next queue takes the number after it. */
	private floor = 0;
	/** The pass time of the last complete read-back of the durable log's open directives, or null before the first. */
	private lastReadBackMs: number | null = null;
	/** Where the next read-back page starts: after the last directive of a truncated page. Null reads from the oldest. */
	private readBackCursor: SteeringOpenReadCursor | null = null;
	/** Reservation counter for read-back fetches in flight outside the lock. A fetch applies its cursor only while it is still the newest reservation, so a slow fetch cannot regress a cursor a newer fetch advanced (or clear it in its error path). */
	private readBackGeneration = 0;
	/** The monotonic `lastReadBackMs` watermark whose one backwards-step allowance a stepped-back clock has already spent, or null. */
	private readBackBackwardsConsumedForMs: number | null = null;
	/** Sessions whose durable maximum has been consulted, so the lookup runs once per session per inbox. */
	private readonly durableSeeded = new Set<string>();
	/** Legacy rows restored so far by this inbox; each takes the next value above {@link LEGACY_SEQUENCE_FLOOR}. */
	private legacyRestored = 0;

	constructor(private readonly deps: SteeringInboxDeps) {
		const { ratePerMin } = deps.policy;
		if (!Number.isSafeInteger(ratePerMin) || ratePerMin < STEERING_RATE_BOUNDS.min || ratePerMin > STEERING_RATE_BOUNDS.max) {
			throw new RangeError("ratePerMin must be an integer within the steering rate bounds");
		}
		const { ackTtlMs } = deps.policy;
		if (ackTtlMs !== undefined && (!Number.isSafeInteger(ackTtlMs) || ackTtlMs < 1)) {
			throw new RangeError("ackTtlMs must be a positive integer number of milliseconds");
		}
		this.capacity = ratePerMin;
		this.allowlist = new Set(deps.policy.allowlist);
		this.agentAllowlist = new Set(deps.policy.agentAllowlist ?? []);
	}

	/** Whether this principal is governed as an agent author: on the agent allowlist and not a human principal. */
	isAgentPrincipal(principalId: string): boolean {
		return this.agentAllowlist.has(principalId) && !this.allowlist.has(principalId);
	}

	/**
	 * The governance refusal for an agent-authored directive, or null when it may proceed. Shared by the
	 * queue path and by restore, so a row this inbox could not have queued is never resurrected either.
	 * A principal the agent list does not name is refused outright; one it does name is still refused as a
	 * kind/principal mismatch when it is also a human principal, so the two lists can never blur.
	 */
	private agentAuthorRefusal(directive: SteeringDirective): SimpleSteeringCode | null {
		const principalId = directive.author.principalId;
		if (!this.agentAllowlist.has(principalId)) return "agent-author-refused";
		if (this.allowlist.has(principalId)) return "kind-principal-mismatch";
		if (!(STEERING_AGENT_ACTIONS as readonly string[]).includes(directive.action)) return "agent-action-not-allowed";
		if (directive.body.length > STEERING_AGENT_BODY_MAX) return "agent-body-too-large";
		if (STEERING_AGENT_HAZARD_RE.test(normaliseAgentBodyForHazardScan(directive.body))) return "agent-body-filtered";
		return null;
	}

	/** Validate, authorise, rate-limit, audit, then queue. */
	enqueue(input: unknown, keyed?: SteeringKeyedRequest): Promise<SteeringResult<SteeringRecord>> {
		return this.exclusive(() => this.doEnqueue(input, keyed));
	}

	/** Validate, check the session and the confirm rule, audit, then record the outcome. */
	acknowledge(input: unknown, keyed?: SteeringKeyedRequest): Promise<SteeringResult<SteeringRecord>> {
		return this.exclusive(() => this.doAcknowledge(input, keyed));
	}

	/** Raises the sequence floor to at least `floor`, so a directive queued from now on sorts after every stored one. A lower value changes nothing. */
	seedSequence(floor: number): void {
		if (!Number.isSafeInteger(floor) || floor < 0) throw new RangeError("sequence floor must be a non-negative integer");
		this.floor = Math.max(this.floor, floor);
	}

	/** Raises one session's sequence counter to at least `floor`, leaving every other session's counter alone. */
	seedSequenceFor(sessionId: string, floor: number): void {
		if (sessionId === "" || !Number.isSafeInteger(floor) || floor < 0) throw new RangeError("session sequence floor must name a session and be a non-negative integer");
		this.tails.set(sessionId, Math.max(this.tails.get(sessionId) ?? 0, floor));
		this.durableSeeded.add(sessionId);
	}

	/** A copy of the stored record. Mutating it changes nothing in the inbox. */
	get(directiveId: string): SteeringRecord | null {
		const record = this.records.get(directiveId);
		return record === undefined ? null : structuredClone(record);
	}

	/**
	 * Remembers that the acknowledgement of this directive really changed its session's state, which is the one fact a
	 * `checkpoint_hint` rests on. A no-op for an id the inbox does not hold or one that is not acknowledged. Returns whether it was set.
	 */
	noteSessionMoved(directiveId: string): boolean {
		const record = this.records.get(directiveId);
		if (record === undefined || record.state !== "acknowledged") return false;
		record.sessionMoved = true;
		return true;
	}

	/**
	 * The delivery sequence of a directive: a number that grows with every directive that enters this inbox (queued here, or
	 * restored at boot), whatever the clock says. A restored row keeps its stored sequence; a legacy row sorts below all of them.
	 * Null for an id the inbox does not hold.
	 */
	sequenceOf(directiveId: string): number | null {
		return this.sequences.get(directiveId) ?? null;
	}

	/** The queued directives of one session with their delivery sequence, lowest sequence first. A read: it changes nothing. */
	queuedFor(sessionId: string): Array<{ sequence: number; record: Extract<SteeringRecord, { state: "queued" }> }> {
		const queued: Array<{ sequence: number; record: Extract<SteeringRecord, { state: "queued" }> }> = [];
		for (const record of this.records.values()) {
			if (record.state !== "queued" || record.directive.targetSessionId !== sessionId) continue;
			queued.push({ sequence: this.sequences.get(record.directive.id) ?? Number.MAX_SAFE_INTEGER, record: structuredClone(record) });
		}
		return queued.sort((a, b) => a.sequence - b.sequence);
	}

	/** Queued directives for one session, highest priority first, then oldest, then by id. */
	pendingFor(sessionId: string): SteeringDirective[] {
		const pending: SteeringDirective[] = [];
		for (const record of this.records.values()) {
			if (record.state === "queued" && record.directive.targetSessionId === sessionId) pending.push(structuredClone(record.directive));
		}
		return pending.sort(compareDirectives);
	}

	/** Every directive for one session, queued or acknowledged, in the order `pendingFor` uses. A read: it changes nothing. */
	recordsFor(sessionId: string): SteeringRecord[] {
		const records: SteeringRecord[] = [];
		for (const record of this.records.values()) {
			if (record.directive.targetSessionId === sessionId) records.push(structuredClone(record));
		}
		return records.sort((a, b) => compareDirectives(a.directive, b.directive));
	}

	/**
	 * Loads directives read back from the audit log. Never audits, never throws, and is idempotent: an entry for a
	 * directive already held changes nothing, except that a queued record is upgraded when the entry is acknowledged.
	 * An entry that fails the directive schema is skipped and reported, not loaded.
	 */
	restore(entries: readonly unknown[]): Promise<SteeringRestoreReport> {
		return this.exclusive(async () => this.doRestore(entries));
	}

	/**
	 * Closes every queued directive older than the acknowledgement TTL with `declined:timeout`, appended through the
	 * sink before the directive leaves the pending set. The audited time is the deadline (`queuedAtMs + ttl`), not
	 * `nowMs`, so two processes expiring one directive write the same payload and the second sees a same-hash repeat.
	 * A directive is due when `nowMs - queuedAtMs >= ttl`. Running it again changes nothing.
	 * Before the pass, the sink's open directives are read back at most once per {@link STEERING_READ_BACK_INTERVAL_MS} (see {@link SteeringHistorySink.readOpenDirectives}),
	 * so the pass also closes directives this process never loaded. Only directives already past their deadline are taken
	 * from the log: one another process queued and still serves stays with it until its deadline, and closing a due one is
	 * the same idempotent write every process makes (or adopts). A read-back failure does not stop the pass: what the inbox
	 * holds is still closed, the failure is reported as `readBackErrorCode`, and the read is retried after the interval.
	 */
	expireStale(nowMs: number): Promise<SteeringExpiryReport> {
		if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new RangeError("nowMs must be a non-negative integer");
		return this.expireWithReadBack(nowMs);
	}

	/**
	 * The read-back fetch runs outside the inbox lock, so a slow durable read never stalls `enqueue`/`acknowledge` for its
	 * duration; only applying the fetched page (restore, cursor update) and closing due directives run under the lock.
	 * The throttle slot is reserved synchronously inside {@link fetchReadBack} before its first await, so concurrent passes
	 * still share one read per interval. `doRestore` is the unlocked core that `restore()` wraps in the lock, so calling it
	 * from the locked apply step is the same locking `restore()` provides — never a re-entrant lock acquisition.
	 */
	private async expireWithReadBack(nowMs: number): Promise<SteeringExpiryReport> {
		const ttlMs = this.deps.policy.ackTtlMs ?? null;
		const fetched: ReadBackFetch = ttlMs === null ? { kind: "skip" } : await this.fetchReadBack(nowMs, ttlMs);
		return this.exclusive(() => this.doExpireStale(nowMs, fetched));
	}

	private async doEnqueue(input: unknown, keyed?: SteeringKeyedRequest): Promise<SteeringResult<SteeringRecord>> {
		const parsed = SteeringDirectiveSchema.safeParse(input);
		if (!parsed.success) return fail({ code: "invalid-directive", issues: issuePaths(parsed.error) });
		const directive = parsed.data;

		const isAgent = directive.author.kind === "agent";
		if (isAgent) {
			const refusal = this.agentAuthorRefusal(directive);
			if (refusal !== null) return fail({ code: refusal });
		} else if (!this.allowlist.has(directive.author.principalId)) {
			return fail({ code: "principal-not-allowed" });
		}
		if (this.records.has(directive.id)) return fail({ code: "duplicate-directive" });

		const limiterNowMs = this.limiterNowMs();
		const bucket = this.refilled(directive.targetSessionId, limiterNowMs);
		if (bucket.tokens < 1) {
			const retryAfterMs = Math.ceil(((1 - bucket.tokens) * RATE_WINDOW_MS) / this.capacity);
			return fail({ code: "rate-limited", retryAfterMs });
		}
		let authorBucket: TokenBucket | undefined;
		if (isAgent) {
			authorBucket = this.refilledAuthor(directive.author.principalId, limiterNowMs);
			if (authorBucket.tokens < 1) {
				const retryAfterMs = Math.ceil(((1 - authorBucket.tokens) * RATE_WINDOW_MS) / this.capacity);
				return fail({ code: "rate-limited", retryAfterMs });
			}
		}

		const saved = await this.savedTransitionAtMs("queued", directive.id);
		if (!saved.ok) return saved;
		const nowMs = saved.value ?? this.deps.clock.nowMs();
		const seeded = await this.seedFromDurable(directive.targetSessionId);
		if (!seeded.ok) return seeded;
		const sequence = Math.max(this.floor, this.tails.get(directive.targetSessionId) ?? 0) + 1;
		const audited = await this.audit({ event: "queued", atMs: nowMs, directive, deliverySequence: sequence, ...(keyed === undefined ? {} : { idempotency: keyed }) });
		if (!audited.ok) return audited;
		if (this.deps.persist !== undefined) {
			try {
				await this.deps.persist({ directive, queuedAtMs: nowMs, sequence });
			} catch (cause) {
				// The queued row is already audited: close it, so a restart does not bring back a refused directive.
				await this.audit({ event: "acknowledged", atMs: nowMs, directiveId: directive.id, targetSessionId: directive.targetSessionId, outcome: "declined", confirmed: false, reason: "withdrawn" });
				this.tails.set(directive.targetSessionId, sequence);
				return fail({ code: "audit-unavailable", attempts: 1, lastErrorCode: errnoCode(cause) });
			}
		}

		this.buckets.set(directive.targetSessionId, { tokens: bucket.tokens - 1, updatedAtMs: bucket.updatedAtMs });
		if (authorBucket !== undefined) {
			this.authorBuckets.set(directive.author.principalId, { tokens: authorBucket.tokens - 1, updatedAtMs: authorBucket.updatedAtMs });
		}
		const record: SteeringRecord = { state: "queued", directive, queuedAtMs: nowMs };
		this.records.set(directive.id, record);
		this.tails.set(directive.targetSessionId, sequence);
		this.sequences.set(directive.id, sequence);
		return { ok: true, value: structuredClone(record) };
	}

	private async doAcknowledge(input: unknown, keyed?: SteeringKeyedRequest): Promise<SteeringResult<SteeringRecord>> {
		const parsed = SteeringAcknowledgementSchema.safeParse(input);
		if (!parsed.success) return fail({ code: "invalid-acknowledgement", issues: issuePaths(parsed.error) });
		const ack: SteeringAcknowledgement = parsed.data;

		const current = this.records.get(ack.directiveId);
		if (current === undefined) return fail({ code: "not-found" });
		if (current.state === "acknowledged") return fail({ code: "already-acknowledged" });
		const { directive } = current;
		if (directive.targetSessionId !== ack.sessionId) return fail({ code: "wrong-session" });

		const confirmed = ack.confirm === true;
		if (ack.outcome === "applied" && directive.conflictsWithActivePlan && !confirmed) {
			return fail({ code: "confirmation-required" });
		}

		const saved = await this.savedTransitionAtMs("acknowledged", directive.id);
		if (!saved.ok) return saved;
		const nowMs = saved.value ?? this.deps.clock.nowMs();
		const audited = await this.audit({
			event: "acknowledged",
			atMs: nowMs,
			directiveId: directive.id,
			targetSessionId: directive.targetSessionId,
			outcome: ack.outcome,
			confirmed,
			...(ack.reason === undefined ? {} : { reason: ack.reason }),
			...(keyed === undefined ? {} : { idempotency: keyed }),
		});
		if (!audited.ok) return audited;

		const record: SteeringRecord = {
			state: "acknowledged",
			directive,
			queuedAtMs: current.queuedAtMs,
			acknowledgedAtMs: nowMs,
			outcome: ack.outcome,
			confirmed,
			...(ack.reason === undefined ? {} : { reason: ack.reason }),
		};
		this.records.set(directive.id, record);
		return { ok: true, value: structuredClone(record) };
	}

	private doRestore(entries: readonly unknown[]): SteeringRestoreReport {
		const report: SteeringRestoreReport = { restored: [], unchanged: [], skipped: [] };
		entries.forEach((entry, index) => {
			const parsed = SteeringRestoreEntrySchema.safeParse(entry);
			if (!parsed.success) {
				report.skipped.push({ index, directiveId: wellFormedDirectiveId(entry), code: "invalid-entry", issues: issuePaths(parsed.error) });
				return;
			}
			const { directive, queuedAtMs, acknowledgement, deliverySequence } = parsed.data;
			// An agent-authored row (F2) is loaded only under the same governance that would have queued it:
			// a row whose author no longer passes the agent governance (allowlist, actions, body) is skipped
			// with the refusal code, never resurrected. Human rows keep their historical posture exactly.
			if (directive.author.kind === "agent" && this.agentAuthorRefusal(directive) !== null) {
				report.skipped.push({ index, directiveId: directive.id, code: "agent-author-refused", issues: [] });
				return;
			}
			const current = this.records.get(directive.id);
			if (current !== undefined && (current.state === "acknowledged" || acknowledgement == null)) {
				report.unchanged.push(directive.id);
				return;
			}
			this.records.set(directive.id, recordFromStore(directive, queuedAtMs, acknowledgement ?? null));
			// A directive this process has not seen keeps the sequence the table stored. A row written before the column has none takes
			// the next place in restore order, in the band below every stored sequence (those are at least 1). The counter does not move,
			// so a directive queued after the restart still sorts after all of them. Restore order is the table's (created, id) order,
			// so a legacy row takes the same place on every boot; renumbering it above the stored maximum would move it past newer rows.
			if (!this.sequences.has(directive.id)) {
				if (deliverySequence == null) this.sequences.set(directive.id, LEGACY_SEQUENCE_FLOOR + this.legacyRestored++);
				else {
					this.sequences.set(directive.id, deliverySequence);
					this.tails.set(directive.targetSessionId, Math.max(this.tails.get(directive.targetSessionId) ?? 0, deliverySequence));
				}
			}
			report.restored.push(directive.id);
		});
		return report;
	}

	private async doExpireStale(nowMs: number, fetched: ReadBackFetch = { kind: "skip" }): Promise<SteeringExpiryReport> {
		const ttlMs = this.deps.policy.ackTtlMs ?? null;
		// The deadline can only close what the inbox holds. The fetched page is applied first (throttled fetch, see
		// {@link fetchReadBack}), so one this process never loaded — a boot restore that failed or was cut short, a
		// directive queued by a process that has since stopped — is closed instead of stranded outside the inbox. A
		// failed read is reported, never a reason to leave what the inbox already holds open past its deadline.
		const readBack = this.applyReadBack(fetched, nowMs, ttlMs ?? 0);
		const report: SteeringExpiryReport = {
			ttlMs,
			checked: 0,
			expired: [],
			adopted: [],
			failed: [],
			deferred: 0,
			readBackTruncated: readBack.truncated,
			readBackErrorCode: readBack.errorCode,
		};
		const due: Array<Extract<SteeringRecord, { state: "queued" }>> = [];
		for (const record of this.records.values()) {
			if (record.state !== "queued") continue;
			report.checked += 1;
			if (ttlMs !== null && nowMs - record.queuedAtMs >= ttlMs) due.push(record);
		}
		if (ttlMs === null) return report;
		due.sort((a, b) => a.queuedAtMs - b.queuedAtMs || compareText(a.directive.id, b.directive.id));

		let attempted = 0;
		for (const record of due.slice(0, STEERING_EXPIRY_BATCH)) {
			attempted += 1;
			const { directive } = record;
			const deadlineMs = record.queuedAtMs + ttlMs;
			const audited = await this.auditExpiry({
				event: "acknowledged",
				atMs: deadlineMs,
				directiveId: directive.id,
				targetSessionId: directive.targetSessionId,
				outcome: "declined",
				confirmed: false,
				reason: "timeout",
			});
			if (audited.ok) {
				this.records.set(
					directive.id,
					recordFromStore(directive, record.queuedAtMs, { atMs: deadlineMs, outcome: "declined", confirmed: false, reason: "timeout" }),
				);
				report.expired.push(directive.id);
				continue;
			}
			if (audited.lastErrorCode === AUDIT_CONFLICT_CODE) {
				// The key holds a different acknowledgement: another process closed this directive first. Take its word.
				const stored = await this.readStoredAcknowledgement(directive.id);
				if (stored !== null) {
					this.records.set(directive.id, recordFromStore(directive, record.queuedAtMs, stored));
					report.adopted.push(directive.id);
				} else {
					report.failed.push({ directiveId: directive.id, lastErrorCode: audited.lastErrorCode });
				}
				continue;
			}
			// The audit store is unavailable. The directive stays pending, and the pass ends so an outage is not hammered.
			report.failed.push({ directiveId: directive.id, lastErrorCode: audited.lastErrorCode });
			break;
		}
		report.deferred = due.length - attempted;
		return report;
	}

	/**
	 * Fetches the durable log's open directives through the sink's optional read port, outside the inbox lock; the fetched
	 * page is parsed and applied under the lock by `applyReadBack`, which restores only the entries past their deadline
	 * that this inbox does not already hold. Answers whether the page was cut short at {@link STEERING_READ_BACK_LIMIT}
	 * and the read's failure code, if any. Never audits, never throws.
	 * Entries whose directive this inbox already holds are dropped before the restore, so a directive held here —
	 * queued, delivered, or acknowledged — is never reset by the read-back. Entries not yet due are dropped too: the
	 * read-back exists to close directives at their deadline, not to take over one another process may still serve.
	 * The read runs at most once per {@link STEERING_READ_BACK_INTERVAL_MS} (capped at the TTL), so a pass in between
	 * costs no round trip. A truncated page is reported, and the next read-back (one interval later) reads the page after its last directive, so
	 * open directives beyond a page of held ones are still reached; a complete read starts the next walk from the oldest.
	 * A truncated page that names no cursor past the previous one answers {@link STEERING_READ_BACK_NO_CURSOR_CODE} and
	 * restarts the walk from the oldest on the next read, so a stalled page cannot strand every directive beyond it forever.
	 * A sink with no read port — or one built without a reader, which answers `READ_UNAVAILABLE` — has nothing to read
	 * back. Any other failure, answered or thrown, is returned as its code (`UNKNOWN` unless a short upper-case identifier)
	 * and waits out the interval like a complete read, so a failing sink is not queried on every pass; the caller still
	 * closes what it holds.
	 */
	private async fetchReadBack(nowMs: number, ttlMs: number): Promise<ReadBackFetch> {
		const read = this.deps.history.readOpenDirectives;
		if (read === undefined) return { kind: "skip" };
		const after = this.readBackCursor;
		const last = this.lastReadBackMs;
		// The interval paces every read-back — starting a walk, each next page of an in-progress walk, and a
		// stalled walk alike — so a truncated or non-advancing page cannot turn the sweep into a read loop. A
		// backwards clock step (`nowMs < last`) counts as the interval elapsed once per watermark: waiting for
		// the clock to catch up past `last + interval` would delay closing stranded directives by the size of
		// the step beyond their deadline. The watermark itself never moves backwards — lowering it would let
		// every later pass at the restored time read again (and an oscillating clock read on every pass) — so
		// after the one stepped-back read, throttling resumes against the watermark until a pass is
		// at least `last + interval`; further stepped-back passes for the same watermark are skipped. The slot
		// and the generation are reserved before the await, synchronously, so concurrent passes share one read
		// and only the newest reservation may move the cursor when it applies.
		const intervalMs = Math.min(STEERING_READ_BACK_INTERVAL_MS, ttlMs);
		if (last !== null && nowMs >= last && nowMs - last < intervalMs) return { kind: "skip" };
		if (last !== null && nowMs < last && this.readBackBackwardsConsumedForMs === last) return { kind: "skip" };
		if (last === null || nowMs >= last) {
			this.lastReadBackMs = nowMs;
			this.readBackBackwardsConsumedForMs = null;
		} else {
			this.readBackBackwardsConsumedForMs = last;
		}
		const generation = ++this.readBackGeneration;
		let result: SteeringOpenReadResult;
		try {
			result = await read.call(this.deps.history, { limit: STEERING_READ_BACK_LIMIT, ...(after === null ? {} : { after }) });
		} catch (cause) {
			return { kind: "error", errorCode: errnoCode(cause), generation };
		}
		try {
			const raw: { ok?: unknown; value?: unknown; error?: unknown } | null = result;
			if (typeof raw !== "object" || raw === null || (raw.ok !== true && raw.ok !== false)) return { kind: "error", errorCode: "UNKNOWN", generation };
			if (!raw.ok) {
				const code = errnoCode(raw.error);
				return { kind: "error", errorCode: code === STEERING_READ_UNAVAILABLE_CODE ? null : code, generation };
			}
			const container = raw.value as { entries?: unknown; truncated?: unknown } | null;
			if (typeof container !== "object" || container === null || !Array.isArray(container.entries)) return { kind: "error", errorCode: "UNKNOWN", generation };
			return { kind: "page", entries: container.entries, truncated: container.truncated === true, after, generation };
		} catch {
			return { kind: "error", errorCode: "UNKNOWN", generation };
		}
	}

	/** Applies a fetched page under the inbox lock. Never throws. */
	private applyReadBack(fetched: ReadBackFetch, nowMs: number, ttlMs: number): { truncated: boolean; errorCode: string | null } {
		if (fetched.kind === "skip") return { truncated: false, errorCode: null };
		// A fetch superseded by a newer reservation while it was in flight outside the lock is stale: it must
		// not regress or clear a cursor the newer fetch advanced. A stale page's due entries are still offered
		// below (idempotent, `records.has`-filtered); only its cursor/error effects are dropped.
		const stale = fetched.generation !== this.readBackGeneration;
		if (fetched.kind === "error") {
			if (stale) return { truncated: false, errorCode: null };
			// Restart the next walk from the oldest rather than resuming mid-walk after an interval in which
			// earlier pages may have changed (rows inserted, acked, or fixed); re-reading them is idempotent.
			this.readBackCursor = null;
			return { truncated: false, errorCode: fetched.errorCode };
		}
		try {
			const { entries, truncated } = fetched;
			// The id, queue-time and deadline checks only choose which entries to offer; they are not the validation.
			// doRestore parses every offered entry with SteeringRestoreEntrySchema and re-applies agent governance,
			// so a malformed or no-longer-permitted row is skipped, never loaded. A negative queuedAtMs is dropped
			// here (entryQueuedAtMs requires >= 0) before it can be offered or close at a wrong deadline.
			this.doRestore(
				entries.filter((entry) => {
					const id = wellFormedDirectiveId(entry);
					const queuedAtMs = entryQueuedAtMs(entry);
					return id !== null && !this.records.has(id) && queuedAtMs !== null && nowMs - queuedAtMs >= ttlMs;
				}),
			);
			if (stale) return { truncated: false, errorCode: null };
			if (!truncated) {
				this.readBackCursor = null;
				return { truncated, errorCode: null };
			}
			const next = cursorAfter(entries, fetched.after);
			if (next === null) {
				// Restart from the oldest instead of keeping a cursor that re-reads this same stalled page. A
				// persistently malformed or unreadable head page still strands later directives while it remains —
				// that is reported on every stall, never hidden as progress — and the walk can advance again once
				// the stalled rows are gone or readable.
				this.readBackCursor = null;
				return { truncated, errorCode: STEERING_READ_BACK_NO_CURSOR_CODE };
			}
			this.readBackCursor = next;
			return { truncated, errorCode: null };
		} catch {
			this.readBackCursor = null;
			return { truncated: false, errorCode: "UNKNOWN" };
		}
	}

	/** Append with the bounded retry, except that a conflict is final: the same key and payload will conflict again. */
	private async auditExpiry(entry: SteeringAuditEntry): Promise<{ ok: true } | { ok: false; lastErrorCode: string }> {
		let lastErrorCode = "UNKNOWN";
		for (let attempt = 0; attempt < STEERING_AUDIT_ATTEMPTS; attempt++) {
			try {
				await this.deps.history.append(entry);
				return { ok: true };
			} catch (cause) {
				lastErrorCode = errnoCode(cause);
				if (lastErrorCode === AUDIT_CONFLICT_CODE) break;
			}
		}
		return { ok: false, lastErrorCode };
	}

	/** The acknowledgement another process saved, validated at the edge. Null when the sink cannot read it or it is not well formed. */
	private async readStoredAcknowledgement(directiveId: string): Promise<SteeringStoredAcknowledgement | null> {
		const read = this.deps.history.readAcknowledgement;
		if (read === undefined) return null;
		try {
			const parsed = SteeringStoredAcknowledgementSchema.safeParse(await read.call(this.deps.history, directiveId));
			return parsed.success ? parsed.data : null;
		} catch {
			// A failed read leaves the directive pending; the caller reports it as failed, with the conflict code.
			return null;
		}
	}

	/**
	 * Seeds one session's counter from the durable log, once per inbox. A failed read is an audit failure: guessing a number
	 * could reuse one another process already stored. A sink with no durable store seeds nothing, and the session starts at 1.
	 */
	private async seedFromDurable(sessionId: string): Promise<SteeringResult<void>> {
		if (this.durableSeeded.has(sessionId)) return { ok: true, value: undefined };
		const lookup = this.deps.history.maxDeliverySequenceFor;
		if (lookup === undefined) return { ok: true, value: undefined };
		try {
			const stored = await lookup.call(this.deps.history, sessionId);
			if (!Number.isSafeInteger(stored) || stored < 0) return fail({ code: "audit-unavailable", attempts: 1, lastErrorCode: "INVALID_SEQUENCE" });
			this.seedSequenceFor(sessionId, stored);
			return { ok: true, value: undefined };
		} catch (cause) {
			return fail({ code: "audit-unavailable", attempts: 1, lastErrorCode: errnoCode(cause) });
		}
	}

	/**
	 * The time a transition was saved with, so a retry reuses it and its audit content is unchanged. A sink with no durable
	 * store has none, and every attempt takes a fresh time. A failed read is an audit failure, never a guess.
	 */
	private async savedTransitionAtMs(event: "queued" | "acknowledged", directiveId: string): Promise<SteeringResult<number | null>> {
		const history = this.deps.history;
		if (history.savedAtMs === undefined) return { ok: true, value: null };
		let lastErrorCode = "UNKNOWN";
		for (let attempt = 0; attempt < STEERING_AUDIT_ATTEMPTS; attempt++) {
			try {
				return { ok: true, value: await history.savedAtMs(event, directiveId) };
			} catch (cause) {
				lastErrorCode = errnoCode(cause);
			}
		}
		return fail({ code: "audit-unavailable", attempts: STEERING_AUDIT_ATTEMPTS, lastErrorCode });
	}

	/** Append with a bounded retry. Failure is returned with the last error code, never swallowed. */
	private async audit(entry: SteeringAuditEntry): Promise<SteeringResult<void>> {
		let lastErrorCode = "UNKNOWN";
		for (let attempt = 0; attempt < STEERING_AUDIT_ATTEMPTS; attempt++) {
			try {
				await this.deps.history.append(entry);
				return { ok: true, value: undefined };
			} catch (cause) {
				lastErrorCode = errnoCode(cause);
			}
		}
		return fail({ code: "audit-unavailable", attempts: STEERING_AUDIT_ATTEMPTS, lastErrorCode });
	}

	/** The bucket for a session with refill applied up to `nowMs`. Does not store the result. */
	private refilled(sessionId: string, nowMs: number): TokenBucket {
		const bucket = this.buckets.get(sessionId) ?? { tokens: this.capacity, updatedAtMs: nowMs };
		// A clock that moved backwards refills nothing; it never mints tokens.
		const elapsedMs = Math.max(0, nowMs - bucket.updatedAtMs);
		const tokens = Math.min(this.capacity, bucket.tokens + (elapsedMs * this.capacity) / RATE_WINDOW_MS);
		return { tokens, updatedAtMs: nowMs };
	}

	/** The per-author bucket for an agent principal with refill applied up to `nowMs`. Does not store the result. */
	private refilledAuthor(principalId: string, nowMs: number): TokenBucket {
		const bucket = this.authorBuckets.get(principalId) ?? { tokens: this.capacity, updatedAtMs: nowMs };
		const elapsedMs = Math.max(0, nowMs - bucket.updatedAtMs);
		const tokens = Math.min(this.capacity, bucket.tokens + (elapsedMs * this.capacity) / RATE_WINDOW_MS);
		return { tokens, updatedAtMs: nowMs };
	}

	/** The time the limiter uses: the largest reading seen so far. A backwards step is ignored, so it refills nothing. */
	private limiterNowMs(): number {
		this.highestMs = Math.max(this.highestMs, this.deps.clock.nowMs());
		return this.highestMs;
	}

	/**
	 * Runs one mutating call after the previous one settles. The tail never rejects, so one failed
	 * call cannot wedge the lock; the failure still reaches its own caller through the returned promise.
	 */
	private exclusive<T>(run: () => Promise<T>): Promise<T> {
		const next = this.tail.then(run);
		this.tail = next.catch(() => undefined);
		return next;
	}
}

export type SteeringConfigReason = "not-boolean" | "not-integer" | "out-of-range" | "invalid-principal" | "empty-principal";

export interface SteeringConfigError {
	key: string;
	reason: SteeringConfigReason;
	/** Present for `out-of-range` only. The value itself is never echoed. */
	min?: number;
	max?: number;
}

export interface SteeringSettings extends SteeringPolicy {
	/** The enable flag. Default off. Nothing in this module reads it; wiring does. */
	enabled: boolean;
}

export type SteeringConfigResult = { ok: true; settings: SteeringSettings } | { ok: false; errors: SteeringConfigError[] };

/**
 * Steering settings from the environment. Every malformed value is a typed error, reported with its
 * key, and never a silent fallback. An unset key takes its default. A set key that is blank counts as
 * malformed, except the principal list, where blank means an empty list.
 */
export function loadSteeringSettings(env: Readonly<Record<string, string | undefined>>): SteeringConfigResult {
	const errors: SteeringConfigError[] = [];
	const enabled = booleanSetting(env, STEERING_ENABLED_ENV, false, errors);
	const allowlist = principalSetting(env, STEERING_PRINCIPALS_ENV, errors);
	const listedAgents = principalSetting(env, STEERING_AGENT_PRINCIPALS_ENV, errors);
	// ADR 0036: while anonymous steering is on, its reserved surface is an agent principal, so it authors under the agent rules
	// (annotate and redirect only) and never as a human. A malformed mode is refused at boot by the server's own config loader.
	const anonymous = steeringAnonymousMode(env[STEERING_ANONYMOUS_ENV]);
	const agentAllowlist = anonymous === null || anonymous === "off" || listedAgents.includes(ANONYMOUS_SURFACE) ? listedAgents : [...listedAgents, ANONYMOUS_SURFACE];
	const ratePerMin = integerSetting(env, STEERING_RATE_PER_MIN_ENV, DEFAULT_STEERING_RATE_PER_MIN, STEERING_RATE_BOUNDS, errors);

	if (errors.length > 0) return { ok: false, errors };
	return { ok: true, settings: { enabled, allowlist, agentAllowlist, ratePerMin } };
}

export interface SteeringExpirySettings {
	/** Milliseconds a directive may stay queued before it expires as `declined:timeout`. */
	ackTtlMs: number;
	/** Milliseconds between {@link SteeringInbox.expireStale} passes, for the process that owns the timer. */
	expirySweepMs: number;
}

export type SteeringExpiryConfigResult = { ok: true; settings: SteeringExpirySettings } | { ok: false; errors: SteeringConfigError[] };

/**
 * The acknowledgement deadline and the sweep interval, from the environment. Both are whole seconds in the
 * environment. A malformed or out-of-range value is a typed error naming its key, never a fallback; an unset key
 * takes its default. Separate from {@link loadSteeringSettings} so that loader's result is unchanged.
 */
export function loadSteeringExpirySettings(env: Readonly<Record<string, string | undefined>>): SteeringExpiryConfigResult {
	const errors: SteeringConfigError[] = [];
	const ttlS = integerSetting(env, STEERING_ACK_TTL_ENV, DEFAULT_STEERING_ACK_TTL_S, STEERING_ACK_TTL_BOUNDS_S, errors);
	const sweepS = integerSetting(env, STEERING_EXPIRY_SWEEP_ENV, DEFAULT_STEERING_EXPIRY_SWEEP_S, STEERING_EXPIRY_SWEEP_BOUNDS_S, errors);
	if (errors.length > 0) return { ok: false, errors };
	return { ok: true, settings: { ackTtlMs: ttlS * 1_000, expirySweepMs: sweepS * 1_000 } };
}

/**
 * Whether the steering tools are registered. They are when the switch is on, and also when it is malformed: a
 * malformed switch is answered by `misconfigured` results, never hidden as an absent tool. An unset or off switch
 * registers nothing, so the default install is unchanged.
 */
export function steeringToolsRegistered(env: Readonly<Record<string, string | undefined>>): boolean {
	const raw = env[STEERING_ENABLED_ENV];
	if (raw === undefined) return false;
	return FALSE_WORDS[raw.trim().toLowerCase()] !== true;
}

function booleanSetting(
	env: Readonly<Record<string, string | undefined>>,
	key: string,
	fallback: boolean,
	errors: SteeringConfigError[],
): boolean {
	const raw = env[key];
	if (raw === undefined) return fallback;
	const word = raw.trim().toLowerCase();
	if (TRUE_WORDS[word] === true) return true;
	if (FALSE_WORDS[word] === true) return false;
	errors.push({ key, reason: "not-boolean" });
	return fallback;
}

function principalSetting(
	env: Readonly<Record<string, string | undefined>>,
	key: string,
	errors: SteeringConfigError[],
): string[] {
	const raw = env[key];
	if (raw === undefined || raw.trim() === "") return [];
	const principals = new Set<string>();
	for (const entry of raw.split(",")) {
		const id = entry.trim();
		if (id === "") {
			errors.push({ key, reason: "empty-principal" });
		} else if (!PRINCIPAL_RE.test(id)) {
			errors.push({ key, reason: "invalid-principal" });
		} else {
			principals.add(id);
		}
	}
	return [...principals].sort(compareText);
}

function integerSetting(
	env: Readonly<Record<string, string | undefined>>,
	key: string,
	fallback: number,
	bounds: { min: number; max: number },
	errors: SteeringConfigError[],
): number {
	const raw = env[key];
	if (raw === undefined) return fallback;
	if (!/^[0-9]+$/.test(raw)) {
		errors.push({ key, reason: "not-integer" });
		return fallback;
	}
	const value = Number(raw);
	if (!Number.isSafeInteger(value) || value < bounds.min || value > bounds.max) {
		errors.push({ key, reason: "out-of-range", min: bounds.min, max: bounds.max });
		return fallback;
	}
	return value;
}

/** The code a conflicting append carries: the key holds a row with a different payload. */
const AUDIT_CONFLICT_CODE = "AUDIT_CONFLICT";

function recordFromStore(directive: SteeringDirective, queuedAtMs: number, ack: SteeringStoredAcknowledgement | null): SteeringRecord {
	if (ack === null) return { state: "queued", directive, queuedAtMs };
	const record: SteeringRecord = {
		state: "acknowledged",
		directive,
		queuedAtMs,
		acknowledgedAtMs: ack.atMs,
		outcome: ack.outcome,
		confirmed: ack.confirmed,
	};
	if (ack.reason != null) record.reason = ack.reason;
	if (ack.sessionMoved === true) record.sessionMoved = true;
	return record;
}

/** The directive id of an unvalidated restore entry, only when it is well formed; else null. Never an arbitrary value. A throwing accessor yields null, never a throw. */
function wellFormedDirectiveId(entry: unknown): string | null {
	try {
		if (typeof entry !== "object" || entry === null || !("directive" in entry)) return null;
		const directive = entry.directive;
		if (typeof directive !== "object" || directive === null || !("id" in directive)) return null;
		return typeof directive.id === "string" && DIRECTIVE_ID_RE.test(directive.id) ? directive.id : null;
	} catch {
		return null;
	}
}

/** The queue time of an unvalidated restore entry, only when it is a non-negative safe integer; else null. A throwing accessor yields null. */
function entryQueuedAtMs(entry: unknown): number | null {
	try {
		if (typeof entry !== "object" || entry === null || !("queuedAtMs" in entry)) return null;
		return Number.isSafeInteger(entry.queuedAtMs) && (entry.queuedAtMs as number) >= 0 ? (entry.queuedAtMs as number) : null;
	} catch {
		return null;
	}
}

/**
 * The cursor of the last entry in returned order that names a cursor (a well-formed id and a non-negative
 * integer creation time), or null when no such entry advances past `previous`. Queue time is deliberately
 * not required: it is not part of the `(createdAtMs, id)` cursor order, so a negative/missing `queuedAtMs`
 * row (which the restore filter rightly never offers) must still let the walk advance past it instead of
 * stalling the whole head page. It is the last such entry, never the maximum over the page: starting the
 * next page after the maximum would skip rows the sink ordered after this page's last row but before the
 * maximum, which were in neither page. The last-entry cursor can only re-read rows an unordered sink placed
 * earlier in the page. That holds only for a sink that honoured `previous`: if any cursor-valid entry is
 * at or before `previous`, the sink demonstrably ignored the cursor, so the gap between `previous` and the
 * last entry may hide omitted rows — advancing would skip them silently, so null (stall-and-restart,
 * reported) is returned instead. A sink that returns a purely disjoint page ahead of `previous` with no
 * re-offered row is indistinguishable from a compliant one; the port contract forbids it.
 */
function cursorAfter(entries: readonly unknown[], previous: SteeringOpenReadCursor | null): SteeringOpenReadCursor | null {
	let last: SteeringOpenReadCursor | null = null;
	for (const entry of entries) {
		try {
			const directiveId = wellFormedDirectiveId(entry);
			if (directiveId === null || typeof entry !== "object" || entry === null || !("directive" in entry)) continue;
			const { directive } = entry;
			if (typeof directive !== "object" || directive === null || !("createdAtMs" in directive)) continue;
			const { createdAtMs } = directive;
			if (typeof createdAtMs !== "number" || !Number.isSafeInteger(createdAtMs) || createdAtMs < 0) continue;
			const cursor = { createdAtMs, directiveId };
			if (previous !== null && (cursor.createdAtMs < previous.createdAtMs || (cursor.createdAtMs === previous.createdAtMs && cursor.directiveId <= previous.directiveId))) return null;
			last = cursor;
		} catch {
			continue;
		}
	}
	if (last !== null && previous !== null && (last.createdAtMs < previous.createdAtMs || (last.createdAtMs === previous.createdAtMs && last.directiveId <= previous.directiveId))) return null;
	return last;
}

function fail<T>(error: SteeringError): SteeringResult<T> {
	return { ok: false, error };
}

/** Field paths only. Issue messages can echo input values, and a body may hold a secret. */
function issuePaths(error: z.ZodError): string[] {
	return error.issues.map((issue) => issue.path.map(String).join(".") || "(root)");
}

function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

export function compareDirectives(a: SteeringDirective, b: SteeringDirective): number {
	return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.createdAtMs - b.createdAtMs || compareText(a.id, b.id);
}

/**
 * Records read back from the durable audit history, validated by the schema `restore` uses but loaded into no inbox: an entry
 * that fails it, or names an agent as author, is left out. The caller merges them with what the inbox holds. Never throws.
 */
export function steeringRecordsFromEntries(entries: readonly unknown[]): SteeringRecord[] {
	const records: SteeringRecord[] = [];
	for (const entry of entries) {
		const parsed = SteeringRestoreEntrySchema.safeParse(entry);
		if (!parsed.success || parsed.data.directive.author.kind === "agent") continue;
		records.push(recordFromStore(parsed.data.directive, parsed.data.queuedAtMs, parsed.data.acknowledgement ?? null));
	}
	return records;
}

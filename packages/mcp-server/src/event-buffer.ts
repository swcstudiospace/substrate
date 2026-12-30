/**
 * The ledger event buffer and dead-letter store (phase 76).
 *
 * A failed `agent_events` write used to return `stored: false` and nothing else. Now the event is parked
 * here, retried with exponential backoff (`outbox-file.ts`, the retain outbox's backoff and persistence),
 * and once its attempt budget is spent it is written to the dead-letter store together with its hash.
 * Nothing is dropped without a record: every event leaves this module either into the ledger or into the
 * dead-letter store, and each dead letter names its cause.
 *
 * Chain rule. An event's `prev` is the hash of its session's previous event, so a parked event can never
 * be overtaken by a later event of its session. While a session has a parked event, a new event of that
 * session is parked behind it with `prev` set to the parked tail's hash, and nothing for that session is
 * written directly. A parked event that exhausts its budget takes the session's later parked events with
 * it (`chain-blocked`): their `prev` names a row that will never exist. The session's next event then
 * chains from the ledger's own tip again. An overflow dead-letters only the event that did not fit: the
 * events parked before it are still valid, and the events after it chain onto them.
 *
 * Bounds. `SUBSTRATE_LEDGER_BUFFER_MAX` caps the parked events; a new event over the cap goes straight to
 * the dead-letter store with cause `overflow`. `SUBSTRATE_LEDGER_DEAD_LETTER_MAX` caps the dead letters;
 * over it the oldest record is evicted with a stderr line naming its id and hash, and the eviction count is
 * reported. Both paths are memory-only unless a file is configured, and `/healthz` says which.
 *
 * Unsealed events. A write refused because the chain tip, its sequence number or the append mode could not
 * be read is parked `unchained`: its `prev` is provisional. Delivery seals it (`rechain`) against the
 * ledger's tip before the first write, and every parked successor with it. One dead-lettered before that keeps
 * the mark, as does every event parked behind it, and a replay seals it onto the tip the ledger has then.
 *
 * Events are parked whole, payload included: a parked event has to be written, and a dead letter has to be
 * recoverable by an operator. Both were normalised and redacted before they got here.
 *
 * Transition ordering (GSPL Phase 1 U3). `applyTransition` gates transition events per graph: a
 * delivery whose idempotency key was already applied is a no-op that returns the first result, an
 * in-order seq (`last + 1`) applies and advances the graph, a seq past that is buffered (bounded by
 * this buffer's `max`, and only flagged once that cap is reached), and a seq already behind the
 * frontier is flagged as replayed. Neither gap nor replay is ever applied silently: `getGaps` is
 * the flag log.
 */
import type { SubstrateEvent } from "./types.ts";
import { eventHash, IDEMPOTENCY_KEY_PATTERN } from "./event.ts";
import { withSeq } from "./event-seq.ts";
import { OutboxFile, outboxBackoffMs } from "./outbox-file.ts";

export const DEFAULT_EVENT_BUFFER_MAX = 1_000;
export const DEFAULT_EVENT_BUFFER_MAX_ATTEMPTS = 10;
export const DEFAULT_DEAD_LETTER_MAX = 10_000;
/** How often the drain looks for due entries. The backoff, not this, sets each event's pace. */
export const EVENT_DRAIN_TICK_MS = 1_000;
const EVENT_BACKOFF = { base: 2_000, cap: 300_000 };
/** The longest failure reason kept on a parked or dead-lettered event: enough to read, never a whole error dump. */
const REASON_MAX = 300;
/** The longest `missing` list a gap record keeps: a gap of thousands of seqs is still one flag, not a wall of numbers. */
const GAP_MISSING_MAX = 100;
/** The longest flag log kept per graph. This is the audit trail of out-of-order and replayed deliveries, so it is bounded on its own: the pending-delivery cap (`max`) must never evict a flag, or a delivery would be dropped silently. */
const GAP_LOG_MAX = 1_000;

/** One parked event. The event is whole: `prev` and `hash` are the values it will be written with, unless it is `unchained`. */
export interface BufferedEvent {
	event: SubstrateEvent;
	/** Write attempts so far, the live one included; 0 for an event parked behind an earlier one that was never tried itself. */
	attempts: number;
	/** Epoch ms before which the drain leaves the entry alone. */
	next_at: number;
	last_reason: string;
	enqueued_at: number;
	/** Parked without a confirmed chain position: `rechain` seals it before its first write. */
	unchained?: true;
}

export type DeadLetterCause = "exhausted" | "overflow" | "chain-blocked" | "abandoned";

/** One event that never reached the ledger. `hash` is the event's own hash, so the record can be checked against the event it names. */
export interface DeadLetter {
	id: string;
	hash: string;
	session_id: string | null;
	cause: DeadLetterCause;
	attempts: number;
	last_reason: string;
	dead_at: number;
	event: SubstrateEvent;
	/** Never confirmed on its chain: a replay seals `event` onto the ledger's tip before writing it. */
	unchained?: true;
}

/**
 * What one delivery attempt answered. `delivered`: the row and its ingest record are in the ledger.
 * `held`: the ledger's breaker is open, so the attempt was not made and spends nothing. `transient`: a
 * failure that spends one attempt, with the redacted reason.
 */
export type EventDelivery = "delivered" | "held" | { transient: string } | { refused: string };

export type EnqueueOutcome = "buffered" | "dead-lettered";

export interface DeadLetterStoreOptions {
	path?: string | null;
	max?: number;
}

function isEventLike(value: unknown): value is SubstrateEvent {
	if (value === null || typeof value !== "object") return false;
	const row = value as Record<string, unknown>;
	return typeof row.id === "string" && typeof row.hash === "string" && (row.session_id === null || typeof row.session_id === "string");
}

/** Every cause a record can carry, so reads validate against the same set the buffer writes. */
export const DEAD_LETTER_CAUSES: readonly DeadLetterCause[] = ["exhausted", "overflow", "chain-blocked", "abandoned"];

function isBufferedEvent(value: unknown): value is BufferedEvent {
	if (value === null || typeof value !== "object") return false;
	const row = value as Record<string, unknown>;
	return (
		isEventLike(row.event) &&
		typeof row.attempts === "number" &&
		typeof row.next_at === "number" &&
		typeof row.last_reason === "string" &&
		typeof row.enqueued_at === "number"
	);
}

function isDeadLetter(value: unknown): value is DeadLetter {
	if (value === null || typeof value !== "object") return false;
	const row = value as Record<string, unknown>;
	return (
		typeof row.id === "string" &&
		typeof row.hash === "string" &&
		(row.session_id === null || typeof row.session_id === "string") &&
		typeof row.cause === "string" &&
		(DEAD_LETTER_CAUSES as readonly string[]).includes(row.cause) &&
		typeof row.attempts === "number" &&
		typeof row.last_reason === "string" &&
		typeof row.dead_at === "number" &&
		isEventLike(row.event)
	);
}

function deadLetterOf(entry: BufferedEvent, cause: DeadLetterCause, at: number): DeadLetter {
	return {
		id: entry.event.id,
		hash: entry.event.hash,
		session_id: entry.event.session_id,
		cause,
		attempts: entry.attempts,
		last_reason: entry.last_reason,
		dead_at: at,
		event: entry.event,
		...(entry.unchained ? { unchained: true as const } : {}),
	};
}

/** Give `event` its chain position: `prev`, the sequence number when given, and the hash those two make. */
export function sealOnto(event: SubstrateEvent, prev: string | null, seq?: number): void {
	event.prev = prev;
	if (seq !== undefined) event.payload = withSeq(event.payload, seq);
	const { hash: _stale, ...unhashed } = event;
	event.hash = eventHash(unhashed);
}

/**
 * The dead-letter store: records of events that never reached the ledger. Keyed by event id, which is
 * unique because an event is parked, and so dead-lettered, at most once. Replay is an operator act, never
 * automatic: `events_dead_letter_list` reads the records and `events_dead_letter_replay` re-appends one
 * through the same delivery path as a parked event, then removes it here on success. A failed replay
 * re-parks the record with the new error (service `replayDeadLetter`).
 */
export class DeadLetterStore {
	private readonly file: OutboxFile<DeadLetter> | null;
	readonly max: number;
	/** Insertion order: the oldest record first. */
	private readonly records = new Map<string, DeadLetter>();
	private evictions = 0;

	constructor(options: DeadLetterStoreOptions = {}) {
		const path = options.path ?? null;
		this.max = Math.max(1, options.max ?? DEFAULT_DEAD_LETTER_MAX);
		this.file = path === null ? null : new OutboxFile<DeadLetter>({ path, label: "dead-letter store", isEntry: isDeadLetter, keyOf: (record) => record.id });
		const read = this.file?.read();
		if (read) for (const record of read.entries) this.records.set(record.id, record);
		while (this.records.size > this.max) this.evictOldest();
		if (read && this.evictions > 0) this.file?.rewrite(() => this.records.values());
	}

	/** Store one record. Over the bound the oldest is evicted, and the eviction is written to stderr with its id and hash. */
	add(record: DeadLetter): void {
		this.records.delete(record.id);
		this.records.set(record.id, record);
		let evicted = false;
		while (this.records.size > this.max) {
			this.evictOldest();
			evicted = true;
		}
		if (evicted) this.file?.rewrite(() => this.records.values());
		else this.file?.append(record, () => this.records.values());
	}

	depth(): number {
		return this.records.size;
	}

	/** Records dropped because the store was full. Each one was named on stderr when it went. */
	evicted(): number {
		return this.evictions;
	}

	/** True while every record is on disk; always false for the memory-only store. */
	get durable(): boolean {
		return this.file?.durable ?? false;
	}

	list(): DeadLetter[] {
		return [...this.records.values()];
	}

	/** One record by event id, for an operator replay; undefined when it is not parked. */
	get(id: string): DeadLetter | undefined {
		return this.records.get(id);
	}

	/**
	 * Take one record out, after its event landed in the ledger. Persists the removal, so an operator list
	 * after a restart does not resurrect it. False when the id was not parked.
	 */
	remove(id: string): boolean {
		if (!this.records.delete(id)) return false;
		this.file?.rewrite(() => this.records.values());
		return true;
	}

	private evictOldest(): void {
		const oldest = this.records.values().next().value;
		if (oldest === undefined) return;
		this.records.delete(oldest.id);
		this.evictions += 1;
		process.stderr.write(`[substrate] dead-letter store full (${this.max}): evicted ${oldest.id} (hash ${oldest.hash}, cause ${oldest.cause})\n`);
	}
}

/** Why a transition was not applied. `gap`: its seq jumped past the expected one, so seqs are missing. `replayed_seq`: its seq was already applied under another key. */
export type GapKind = "gap" | "replayed_seq";

/**
 * One ordering flag. `afterSeq` is the graph's last-applied seq when the delivery arrived; `missing`
 * is the seqs between it and `receivedSeq` (capped at `GAP_MISSING_MAX`, with `truncated` set when
 * more were owed), empty for a replay, where nothing is missing — the seq is simply already applied.
 */
export interface GapRecord {
	graphId: string;
	kind: GapKind;
	afterSeq: number;
	receivedSeq: number;
	missing: number[];
	truncated: boolean;
}

/**
 * What `applyTransition` answered. `applied`: the effect ran with this result. `duplicate`: the
 * idempotency key was already applied for the graph, the effect did not run again, and this is the
 * first result. `gapped` and `replayed`: the delivery was not applied and `gap` names why.
 */
export type TransitionApplyResult<T> =
	| { status: "applied"; result: T }
	| { status: "duplicate"; result: T }
	| { status: "gapped"; gap: GapRecord }
	| { status: "replayed"; gap: GapRecord };

export interface EventBufferOptions {
	/** JSONL file; null keeps the parked events in memory. */
	path?: string | null;
	max?: number;
	maxAttempts?: number;
	deadLetters: DeadLetterStore;
	now?: () => number;
	/** Uniform [0, 1); injected so the backoff schedule is testable. */
	random?: () => number;
}

export interface EventBufferStats {
	pending: number;
	max: number;
	/** ISO instant of the oldest parked event; null when empty. */
	oldestAt: string | null;
	durable: boolean;
}

export class EventBuffer {
	private readonly file: OutboxFile<BufferedEvent> | null;
	private readonly max: number;
	private readonly maxAttempts: number;
	private readonly now: () => number;
	private readonly random: () => number;
	private readonly deadLetters: DeadLetterStore;
	/** Insertion order is age order: the first key is the oldest parked event. Keyed by event id. */
	private readonly entries = new Map<string, BufferedEvent>();
	/**
	 * Per session: the hash of its newest parked event, whether that event is `unchained`, and how many of its events are parked. Removal is
	 * always of a session's oldest event, or of all of them, so the tail is unchanged until the count
	 * reaches zero.
	 */
	private readonly tails = new Map<string, { hash: string; count: number; unchained: boolean }>();
	private draining: Promise<void> | null = null;
	/** Transition ordering: per graph, the last-applied seq and the results of the keys that applied. */
	private readonly lastSeq = new Map<string, number>();
	private readonly appliedKeys = new Map<string, Map<string, unknown>>();
	/** Deliveries past the frontier, kept until the seqs before them land. Bounded by `max` with the parked events. */
	private readonly pendingTransitions = new Map<string, Map<number, { key: string; apply: () => unknown }>>();
	private pendingTransitionCount = 0;
	private readonly gapsByGraph = new Map<string, GapRecord[]>();

	constructor(options: EventBufferOptions) {
		const path = options.path ?? null;
		this.file = path === null ? null : new OutboxFile<BufferedEvent>({ path, label: "event buffer", isEntry: isBufferedEvent, keyOf: (entry) => entry.event.id });
		this.max = Math.max(1, options.max ?? DEFAULT_EVENT_BUFFER_MAX);
		this.maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_EVENT_BUFFER_MAX_ATTEMPTS);
		this.now = options.now ?? Date.now;
		this.random = options.random ?? Math.random;
		this.deadLetters = options.deadLetters;
		// Hydrated without re-bounding: a lower bound applies to new events only, so no parked event is
		// dropped at boot and every chain stays whole.
		const read = this.file?.read();
		if (read) {
			for (const entry of read.entries) this.park(entry);
			this.file?.rewrite(() => this.entries.values());
		}
	}

	/** True only while every parked event is on disk; always false for the memory-only buffer. */
	get durable(): boolean {
		return this.file?.durable ?? false;
	}

	size(): number {
		return this.entries.size;
	}

	/** The hash a new event of this session must chain onto while the session has parked events; null when it has none. */
	tipOf(sessionId: string): string | null {
		return this.tails.get(sessionId)?.hash ?? null;
	}

	/** A parked event that `match` accepts, for a replay of a keyed event whose first attempt is still parked. */
	find(match: (event: SubstrateEvent) => boolean): SubstrateEvent | null {
		for (const entry of this.entries.values()) if (match(entry.event)) return entry.event;
		return null;
	}

	stats(): EventBufferStats {
		let oldest: number | null = null;
		for (const entry of this.entries.values()) if (oldest === null || entry.enqueued_at < oldest) oldest = entry.enqueued_at;
		return {
			pending: this.entries.size,
			max: this.max,
			oldestAt: oldest === null ? null : new Date(oldest).toISOString(),
			durable: this.durable,
		};
	}
	/** The graph's last-applied seq; 0 for a graph nothing has applied to yet, so seq 1 is its first in-order delivery. */
	lastSeqOf(graphId: string): number {
		return this.lastSeq.get(graphId) ?? 0;
	}

	/**
	 * The ordering flags for one graph, oldest first. Copies: the caller can hold or mutate the result
	 * without touching the log. Empty for a graph whose deliveries have all been in order.
	 */
	getGaps(graphId: string): GapRecord[] {
		return (this.gapsByGraph.get(graphId) ?? []).map((gap) => ({ ...gap, missing: [...gap.missing] }));
	}

	/**
	 * Deliver one transition to a graph, honouring its ordering. A key already applied for the graph
	 * returns the first result without running `apply` again (duplicate delivery). `apply` runs only
	 * for the next seq (`lastSeqOf(graphId) + 1`), which then advances the frontier and applies any
	 * buffered successors in order. A seq past the frontier is buffered when the buffer has room and
	 * flagged in `getGaps` either way; a seq at or below the frontier under a new key is flagged as
	 * replayed. A key that does not match the ledger's idempotency pattern is refused, as ingest
	 * refuses it. If `apply` throws, nothing is recorded and the delivery can be retried under its
	 * same key.
	 */
	applyTransition<T>(graphId: string, seq: number, idempotencyKey: string, apply: () => T): TransitionApplyResult<T> {
		if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) throw new TypeError("idempotency_key must be 8-128 characters from A-Z a-z 0-9 . _ : -");
		const applied = this.appliedKeys.get(graphId);
		if (applied?.has(idempotencyKey)) return { status: "duplicate", result: applied.get(idempotencyKey) as T };
		const last = this.lastSeqOf(graphId);
		if (seq === last + 1) {
			const result = apply();
			this.recordApplied(graphId, idempotencyKey, seq, result);
			this.drainPendingTransitions(graphId);
			return { status: "applied", result };
		}
		if (seq > last + 1) {
			const missing: number[] = [];
			for (let next = last + 1; next < seq && missing.length < GAP_MISSING_MAX; next += 1) missing.push(next);
			const gap: GapRecord = { graphId, kind: "gap", afterSeq: last, receivedSeq: seq, missing, truncated: seq - last - 1 > GAP_MISSING_MAX };
			this.flagGap(gap);
			this.bufferPendingTransition(graphId, seq, idempotencyKey, apply);
			return { status: "gapped", gap };
		}
		const gap: GapRecord = { graphId, kind: "replayed_seq", afterSeq: last, receivedSeq: seq, missing: [], truncated: false };
		this.flagGap(gap);
		return { status: "replayed", gap };
	}

	private recordApplied(graphId: string, key: string, seq: number, result: unknown): void {
		let applied = this.appliedKeys.get(graphId);
		if (applied === undefined) {
			applied = new Map();
			this.appliedKeys.set(graphId, applied);
		}
		applied.set(key, result);
		this.lastSeq.set(graphId, seq);
	}

	private flagGap(gap: GapRecord): void {
		let gaps = this.gapsByGraph.get(gap.graphId);
		if (gaps === undefined) {
			gaps = [];
			this.gapsByGraph.set(gap.graphId, gaps);
		}
		gaps.push(gap);
		// The flag log's own cap: the pending-delivery cap (`max`) bounds kept deliveries, never flags.
		while (gaps.length > GAP_LOG_MAX) gaps.shift();
	}

	private bufferPendingTransition(graphId: string, seq: number, key: string, apply: () => unknown): void {
		let bySeq = this.pendingTransitions.get(graphId);
		if (bySeq === undefined) {
			bySeq = new Map();
			this.pendingTransitions.set(graphId, bySeq);
		}
		if (bySeq.has(seq)) return;
		// On cap pressure the delivery stays flagged in `getGaps` and is not kept: prefer the flag
		// over a second, unbounded buffer.
		if (this.pendingTransitionCount >= this.max) return;
		bySeq.set(seq, { key, apply });
		this.pendingTransitionCount += 1;
	}

	/** Apply buffered successors whose seq is now the frontier, in order. A throw leaves that entry pending. */
	private drainPendingTransitions(graphId: string): void {
		const bySeq = this.pendingTransitions.get(graphId);
		if (bySeq === undefined) return;
		let last = this.lastSeqOf(graphId);
		for (;;) {
			const entry = bySeq.get(last + 1);
			if (entry === undefined) break;
			const result = entry.apply();
			bySeq.delete(last + 1);
			this.pendingTransitionCount -= 1;
			this.recordApplied(graphId, entry.key, last + 1, result);
			last += 1;
		}
		if (bySeq.size === 0) this.pendingTransitions.delete(graphId);
	}

	/**
	 * Park one event. `attempted` is true for the write that just failed, which spends the first attempt; a
	 * false event was parked behind an earlier one of its session and was never tried. Over the bound, or
	 * when the attempt ceiling is already reached, the event goes to the dead-letter store instead, with no
	 * effect on the events parked before it. An event behind an unchained one is unchained too: its `prev` names a
	 * hash that sealing will change.
	 */
	enqueue(event: SubstrateEvent, reason: string, attempted: boolean, unchained = false): EnqueueOutcome {
		const at = this.now();
		const entry: BufferedEvent = {
			event,
			attempts: attempted ? 1 : 0,
			next_at: attempted ? at + outboxBackoffMs(0, EVENT_BACKOFF, this.random) : at,
			last_reason: reason.slice(0, REASON_MAX),
			enqueued_at: at,
			...(unchained || (event.session_id !== null && this.tails.get(event.session_id)?.unchained) ? { unchained: true as const } : {}),
		};
		if (this.entries.size >= this.max) {
			this.deadLetters.add(deadLetterOf(entry, "overflow", at));
			return "dead-lettered";
		}
		if (entry.attempts >= this.maxAttempts) {
			this.deadLetters.add(deadLetterOf(entry, "exhausted", at));
			return "dead-lettered";
		}
		this.park(entry);
		this.file?.append(entry, () => this.entries.values());
		return "buffered";
	}

	isUnchained(id: string): boolean {
		return this.entries.get(id)?.unchained === true;
	}

	/**
	 * Seal parked event `id` and its session's later parked events onto `tip`, in insertion order: each gets its
	 * predecessor's hash as `prev`, the next number from `seqFrom` when given, and a recomputed hash. The events are
	 * changed in place (a running drain holds them) and the file is rewritten. Returns the sealed event `id`, or null
	 * when it is not parked or has no session.
	 */
	rechain(id: string, tip: string | null, seqFrom?: number): SubstrateEvent | null {
		const head = this.entries.get(id);
		const sessionId = head?.event.session_id;
		if (head === undefined || sessionId === undefined || sessionId === null) return null;
		let prev = tip;
		let seq = seqFrom;
		let reached = false;
		for (const entry of this.entries.values()) {
			if (entry === head) reached = true;
			if (!reached || entry.event.session_id !== sessionId) continue;
			sealOnto(entry.event, prev, seq === undefined ? undefined : seq++);
			prev = entry.event.hash;
			delete entry.unchained;
		}
		const tail = this.tails.get(sessionId);
		if (tail !== undefined && prev !== null) {
			tail.hash = prev;
			tail.unchained = false;
		}
		this.file?.rewrite(() => this.entries.values());
		return head.event;
	}

	/**
	 * Retry due entries, one delivery at a time, in age order. Overlapping calls share one pass. `all`
	 * ignores the schedule (shutdown). A session with an entry that is not due, or that failed in this pass,
	 * is left alone for the rest of the pass, so a session's events are never delivered out of order.
	 */
	drain(deliver: (event: SubstrateEvent) => Promise<EventDelivery>, options: { all?: boolean } = {}): Promise<void> {
		if (this.draining !== null) return this.draining;
		this.draining = this.runDrain(deliver, options.all === true, null).finally(() => {
			this.draining = null;
		});
		return this.draining;
	}

	/**
	 * The write path's settle (phase 76 chain rule): one delivery attempt for each parked event of one session, in chain order,
	 * before a write chains onto them. The schedule is not consulted: the write cannot chain past those events, so each gets its
	 * attempt now. The first event that does not land blocks the rest of the session, so one call spends at most one failing
	 * attempt per session. A pass already running is awaited first, so one event is never delivered by two passes at once.
	 */
	async drainSession(sessionId: string, deliver: (event: SubstrateEvent) => Promise<EventDelivery>): Promise<void> {
		while (this.draining !== null) await this.draining;
		this.draining = this.runDrain(deliver, true, sessionId).finally(() => {
			this.draining = null;
		});
		return this.draining;
	}

	/** Shutdown of a memory-only buffer: every parked event goes to the dead-letter store as `abandoned`, so none vanishes with the process. */
	abandonAll(): number {
		const at = this.now();
		const dropped = [...this.entries.values()];
		this.entries.clear();
		this.tails.clear();
		for (const entry of dropped) this.deadLetters.add(deadLetterOf(entry, "abandoned", at));
		this.file?.rewrite(() => this.entries.values());
		return dropped.length;
	}

	private async runDrain(deliver: (event: SubstrateEvent) => Promise<EventDelivery>, all: boolean, only: string | null): Promise<void> {
		let changed = false;
		const blocked = new Set<string>();
		for (const entry of [...this.entries.values()]) {
			// Dead-lettered with its session, or abandoned, since the pass began: not ours anymore.
			if (this.entries.get(entry.event.id) !== entry) continue;
			const session = entry.event.session_id;
			if (only !== null && session !== only) continue;
			if (session !== null && blocked.has(session)) continue;
			if (!all && entry.next_at > this.now()) {
				if (session !== null) blocked.add(session);
				continue;
			}
			const outcome = await deliver(entry.event);
			if (this.entries.get(entry.event.id) !== entry) continue;
			if (outcome === "delivered") {
				this.remove(entry);
				changed = true;
				continue;
			}
			if (outcome === "held") {
				// The ledger's breaker is open: the rest would be refused the same way, and no attempt is spent.
				break;
			}
			if ("refused" in outcome) {
				// Deterministic refusal (e.g. the continuum gate): retrying the same event can never succeed, so it
				// dead-letters now instead of spending its whole budget in a retry loop.
				changed = true;
				entry.last_reason = outcome.refused.slice(0, REASON_MAX);
				this.remove(entry);
				this.deadLetters.add(deadLetterOf(entry, "exhausted", this.now()));
				if (session !== null) this.deadLetterSession(session);
				continue;
			}
			changed = true;
			entry.attempts += 1;
			entry.last_reason = outcome.transient;
			if (session !== null) blocked.add(session);
			if (entry.attempts >= this.maxAttempts) {
				this.remove(entry);
				this.deadLetters.add(deadLetterOf(entry, "exhausted", this.now()));
				// Every parked event after this one in its session chains onto the row that will not exist.
				if (session !== null) this.deadLetterSession(session);
				continue;
			}
			entry.next_at = this.now() + outboxBackoffMs(entry.attempts - 1, EVENT_BACKOFF, this.random);
		}
		if (changed) this.file?.rewrite(() => this.entries.values());
	}

	/** Every event still parked for one session, all of them successors of the event that just exhausted. */
	private deadLetterSession(sessionId: string): void {
		const at = this.now();
		for (const entry of [...this.entries.values()]) {
			if (entry.event.session_id !== sessionId) continue;
			this.remove(entry);
			this.deadLetters.add(deadLetterOf(entry, "chain-blocked", at));
		}
	}

	private park(entry: BufferedEvent): void {
		this.entries.set(entry.event.id, entry);
		const sessionId = entry.event.session_id;
		if (sessionId === null) return;
		const tail = this.tails.get(sessionId);
		this.tails.set(sessionId, { hash: entry.event.hash, count: (tail?.count ?? 0) + 1, unchained: entry.unchained === true });
	}

	private remove(entry: BufferedEvent): void {
		this.entries.delete(entry.event.id);
		const sessionId = entry.event.session_id;
		if (sessionId === null) return;
		const tail = this.tails.get(sessionId);
		if (tail === undefined) return;
		if (tail.count <= 1) this.tails.delete(sessionId);
		else tail.count -= 1;
	}
}

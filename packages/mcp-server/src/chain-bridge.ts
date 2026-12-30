/**
 * Testnet chain event bridge — pure logic (W3 Unit B, resource uplift).
 *
 * The bridge lifts two sources that today exist only as logs onto the
 * estate JetStream plane (stream CONTINUUM_MACHINES, subjects
 * `continuum.chain.*`):
 *
 *   - the SOON testnet node's slot, polled from its loopback RPC front;
 *   - Solana devnet anchor signatures, parsed out of the
 *     substrate-anchor journal. The bridge CONSUMES the journal only:
 *     the `[anchor] NATS unreachable` defect in anchor-run.ts belongs to
 *     the substrate lane and is not touched here.
 *
 * Ordering claim is per-chain only: SOON slot events are emitted in the
 * order the RPC reports them, and no cross-chain ordering is implied.
 * Every publish carries a JetStream dedupe key (`Nats-Msg-Id`), so
 * re-emission after a restart is safe by construction.
 */

export const SUBJECT_SOON_SLOT = "continuum.chain.soon.slot";
export const SUBJECT_DEVNET_ANCHOR = "continuum.chain.devnet.anchor";
export const SUBJECT_HEALTH = "continuum.chain.health";
export const SUBJECT_HEARTBEAT = "continuum.chain.bridge.heartbeat";

export const SOON_POLL_MS = 10_000;
export const SOON_EMIT_MIN_MS = 30_000;
export const SOON_STALL_MS = 120_000;
export const HEARTBEAT_MS = 60_000;

export interface AnchorEvent {
	hour: string;
	signature: string;
}

const ANCHOR_LINE = /^\[anchor\] (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) anchored ([1-9A-HJ-NP-Za-km-z]{32,128})$/;

/** The signature shape `parseAnchorLine` accepts: base58, 32-128 chars. Persisted signatures are held to it on restore (F-52). */
const SIGNATURE_RE = /^[1-9A-HJ-NP-Za-km-z]{32,128}$/;

/**
 * The publisher's wire-safety contract (chain-bridge-publisher.ts,
 * F-8): printable non-space ASCII only. A persisted dedupe key outside
 * it can never publish — the publisher refuses the frame — so on
 * restore such an entry is dropped, not carried (F-53).
 */
const WIRE_SAFE_RE = /^[\x21-\x7e]+$/;

/** Cap on the persisted pending-health queue (F-54): transitions beyond it supersede the oldest. */
export const MAX_PENDING_HEALTH = 32;

/** Cap on anchors held behind a failed anchor, matching the restore cap in parseBridgeState (F-55). */
export const MAX_HELD_ANCHORS = 256;

/**
 * Largest slot advance one successful read may record (F-62). SOON
 * advances ~2.5 slots/s, so 10M slots is ~46 days of chain time — far
 * beyond any real bridge outage — while a spoofed read returning a
 * value near Number.MAX_SAFE_INTEGER can no longer poison the
 * persisted tracker into a permanent stall.
 */
export const MAX_SLOT_ADVANCE = 10_000_000;

/**
 * Parses one substrate-anchor journal line (`-o cat` form). Returns null
 * for everything else: `[anchor-evm]` lines (EXPChain, out of scope),
 * the `NATS unreachable` notice, `nothing to anchor`, and systemd noise.
 */
export function parseAnchorLine(line: string): AnchorEvent | null {
	const match = ANCHOR_LINE.exec(line.trim());
	if (!match) return null;
	const hour = match[1];
	const signature = match[2];
	if (hour === undefined || signature === undefined) return null;
	return { hour, signature };
}

export function soonSlotDedupeKey(slot: number): string {
	return `soon:slot:${slot}`;
}

export function anchorDedupeKey(signature: string): string {
	return signature;
}

export function isoZ(nowMs: number): string {
	return new Date(nowMs).toISOString();
}

export function buildSlotPayload(slot: number, nowMs: number): Record<string, unknown> {
	return { ts: isoZ(nowMs), type: "chain.soon.slot", chain: "soon", slot };
}

export function buildAnchorPayload(event: AnchorEvent, nowMs: number): Record<string, unknown> {
	return {
		ts: isoZ(nowMs),
		type: "chain.devnet.anchor",
		chain: "solana-devnet",
		signature: event.signature,
		hour: event.hour,
	};
}

export function buildHealthPayload(state: "up" | "down", reason: string | null, nowMs: number): Record<string, unknown> {
	const payload: Record<string, unknown> = { ts: isoZ(nowMs), type: "chain.health", chain: "soon", state };
	if (reason !== null) payload.reason = reason;
	return payload;
}

export function buildHeartbeatPayload(nowMs: number): Record<string, unknown> {
	return { ts: isoZ(nowMs), type: "chain.bridge.heartbeat", service: "chain-bridge" };
}

/** True when at least `minMs` has passed since the last slot emission (or none has happened). */
export function shouldEmitSlot(lastEmitMs: number | null, nowMs: number, minMs: number = SOON_EMIT_MIN_MS): boolean {
	return lastEmitMs === null || nowMs - lastEmitMs >= minMs;
}

export interface HealthTransition {
	state: "up" | "down";
	reason: string | null;
}

/** A health transition consumed by the tracker but not yet acked by the plane. Persisted so a restart retries it with the original dedupe key. */
export interface PendingHealthTransition {
	state: "up" | "down";
	reason: string | null;
	dedupeKey: string;
	/**
	 * When the transition happened. The flushed payload carries this
	 * stamp, not the flush time: a transition retried minutes later
	 * must not masquerade as a fresh episode (F-16). Optional for
	 * state files written before the field existed.
	 */
	transitionMs?: number;
}

/** Persistable snapshot of SoonHealthTracker episode/advance state. */
export interface SoonHealthSnapshot {
	state: "up" | "down";
	downKind: "failure" | "stall" | null;
	lastSlot: number | null;
	lastAdvanceMs: number | null;
}

export function emptySoonHealthSnapshot(): SoonHealthSnapshot {
	return { state: "up", downKind: null, lastSlot: null, lastAdvanceMs: null };
}

/**
 * Dead-man health tracker for the SOON RPC path. Emits a `down`
 * transition once per episode (RPC failure, or a slot that has not
 * advanced for `stallMs`) and an `up` transition on the first good
 * slot after an episode. Repeated failures inside one episode are
 * silent, so the plane sees episodes, not noise.
 */
export class SoonHealthTracker {
	readonly stallMs: number;
	private state: "up" | "down" = "up";
	private downKind: "failure" | "stall" | null = null;
	private lastSlot: number | null = null;
	private lastAdvanceMs: number | null = null;

	constructor(stallMs: number = SOON_STALL_MS) {
		this.stallMs = stallMs;
	}

	get isDown(): boolean {
		return this.state === "down";
	}

	snapshot(): SoonHealthSnapshot {
		return { state: this.state, downKind: this.downKind, lastSlot: this.lastSlot, lastAdvanceMs: this.lastAdvanceMs };
	}

	/** Restores a persisted snapshot after a restart, tolerantly. A restored down episode suppresses a duplicate down and lets the first good slot emit the recovery up. */
	restore(snapshot: Partial<SoonHealthSnapshot> | null | undefined): void {
		if (!snapshot) return;
		this.state = snapshot.state === "down" ? "down" : "up";
		this.downKind =
			this.state === "down" ? (snapshot.downKind === "stall" ? "stall" : "failure") : null;
		this.lastSlot = typeof snapshot.lastSlot === "number" ? snapshot.lastSlot : null;
		this.lastAdvanceMs = typeof snapshot.lastAdvanceMs === "number" ? snapshot.lastAdvanceMs : null;
	}

	/** A slot was read successfully. Returns the recovery transition, if any. */
	observeSlot(slot: number, nowMs: number): HealthTransition | null {
		// An advance is only believable within MAX_SLOT_ADVANCE of the
		// last accepted slot (F-62): a spoofed or corrupt read far ahead
		// of the chain must not move the tracker, or every later real
		// slot reads as a regression and the stall detector is poisoned
		// until the state file is repaired by hand. A regressed read
		// likewise never moves the tracker backwards (F-39).
		const plausible = this.lastSlot === null || slot - this.lastSlot <= MAX_SLOT_ADVANCE;
		const advanced = plausible && (this.lastSlot === null || slot > this.lastSlot);
		if (advanced) {
			this.lastSlot = slot;
			this.lastAdvanceMs = nowMs;
		}
		if (this.state === "down") {
			// A stall episode only ends when the slot actually advances;
			// a failure episode ends on any successful read — unless the
			// slot is unchanged and already stale, in which case the
			// failure episode transitions directly to a stall episode
			// (no spurious up that tick() would immediately re-down).
			if (this.downKind === "stall" && !advanced) return null;
			if (!advanced && this.lastAdvanceMs !== null && nowMs - this.lastAdvanceMs > this.stallMs) {
				this.downKind = "stall";
				return null;
			}
			this.state = "up";
			this.downKind = null;
			return { state: "up", reason: null };
		}
		return null;
	}

	/** The RPC could not be read at all. Returns the down transition, once per episode. */
	observeFailure(reason: string): HealthTransition | null {
		if (this.state === "down") return null;
		this.state = "down";
		this.downKind = "failure";
		return { state: "down", reason };
	}

	/** Periodic check for a stalled (reachable but not advancing) chain. */
	tick(nowMs: number): HealthTransition | null {
		if (this.state === "down") return null;
		if (this.lastAdvanceMs === null) return null;
		if (nowMs - this.lastAdvanceMs > this.stallMs) {
			this.state = "down";
			this.downKind = "stall";
			return { state: "down", reason: `slot not advancing for >${Math.round(this.stallMs / 1000)}s` };
		}
		return null;
	}
}

/**
 * Journal `--since` bound for a scan. Normally today's UTC start, but
 * when an anchor publish has failed, its (possibly pre-midnight) day is
 * used instead so every rescan still includes the failed signature and
 * retries it rather than excluding it forever past UTC midnight.
 */
export function journalScanSince(nowMs: number, failedHour: string | null): string {
	const today = new Date(nowMs).toISOString().slice(0, 10);
	const failedDay = failedHour !== null ? failedHour.slice(0, 10) : null;
	const day = failedDay !== null && /^\d{4}-\d{2}-\d{2}$/.test(failedDay) && failedDay <= today ? failedDay : today;
	return `${day} 00:00:00 UTC`;
}

/** The bridge's persisted cursor: enough for a restart to resume without re-emitting knowingly. */
export interface BridgeState {
	lastAnchorSignature: string | null;
	lastAnchorHour: string | null;
	anchorsEmitted: number;
	lastSoonSlotEmitted: number | null;
	updatedAt: string | null;
	/** Earliest anchor whose publish failed; retried until it succeeds. Persisted so a restart past midnight still retries it. */
	failedAnchor: AnchorEvent | null;
	/** SOON health episode + last-slot/advance tracking. */
	health: SoonHealthSnapshot;
	/** Health transitions not yet acked by the plane. */
	pendingHealth: PendingHealthTransition[];
	lastSlotEmitMs: number | null;
	/**
	 * Anchors held behind the failed anchor. In-memory holding alone
	 * lost them on a crash when their journal day rotated away before
	 * the restart (F-28); persisted, a restart restores the hold and
	 * flushes it when the block clears. Optional: absent means none.
	 */
	heldAnchors?: AnchorEvent[];
}

export function emptyBridgeState(): BridgeState {
	return {
		lastAnchorSignature: null,
		lastAnchorHour: null,
		anchorsEmitted: 0,
		lastSoonSlotEmitted: null,
		updatedAt: null,
		failedAnchor: null,
		health: emptySoonHealthSnapshot(),
		pendingHealth: [],
		lastSlotEmitMs: null,
	};
}

/** Clock-skew allowance for persisted timestamps: a stamp further into the future than this is corrupt, not early. */
const STATE_FUTURE_SKEW_MS = 60_000;

function saneCount(value: unknown): number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function saneSlot(value: unknown): number | null {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function saneTimestamp(value: unknown, nowMs: number): number | null {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= nowMs + STATE_FUTURE_SKEW_MS ? value : null;
}

/**
 * Tolerant state parse: a corrupt or partial state file degrades to
 * the empty state (dedupe keys keep re-emission safe). Numeric fields
 * are sanity-bounded (F-19): a corrupt `lastSlotEmitMs` far in the
 * future would otherwise suppress slot emission until wall-clock
 * catches up, and a fractional/negative counter or slot is not a
 * value the bridge could have written.
 */
export function parseBridgeState(raw: string, nowMs: number = Date.now()): BridgeState {
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null) return emptyBridgeState();
		const row = parsed as Record<string, unknown>;
		const state = emptyBridgeState();
		const failed = row.failedAnchor as Record<string, unknown> | null;
		if (
			failed !== null &&
			typeof failed === "object" &&
			typeof failed.hour === "string" &&
			typeof failed.signature === "string" &&
			SIGNATURE_RE.test(failed.signature)
		) {
			state.failedAnchor = { hour: failed.hour, signature: failed.signature };
		}
		if (typeof row.health === "object" && row.health !== null) {
			const health = new SoonHealthTracker();
			health.restore(row.health as Partial<SoonHealthSnapshot>);
			const snap = health.snapshot();
			// The same sanity bounds on the tracker snapshot: a corrupt
			// future lastAdvanceMs would stop the stall check from ever
			// firing; an impossible lastSlot is dropped (F-19).
			snap.lastSlot = saneSlot(snap.lastSlot);
			snap.lastAdvanceMs = saneTimestamp(snap.lastAdvanceMs, nowMs);
			state.health = snap;
		}
		if (Array.isArray(row.pendingHealth)) {
			for (const entry of row.pendingHealth as Array<Record<string, unknown>>) {
				if (
					typeof entry === "object" &&
					entry !== null &&
					(entry.state === "up" || entry.state === "down") &&
					typeof entry.dedupeKey === "string" &&
					WIRE_SAFE_RE.test(entry.dedupeKey)
				) {
					state.pendingHealth.push({
						state: entry.state,
						reason: typeof entry.reason === "string" ? entry.reason : null,
						dedupeKey: entry.dedupeKey,
						...(saneTimestamp(entry.transitionMs, nowMs) !== null ? { transitionMs: saneTimestamp(entry.transitionMs, nowMs) as number } : {}),
					});
				}
			}
		}
		if (Array.isArray(row.heldAnchors)) {
			const held: AnchorEvent[] = [];
			const seenHeld = new Set<string>();
			for (const entry of row.heldAnchors as Array<Record<string, unknown>>) {
				if (
					typeof entry === "object" &&
					entry !== null &&
					typeof entry.hour === "string" &&
					typeof entry.signature === "string" &&
					SIGNATURE_RE.test(entry.signature) &&
					!seenHeld.has(entry.signature)
				) {
					seenHeld.add(entry.signature);
					held.push({ hour: entry.hour, signature: entry.signature });
					if (held.length >= 256) break;
				}
			}
			if (held.length > 0) state.heldAnchors = held;
		}
		return {
			...state,
			// A persisted cursor that is not a signature the bridge could
			// have written is dropped (F-52): eventsAfterCursor with a
			// corrupt cursor silently degrades to the hour bound or the
			// whole window, re-emitting anchors behind the dedupe window.
			lastAnchorSignature: typeof row.lastAnchorSignature === "string" && SIGNATURE_RE.test(row.lastAnchorSignature) ? row.lastAnchorSignature : null,
			lastAnchorHour: typeof row.lastAnchorHour === "string" ? row.lastAnchorHour : null,
			anchorsEmitted: saneCount(row.anchorsEmitted),
			lastSoonSlotEmitted: saneSlot(row.lastSoonSlotEmitted),
			updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : null,
			lastSlotEmitMs: saneTimestamp(row.lastSlotEmitMs, nowMs),
		};
	} catch {
		return emptyBridgeState();
	}
}

/**
 * The restart cursor rule for journal scans: given the scan window's
 * anchor events in journal order and the last signature a previous
 * process recorded in its state file, returns only the events after
 * that signature. This is what makes a restart safe beyond the
 * broker's 120s dedupe window — the state file, not the window, is
 * the guard.
 *
 * When the cursor signature is NOT in the window — a new UTC day, a
 * rotated journal, or a scan bound moved back to a failed anchor's
 * day — the cursor's hour bounds the fallback (F-14): only events
 * strictly after the cursor's hour can be new, because journal hours
 * are non-decreasing and everything at or before the cursor's hour
 * was already emitted (or is the cursor itself). The previous rule
 * returned the whole window in that case, re-emitting hours-old
 * anchors as duplicates the moment the dedupe window had expired —
 * exactly at the day boundary. Without a recorded cursor hour there
 * is nothing to bound by, and the whole window is returned (a first
 * start, or a state file from before the hour was recorded).
 */
export function eventsAfterCursor(events: AnchorEvent[], cursorSignature: string | null, cursorHour: string | null = null): AnchorEvent[] {
	if (cursorSignature === null) return events;
	const idx = events.findIndex((event) => event.signature === cursorSignature);
	if (idx >= 0) return events.slice(idx + 1);
	if (cursorHour === null) return events;
	return events.filter((event) => event.hour > cursorHour);
}

// --- orchestration (extracted from chain-bridge-run.ts so it is testable) ---

export interface AnchorDispatcherDeps {
	publishAnchor: (event: AnchorEvent) => Promise<boolean>;
	saveState: () => void;
	log?: ((message: string) => void) | undefined;
	maxSeenSignatures?: number;
}

interface DeferredAnchor {
	event: AnchorEvent;
	resolve: (ok: boolean) => void;
}

const DEFAULT_MAX_SEEN_ANCHOR_SIGNATURES = 32;

/**
 * Serial anchor publisher. All publishes go through one promise chain,
 * so concurrent emitters can never publish out of enqueue order or
 * double-publish a signature. While a journal scan batch is being
 * reserved (`beginBatch`/`endBatch`), follow-tailer events are deferred
 * and only enqueued after the whole scan batch, so a newer follow
 * event can never leapfrog older scan events (F-1). The earliest
 * failed publish is persisted and blocks later anchors; blocked
 * events are held (and logged, not silently dropped) and flushed in
 * order once the failed anchor succeeds or is explicitly skipped.
 * `retryFailed` republishes the failed anchor directly from its
 * persisted payload, independent of journal contents and the cursor
 * (F-2); `skipFailed` is the operator-visible escape hatch.
 */
export class AnchorDispatcher {
	readonly state: BridgeState;
	private readonly deps: AnchorDispatcherDeps;
	private readonly maxSeen: number;
	private readonly seen = new Set<string>();
	private readonly inFlight = new Map<string, Promise<boolean>>();
	private chain: Promise<void> = Promise.resolve();
	private deferred: DeferredAnchor[] | null = null;
	private batchDepth = 0;
	private held: AnchorEvent[] = [];
	private failed: AnchorEvent | null;

	constructor(state: BridgeState, deps: AnchorDispatcherDeps) {
		this.state = state;
		this.deps = deps;
		this.maxSeen = deps.maxSeenSignatures ?? DEFAULT_MAX_SEEN_ANCHOR_SIGNATURES;
		this.failed = state.failedAnchor !== null ? { ...state.failedAnchor } : null;
		// Restore anchors held behind the failed anchor by a previous
		// process (F-28): without this, a crash while blocked lost
		// them once their journal day rotated out of the scan window.
		this.held = (state.heldAnchors ?? [])
			.filter((event) => this.failed === null || event.signature !== this.failed.signature)
			.map((event) => ({ ...event }));
	}

	get firstFailedAnchor(): AnchorEvent | null {
		return this.failed !== null ? { ...this.failed } : null;
	}

	private log(message: string): void {
		this.deps.log?.(message);
	}

	/** Opens a scan-batch reservation: subsequent `emit` calls are deferred until `endBatch`. */
	beginBatch(): void {
		if (this.batchDepth === 0) this.deferred = [];
		this.batchDepth++;
	}

	/** Closes the reservation and enqueues deferred events in arrival order, behind the reserved batch. */
	endBatch(): void {
		if (this.batchDepth === 0) return;
		this.batchDepth--;
		if (this.batchDepth > 0) return;
		const pending = this.deferred ?? [];
		this.deferred = null;
		for (const entry of pending) {
			void this.enqueue(entry.event).then(entry.resolve);
		}
	}

	/** Emits one anchor, deferring while a scan batch is being reserved. */
	emit(event: AnchorEvent): Promise<boolean> {
		if (this.seen.has(event.signature)) return Promise.resolve(true);
		const inFlight = this.inFlight.get(event.signature);
		if (inFlight !== undefined) return inFlight;
		if (this.deferred !== null) {
			const deferred = this.deferred;
			return new Promise<boolean>((resolve) => {
				deferred.push({ event: { ...event }, resolve });
			});
		}
		return this.enqueue(event);
	}

	/** Enqueues synchronously (bypassing scan deferral); used to reserve a whole scan batch atomically. */
	enqueue(event: AnchorEvent): Promise<boolean> {
		const ev: AnchorEvent = { ...event };
		if (this.seen.has(ev.signature)) return Promise.resolve(true);
		const inFlight = this.inFlight.get(ev.signature);
		if (inFlight !== undefined) return inFlight;
		const task = this.chain.then(async (): Promise<boolean> => {
			if (this.seen.has(ev.signature)) return true;
			if (this.failed !== null && this.failed.signature !== ev.signature) {
				if (!this.held.some((held) => held.signature === ev.signature)) {
					// Bounded like the restore path (F-55): anchors are
					// hourly, so the cap is ~10 days of total blockage;
					// beyond it the journal rescan re-discovers the
					// anchor once the block clears (the cursor has not
					// advanced past it), and the drop is logged.
					if (this.held.length >= MAX_HELD_ANCHORS) {
						this.log(
							`anchor ${ev.signature} NOT held: the held queue is at its ${MAX_HELD_ANCHORS} cap behind failed anchor ${this.failed.signature}; it will be re-discovered by journal rescan once the block clears`,
						);
						return false;
					}
					this.held.push(ev);
					this.syncHeld();
					this.deps.saveState();
				}
				this.log(
					`anchor ${ev.signature} blocked behind failed anchor ${this.failed.signature}; held for publish after it succeeds or is skipped (CHAIN_BRIDGE_SKIP_FAILED_ANCHOR=1 to skip it)`,
				);
				return false;
			}
			let ok = false;
			try {
				ok = await this.deps.publishAnchor(ev);
			} catch {
				ok = false;
			}
			if (!ok) {
				if (this.failed === null) {
					this.failed = ev;
					this.state.failedAnchor = { ...ev };
					this.deps.saveState();
				}
				this.log(
					`anchor publish failed: ${ev.signature} (hour ${ev.hour}); persisted as first failed anchor, retried directly independent of journal/cursor. Set CHAIN_BRIDGE_SKIP_FAILED_ANCHOR=1 and restart the bridge to skip it.`,
				);
				return false;
			}
			if (this.failed?.signature === ev.signature) {
				this.failed = null;
				this.state.failedAnchor = null;
			}
			this.seen.add(ev.signature);
			this.state.lastAnchorSignature = ev.signature;
			this.state.lastAnchorHour = ev.hour;
			this.state.anchorsEmitted++;
			this.deps.saveState();
			this.pruneSeen();
			this.flushHeld();
			return true;
		});
		this.chain = task.then(
			() => undefined,
			() => undefined,
		);
		this.inFlight.set(ev.signature, task);
		void task.then(() => {
			if (this.inFlight.get(ev.signature) === task) this.inFlight.delete(ev.signature);
		});
		return task;
	}

	/**
	 * Enqueues the whole batch synchronously first (preserving journal
	 * order against any follow event), then awaits in order, stopping
	 * at the first failure. Later events enqueued behind a failed one
	 * are held, never published ahead of it.
	 */
	async emitBatch(events: AnchorEvent[]): Promise<boolean> {
		const promises = events.map((event) => this.enqueue(event));
		for (const promise of promises) {
			if (!(await promise)) return false;
		}
		return true;
	}

	/** Directly retries the persisted failed anchor from its stored payload, regardless of journal presence or cursor position. */
	async retryFailed(): Promise<boolean> {
		if (this.failed === null) {
			this.flushHeld();
			return true;
		}
		const failed = { ...this.failed };
		const ok = await this.enqueue(failed);
		if (!ok) {
			this.log(
				`failed anchor retry did not publish: ${failed.signature} (hour ${failed.hour}); later anchors remain blocked behind it. Set CHAIN_BRIDGE_SKIP_FAILED_ANCHOR=1 and restart the bridge to skip it.`,
			);
		}
		return ok;
	}

	/** Operator escape: drops the failed anchor (it will never be published), clears the block, and flushes held anchors. */
	skipFailed(reason: string): boolean {
		if (this.failed === null) return false;
		const skipped = this.failed;
		this.log(
			`SKIPPING failed anchor ${skipped.signature} (hour ${skipped.hour}): ${reason}. It will NOT be published; held/later anchors proceed and the cursor advances past it.`,
		);
		this.failed = null;
		this.state.failedAnchor = null;
		this.deps.saveState();
		this.flushHeld();
		return true;
	}

	/** Mirrors the in-memory hold into the persisted state (F-28). */
	private syncHeld(): void {
		this.state.heldAnchors = this.held.map((event) => ({ ...event }));
	}

	private flushHeld(): void {
		if (this.failed !== null || this.held.length === 0) return;
		const held = this.held;
		this.held = [];
		this.syncHeld();
		for (const event of held) void this.enqueue(event);
	}

	private pruneSeen(): void {
		if (this.seen.size <= this.maxSeen) return;
		const protectedSignatures = new Set<string>(this.inFlight.keys());
		if (this.state.lastAnchorSignature !== null) protectedSignatures.add(this.state.lastAnchorSignature);
		if (this.failed !== null) protectedSignatures.add(this.failed.signature);
		for (const signature of [...this.seen]) {
			if (this.seen.size <= this.maxSeen) break;
			if (!protectedSignatures.has(signature)) this.seen.delete(signature);
		}
	}
}

export interface ChainBridgeCoreDeps {
	publish: (subject: string, payload: Record<string, unknown>, dedupeKey: string) => Promise<boolean>;
	saveState: () => void;
	log?: ((message: string) => void) | undefined;
	fetchSlot?: (() => Promise<number | null>) | undefined;
	now?: (() => number) | undefined;
}

/**
 * Orchestration formerly top-level in chain-bridge-run.ts: anchor
 * dispatch/scan, pending health transitions, and the SOON poll cycle.
 * All I/O is injected (`publish`, `fetchSlot`, journal text fetch), so
 * ordering/persistence behavior is unit-testable without a process.
 */
export class ChainBridgeCore {
	readonly state: BridgeState;
	readonly dispatcher: AnchorDispatcher;
	readonly health: SoonHealthTracker;
	readonly pendingHealth: PendingHealthTransition[];
	lastSlotEmitMs: number | null;
	/** Monotonic suffix for health dedupe keys, seeded past any restored pending key (F-16). */
	private healthKeySeq: number;
	private readonly deps: ChainBridgeCoreDeps;
	private readonly nowFn: () => number;
	private pollInFlight = false;
	private scanInFlight = false;

	constructor(state: BridgeState, deps: ChainBridgeCoreDeps) {
		this.state = state;
		this.deps = deps;
		this.nowFn = deps.now ?? Date.now;
		this.dispatcher = new AnchorDispatcher(state, {
			publishAnchor: (event) => this.deps.publish(SUBJECT_DEVNET_ANCHOR, buildAnchorPayload(event, this.nowFn()), anchorDedupeKey(event.signature)),
			saveState: deps.saveState,
			log: deps.log,
		});
		this.health = new SoonHealthTracker();
		this.health.restore(state.health);
		this.pendingHealth = state.pendingHealth.map((pending) => ({ ...pending }));
		this.lastSlotEmitMs = state.lastSlotEmitMs;
		this.healthKeySeq = this.pendingHealth.reduce((max, pending) => {
			const match = /:(\d+)$/.exec(pending.dedupeKey);
			return match ? Math.max(max, Number(match[1])) : max;
		}, 0);
	}

	get firstFailedAnchor(): AnchorEvent | null {
		return this.dispatcher.firstFailedAnchor;
	}

	emitAnchor(event: AnchorEvent): Promise<boolean> {
		return this.dispatcher.emit(event);
	}

	/** Direct retry of the persisted failed anchor (F-2), independent of journal/cursor. */
	retryFailedAnchor(): Promise<boolean> {
		return this.dispatcher.retryFailed();
	}

	/** Operator escape via CHAIN_BRIDGE_SKIP_FAILED_ANCHOR=1 (see chain-bridge-run.ts). */
	skipFailedAnchor(reason: string): boolean {
		return this.dispatcher.skipFailed(reason);
	}

	/**
	 * Scans journal text from `fetchText`: defers follow events for the
	 * whole scan, retries the persisted failed anchor directly (even
	 * when `fetchText` yields nothing — aged/rotated journal lines and
	 * a cursor at/past the failed signature no longer strand it),
	 * enqueues the after-cursor batch synchronously in journal order,
	 * then releases deferred follow events behind it. Stops awaiting
	 * at the first failed publish; later events are held by the
	 * dispatcher, never published ahead of the failed one.
	 */
	async scanJournal(fetchText: () => Promise<string | null>): Promise<void> {
		if (this.scanInFlight) return;
		this.scanInFlight = true;
		let enqueued: Promise<boolean>[] = [];
		this.dispatcher.beginBatch();
		try {
			let text: string | null = null;
			try {
				text = await fetchText();
			} catch {
				text = null;
			}
			const events: AnchorEvent[] = [];
			if (text) {
				for (const line of text.split("\n")) {
					const event = parseAnchorLine(line);
					if (event) events.push(event);
				}
			}
			const batch = eventsAfterCursor(events, this.state.lastAnchorSignature, this.state.lastAnchorHour);
			const ordered: AnchorEvent[] = [];
			const reserved = new Set<string>();
			const reserve = (event: AnchorEvent): void => {
				if (reserved.has(event.signature)) return;
				reserved.add(event.signature);
				ordered.push({ ...event });
			};
			// A failed anchor absent from the after-cursor batch (at/past
			// the cursor, or rotated out of the journal) goes first,
			// directly from its persisted payload.
			const failed = this.dispatcher.firstFailedAnchor;
			if (failed !== null && !batch.some((event) => event.signature === failed.signature)) reserve(failed);
			for (const event of batch) reserve(event);
			// Synchronous reservation of the whole batch: no follow event
			// can interleave between its entries.
			enqueued = ordered.map((event) => this.dispatcher.enqueue(event));
		} finally {
			this.dispatcher.endBatch();
		}
		try {
			for (const promise of enqueued) {
				if (!(await promise)) break;
			}
		} finally {
			this.scanInFlight = false;
		}
	}

	private persistHealthState(): void {
		this.state.health = this.health.snapshot();
		this.state.pendingHealth = this.pendingHealth.map((pending) => ({ ...pending }));
		this.state.lastSlotEmitMs = this.lastSlotEmitMs;
		this.deps.saveState();
	}

	/** Publishes queued health transitions in order; a failed PUBACK keeps the transition (original dedupe key) for the next flush. */
	async flushHealth(): Promise<void> {
		while (this.pendingHealth.length > 0) {
			const pending = this.pendingHealth[0] as PendingHealthTransition;
			const ok = await this.deps.publish(SUBJECT_HEALTH, buildHealthPayload(pending.state, pending.reason, pending.transitionMs ?? this.nowFn()), pending.dedupeKey);
			if (!ok) return;
			// Remove by identity, not shift(): a transition queued while this
			// publish was in flight must never be dropped unpublished.
			const idx = this.pendingHealth.indexOf(pending);
			if (idx >= 0) this.pendingHealth.splice(idx, 1);
			this.persistHealthState();
		}
	}

	async emitHealth(state_: "up" | "down", reason: string | null): Promise<void> {
		const now = this.nowFn();
		// The key carries the transition time AND a monotonic sequence:
		// two episodes of the same state inside one millisecond (or a
		// restored pending key from a previous process) must never
		// collide into one dedupe key (F-16).
		this.pendingHealth.push({ state: state_, reason, dedupeKey: `chain-health:${state_}:${now}:${++this.healthKeySeq}`, transitionMs: now });
		// Bounded (F-54): if the plane is down for days while the RPC
		// flaps, an unbounded queue would grow the state file on every
		// poll. The oldest transitions are superseded by the latest
		// state — health is episodic, and the plane needs the current
		// state, not a days-old flap history.
		if (this.pendingHealth.length > MAX_PENDING_HEALTH) {
			this.pendingHealth.splice(0, this.pendingHealth.length - MAX_PENDING_HEALTH);
		}
		this.persistHealthState();
		await this.flushHealth();
	}

	/** One SOON poll: flush pending health, observe RPC/slot transitions, emit health then (throttled) slot. */
	async pollSoon(): Promise<void> {
		if (this.pollInFlight) return;
		this.pollInFlight = true;
		try {
			await this.flushHealth();
			const now = this.nowFn();
			const fetchSlot = this.deps.fetchSlot ?? (async () => null);
			const slot = await fetchSlot();
			if (slot === null) {
				const transition = this.health.observeFailure("soon rpc unreachable");
				this.persistHealthState();
				if (transition) await this.emitHealth(transition.state, transition.reason);
				return;
			}
			const transition = this.health.observeSlot(slot, now);
			const stall = this.health.tick(now);
			this.persistHealthState();
			if (transition) await this.emitHealth(transition.state, transition.reason);
			if (stall) await this.emitHealth(stall.state, stall.reason);
			// Slot events wait for the health queue: while any transition
			// is still unacked (its flush failed), emitting a slot would
			// let the plane observe progress ahead of the health record
			// that precedes it (F-17).
			// A regressed read (slot below the tracker's accepted
			// lastSlot) is never emitted (F-39): the plane would see
			// the chain run backwards. The tracker did not move, so
			// emission resumes when a read reaches the accepted slot.
			if (!this.health.isDown && this.pendingHealth.length === 0 && slot >= (this.health.snapshot().lastSlot ?? slot) && shouldEmitSlot(this.lastSlotEmitMs, now)) {
				const ok = await this.deps.publish(SUBJECT_SOON_SLOT, buildSlotPayload(slot, now), soonSlotDedupeKey(slot));
				if (ok) {
					this.lastSlotEmitMs = now;
					this.state.lastSoonSlotEmitted = slot;
					this.persistHealthState();
				}
			}
		} finally {
			this.pollInFlight = false;
		}
	}
}

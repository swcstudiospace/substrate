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
		const advanced = this.lastSlot === null || slot > this.lastSlot;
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

/** Tolerant state parse: a corrupt or partial state file degrades to the empty state (dedupe keys keep re-emission safe). */
export function parseBridgeState(raw: string): BridgeState {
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
			failed.signature.length > 0
		) {
			state.failedAnchor = { hour: failed.hour, signature: failed.signature };
		}
		if (typeof row.health === "object" && row.health !== null) {
			const health = new SoonHealthTracker();
			health.restore(row.health as Partial<SoonHealthSnapshot>);
			state.health = health.snapshot();
		}
		if (Array.isArray(row.pendingHealth)) {
			for (const entry of row.pendingHealth as Array<Record<string, unknown>>) {
				if (
					typeof entry === "object" &&
					entry !== null &&
					(entry.state === "up" || entry.state === "down") &&
					typeof entry.dedupeKey === "string" &&
					entry.dedupeKey.length > 0
				) {
					state.pendingHealth.push({
						state: entry.state,
						reason: typeof entry.reason === "string" ? entry.reason : null,
						dedupeKey: entry.dedupeKey,
					});
				}
			}
		}
		return {
			...state,
			lastAnchorSignature: typeof row.lastAnchorSignature === "string" ? row.lastAnchorSignature : null,
			lastAnchorHour: typeof row.lastAnchorHour === "string" ? row.lastAnchorHour : null,
			anchorsEmitted: typeof row.anchorsEmitted === "number" ? row.anchorsEmitted : 0,
			lastSoonSlotEmitted: typeof row.lastSoonSlotEmitted === "number" ? row.lastSoonSlotEmitted : null,
			updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : null,
			lastSlotEmitMs: typeof row.lastSlotEmitMs === "number" ? row.lastSlotEmitMs : null,
		};
	} catch {
		return emptyBridgeState();
	}
}

/**
 * The restart cursor rule for journal scans: given the day's anchor
 * events in journal order and the last signature a previous process
 * recorded in its state file, returns only the events after that
 * signature. This is what makes a restart safe beyond the broker's
 * 120s dedupe window — the state file, not the window, is the guard.
 * If the cursor signature is not in the list (a new day, a rotated
 * journal), every event is returned and dedupe keys arbitrate.
 */
export function eventsAfterCursor(events: AnchorEvent[], cursorSignature: string | null): AnchorEvent[] {
	if (cursorSignature === null) return events;
	const idx = events.findIndex((event) => event.signature === cursorSignature);
	return idx < 0 ? events : events.slice(idx + 1);
}

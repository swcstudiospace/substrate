/**
 * Suspend and wake for a session (v1.11, phase 97, unit U2).
 *
 * What this module is: the CLI-side suspend path. `suspendSession` takes the session state a run still
 * holds in memory, journals every item into the pending journal FIRST (the write-ahead pattern of
 * `pending.ts`: atomic 0600 writes in a 0700 directory, capped at `MAX_PENDING_ITEMS`), derives the event
 * payloads the next `substrate session sync` will deliver, and only then purges the transient store. A
 * journal failure (full, too-large, invalid, io) is returned visibly in `failures` and the transient
 * store is left INTACT, so nothing is ever dropped silently: the caller runs `session sync` and retries.
 * The cap itself is never raised here; that decision belongs to the journal owner.
 *
 * Host-policy contract (the host owns the lifecycle; this module owns the flush):
 *
 * - Who suspends: the HOST (a pre-stop hook, an operator command, the container runtime). The host calls
 *   `suspendSession` synchronously from its stop path and stops issuing new session writes for the
 *   duration of the call. This module never suspends itself: there is no watcher, no poll loop, no
 *   background task of any kind in this file.
 * - Who wakes: the HOST, by invoking `wakeDecision` with the `attn` trigger. Idle is a host-observed
 *   condition through the EXISTING `substrate drift --idle SECONDS` surface (referenced, not modified):
 *   when the host's idle budget elapses it delivers ATTN; the resume itself happens only via the wake
 *   entry below. `turn`, `plan-step`, `steering`, `baseline`, `context`, `manual` and every other trigger
 *   never wake a suspended session.
 * - Immediacy: `SUSPEND_FLUSH_BUDGET_MS` (1s). Every write in the flush path is synchronous and local
 *   (no network: delivery is deferred to `session sync`), so a handful of items flushes in single-digit
 *   milliseconds; the host must get from ATTN/suspend-request to a flushed journal inside the budget,
 *   comfortably within the 10s envelope (`HOOK_TIMEOUT_MS` in `hook.ts`, read-only reference) of a hook
 *   invocation.
 * - No host installs: CLI-side pure functions only. No units, no timers, no daemons, no sockets.
 *
 * Records vs pointers: the pending journal holds full RECORDS (the checkpoint record / rollback commit
 * that `sync` replays verbatim); the transient store holds only ephemeral POINTERS and caches (tree ids,
 * policy inputs, hint caches) that are safe to drop once journaled. Post-flush transient reads return
 * empty by construction (`TransientStore.clear`), proven by `suspend.test.ts`.
 */
import {
	PendingJournalError,
	type CheckpointRecord,
	type PendingCommit,
	type PendingItem,
	type PendingKind,
	writePending,
} from "./pending.ts";

/**
 * The host must complete suspend-request to flushed journal within this budget. Synchronous local
 * writes only, so real flushes take milliseconds; the 1s headroom covers a cold filesystem, and it
 * sits an order of magnitude inside the hook's own 10s envelope.
 */
export const SUSPEND_FLUSH_BUDGET_MS = 1_000;

/** The only trigger that wakes a suspended session. Nothing else wakes; nothing polls. */
export const WAKE_TRIGGERS = ["attn"] as const;
export type WakeTrigger = (typeof WAKE_TRIGGERS)[number];

// ---------------------------------------------------------------------------
// Transient state
// ---------------------------------------------------------------------------

/**
 * The ephemeral per-run cache: tree ids, policy inputs, hint caches, anything reproducible or
 * already journaled. Dropped wholesale by `suspendSession` once the durable records are safe.
 */
export class TransientStore {
	private readonly entries = new Map<string, unknown>();

	set(key: string, value: unknown): void {
		this.entries.set(key, value);
	}

	get(key: string): unknown {
		return this.entries.get(key);
	}

	has(key: string): boolean {
		return this.entries.has(key);
	}

	size(): number {
		return this.entries.size;
	}

	keys(): string[] {
		return [...this.entries.keys()];
	}

	/** Drop every entry; returns how many were dropped. */
	clear(): number {
		const count = this.entries.size;
		this.entries.clear();
		return count;
	}
}

// ---------------------------------------------------------------------------
// Suspend: memory -> pending journal + event payloads, then purge
// ---------------------------------------------------------------------------

/** The ledger delivery the next `session sync` makes for one journaled item, as plain data. */
export type SuspendEvent =
	| { action: "session.checkpoint"; session_id: string; ckpt_id: string; seq: number; record: CheckpointRecord }
	| { action: "session.rollback"; session_id: string; rollback_id: string; commit: PendingCommit };

/** One item the journal refused, with the visible reason. Never silent. */
export interface SuspendFailure {
	kind: PendingKind;
	id: string;
	code: string;
	message: string;
}

export interface SuspendResult {
	/** True only when every item reached the journal; the transient store is purged only then. */
	ok: boolean;
	journaled: { kind: PendingKind; id: string }[];
	/** One payload per journaled item, in journal order. */
	events: SuspendEvent[];
	purgedTransientEntries: number;
	failures: SuspendFailure[];
}

export interface SuspendInput {
	/** The pending-journal directory (usually `resolvePendingDir(worktree)`). */
	pendingDir: string;
	/** The session state still held in memory: checkpoint and rollback records not yet journaled. */
	items: readonly PendingItem[];
	/** The run's ephemeral cache, purged on full success and retained on any failure. */
	transient: TransientStore;
}

function eventFor(item: PendingItem): SuspendEvent {
	if (item.kind === "checkpoint") {
		return { action: "session.checkpoint", session_id: item.session_id, ckpt_id: item.id, seq: item.record.seq, record: item.record };
	}
	return { action: "session.rollback", session_id: item.session_id, rollback_id: item.id, commit: item.commit };
}

/**
 * Suspend now: journal every item write-ahead, derive its delivery payload, then purge the
 * transient store. Synchronous; no network; no background work. On any journal refusal the
 * transient store is RETAINED and the refusal is returned (run `session sync`, then retry).
 */
export function suspendSession(input: SuspendInput): SuspendResult {
	const journaled: { kind: PendingKind; id: string }[] = [];
	const events: SuspendEvent[] = [];
	const failures: SuspendFailure[] = [];
	for (const item of input.items) {
		try {
			writePending(input.pendingDir, item);
		} catch (error) {
			const code = error instanceof PendingJournalError ? error.code : "io";
			failures.push({ kind: item.kind, id: item.id, code, message: error instanceof Error ? error.message : String(error) });
			continue;
		}
		journaled.push({ kind: item.kind, id: item.id });
		events.push(eventFor(item));
	}
	const ok = failures.length === 0;
	const purgedTransientEntries = ok ? input.transient.clear() : 0;
	return { ok, journaled, events, purgedTransientEntries, failures };
}

// ---------------------------------------------------------------------------
// Wake: ATTN only, nothing in background
// ---------------------------------------------------------------------------

export type WakeDecision = { wake: true; via: WakeTrigger } | { wake: false; reason: string };

/** True only for the exact `attn` trigger. Case-sensitive: `ATTN` does not wake. */
export function isWakeTrigger(value: string): value is WakeTrigger {
	return (WAKE_TRIGGERS as readonly string[]).includes(value);
}

/**
 * Decide whether a trigger wakes a suspended session. Pure: no clock, no I/O, and no background
 * scheduling anywhere in this file. The host observes idleness itself (via `drift --idle`, which
 * it already polls on its own schedule) and delivers ATTN; this function only classifies the
 * delivery it is handed.
 */
export function wakeDecision(trigger: string): WakeDecision {
	if (isWakeTrigger(trigger)) return { wake: true, via: trigger };
	if (trigger.length === 0) return { wake: false, reason: "an empty trigger never wakes a suspended session; only the attn trigger does" };
	return { wake: false, reason: `trigger ${JSON.stringify(trigger)} never wakes a suspended session; only the attn trigger does` };
}

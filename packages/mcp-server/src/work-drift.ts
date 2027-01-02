/**
 * Work drift (AW-168-03): a work item left `in_progress` and unchanged is steered back. Pure: the caller passes the live
 * presence entries, the clock and the memory the previous call returned, then delivers each finding's directive to its
 * session as a steering `annotate`. The item lifecycle is the kernel's work-item statechart; an item is redirected at
 * most once per `redirectEveryMs`, also when it changes and stalls again within that window.
 */
import { advanceWorkItem, type WorkItemState } from "@continuum/kernel";
import type { PresenceEntry } from "./presence.ts";

export const DEFAULT_WORK_STALL_MINUTES = 45;
export const DEFAULT_WORK_STALL_MS = DEFAULT_WORK_STALL_MINUTES * 60_000;
export const WORK_REDIRECT_EVERY_MS = 2 * 60 * 60_000;
export const WORK_DIRECTIVE_MAX = 1024;
const WORK_STALL_MINUTES_MAX = 1440;

export interface WorkDriftSettings {
	stallMs: number;
	redirectEveryMs: number;
}

/** `SUBSTRATE_WORK_STALL_MINUTES`: 1..1440 (clamped); unset or a bad value means 45. */
export function workDriftFromEnv(env: Record<string, string | undefined> = process.env): WorkDriftSettings {
	const raw = Number(env.SUBSTRATE_WORK_STALL_MINUTES?.trim());
	const minutes = Number.isFinite(raw) && raw > 0 ? Math.min(WORK_STALL_MINUTES_MAX, Math.max(1, Math.trunc(raw))) : DEFAULT_WORK_STALL_MINUTES;
	return { stallMs: minutes * 60_000, redirectEveryMs: WORK_REDIRECT_EVERY_MS };
}

export interface WorkItemMemory {
	state: WorkItemState;
	since: string;
	steeredAtMs: number | null;
}

export type WorkDriftMemory = ReadonlyMap<string, WorkItemMemory>;

export interface WorkDriftFinding {
	surface: PresenceEntry["surface"];
	session_id: string;
	/** The publisher's live-steering handle, which the directive goes to when the board names one. */
	steering_session_id?: string;
	repo: string;
	item_id: string;
	stalled_ms: number;
	/** The text of the steering `annotate` for this session, at most 1024 characters. */
	directive: string;
}

function directiveFor(id: string, text: string, stalledMs: number): string {
	const minutes = Math.floor(stalledMs / 60_000);
	return `Work item "${id}" has been in_progress and unchanged for ${minutes} minutes. Update your todo list to show where it stands, or mark the item done (or blocked). Item: ${text}`.slice(0, WORK_DIRECTIVE_MAX);
}

const keyOf = (surface: string, sessionId: string, itemId: string): string => `${surface}\u0000${sessionId}\u0000${itemId}`;

/**
 * `memory` plus the entries of `surface` in `restored` that it does not already hold. Every entry of that surface is
 * removed from `restored`, so each is adopted once.
 */
export function adoptRestored(memory: WorkDriftMemory, restored: Map<string, WorkItemMemory>, surface: string): WorkDriftMemory {
	const prefix = `${surface}\u0000`;
	const adopted = new Map(memory);
	for (const [key, held] of restored) {
		if (!key.startsWith(prefix)) continue;
		if (!adopted.has(key)) adopted.set(key, held);
		restored.delete(key);
	}
	return adopted;
}

/** `next` with every finding whose directive was not queued put back as `previous` had it, so it comes due again on the next pass. */
export function restoreUnqueued(next: WorkDriftMemory, previous: WorkDriftMemory, unqueued: Iterable<WorkDriftFinding>): WorkDriftMemory {
	const restored = new Map(next);
	for (const finding of unqueued) {
		const key = keyOf(finding.surface, finding.session_id, finding.item_id);
		const held = previous.get(key);
		if (held === undefined) restored.delete(key);
		else restored.set(key, held);
	}
	return restored;
}

export function evaluate(
	entries: readonly PresenceEntry[],
	nowMs: number,
	settings: WorkDriftSettings,
	memory: WorkDriftMemory = new Map(),
): { findings: WorkDriftFinding[]; memory: WorkDriftMemory } {
	const findings: WorkDriftFinding[] = [];
	const next = new Map<string, WorkItemMemory>();
	const due = (steeredAtMs: number | null): boolean => steeredAtMs === null || nowMs - steeredAtMs >= settings.redirectEveryMs;
	for (const entry of entries) {
		for (const item of entry.items) {
			const key = keyOf(entry.surface, entry.session_id, item.id);
			const before = memory.get(key);
			let steeredAtMs = before?.steeredAtMs ?? null;
			const redirectDue = due(steeredAtMs);
			const stalledMs = nowMs - Date.parse(item.since);
			let state = advanceWorkItem(before?.state ?? "pending", { type: "PUBLISH", status: item.status, changed: before?.since !== item.since });
			state = advanceWorkItem(state, { type: "TICK", stalled: stalledMs >= settings.stallMs, redirectDue });
			if (state === "drifting" && redirectDue) {
				findings.push({ surface: entry.surface, session_id: entry.session_id, ...(entry.steering_session_id === undefined ? {} : { steering_session_id: entry.steering_session_id }), repo: entry.repo, item_id: item.id, stalled_ms: stalledMs, directive: directiveFor(item.id, item.text, stalledMs) });
				state = advanceWorkItem(state, { type: "STEERED" });
				steeredAtMs = nowMs;
			}
			next.set(key, { state, since: item.since, steeredAtMs });
		}
	}
	// An item that drops off a list and returns keeps its rate limit.
	for (const [key, held] of memory) if (!next.has(key) && !due(held.steeredAtMs)) next.set(key, held);
	return { findings, memory: next };
}

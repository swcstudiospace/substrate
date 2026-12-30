/**
 * Follow-through of delivered nudges (NG-169-04): a call of the nudged tool from the same surface within ten minutes of
 * delivery counts as followed. In-process and bounded; the caller passes the clock, and turns the returned entries into
 * `substrate.nudge.total{tool,outcome,mode}`.
 */
import type { Nudge, NudgeTool } from "./types.ts";

export const NUDGE_FOLLOW_WINDOW_MS = 10 * 60_000;
export const NUDGE_PENDING_MAX = 1_000;

export interface NudgeEntry {
	readonly surface: string;
	readonly id: string;
	readonly tool: NudgeTool;
	readonly deliveredAtMs: number;
}

export interface NudgeCounts {
	delivered: number;
	followed: number;
	expired: number;
}

export interface NudgeStats extends NudgeCounts {
	pending: number;
	byTool: Partial<Record<NudgeTool, NudgeCounts>>;
}

export class NudgeLedger {
	/** One open nudge per surface and tool, oldest delivery first. */
	private readonly pending = new Map<string, NudgeEntry>();
	private readonly byTool = new Map<NudgeTool, NudgeCounts>();

	constructor(private readonly maxPending: number = NUDGE_PENDING_MAX) {}

	/**
	 * Records what was delivered and returns the newly counted entries. A nudge repeated while its tool is still pending
	 * for that surface restarts the window without counting again. An entry pushed out by the bound counts as expired.
	 */
	record(surface: string, nudges: readonly Nudge[], atMs: number): { delivered: NudgeEntry[]; expired: NudgeEntry[] } {
		const expired = this.expire(atMs);
		const delivered: NudgeEntry[] = [];
		for (const { id, tool } of nudges) {
			const key = keyOf(surface, tool);
			const entry: NudgeEntry = { surface, id, tool, deliveredAtMs: atMs };
			if (!this.pending.delete(key)) {
				this.counts(tool).delivered += 1;
				delivered.push(entry);
			}
			this.pending.set(key, entry);
		}
		for (const [key, entry] of this.pending) {
			if (this.pending.size <= this.maxPending) break;
			this.drop(key, entry);
			expired.push(entry);
		}
		return { delivered, expired };
	}

	/** The entry this call followed, or null when no nudge for the tool is open on that surface. */
	observeCall(surface: string, tool: string, atMs: number): NudgeEntry | null {
		// Every served call comes through here: nothing is built when nothing is pending.
		if (this.pending.size === 0) return null;
		const key = keyOf(surface, tool);
		const entry = this.pending.get(key);
		if (entry === undefined || atMs < entry.deliveredAtMs || atMs - entry.deliveredAtMs > NUDGE_FOLLOW_WINDOW_MS) return null;
		this.pending.delete(key);
		this.counts(entry.tool).followed += 1;
		return entry;
	}

	/** Closes the nudges whose window has passed and returns them. */
	expire(nowMs: number): NudgeEntry[] {
		const expired: NudgeEntry[] = [];
		for (const [key, entry] of this.pending) {
			if (nowMs - entry.deliveredAtMs <= NUDGE_FOLLOW_WINDOW_MS) break;
			this.drop(key, entry);
			expired.push(entry);
		}
		return expired;
	}

	stats(): NudgeStats {
		const stats: NudgeStats = { delivered: 0, followed: 0, expired: 0, pending: this.pending.size, byTool: {} };
		for (const [tool, counts] of this.byTool) {
			stats.delivered += counts.delivered;
			stats.followed += counts.followed;
			stats.expired += counts.expired;
			stats.byTool[tool] = { ...counts };
		}
		return stats;
	}

	private drop(key: string, entry: NudgeEntry): void {
		this.pending.delete(key);
		this.counts(entry.tool).expired += 1;
	}

	private counts(tool: NudgeTool): NudgeCounts {
		let counts = this.byTool.get(tool);
		if (counts === undefined) {
			counts = { delivered: 0, followed: 0, expired: 0 };
			this.byTool.set(tool, counts);
		}
		return counts;
	}
}

const keyOf = (surface: string, tool: string): string => `${surface}\u0000${tool}`;

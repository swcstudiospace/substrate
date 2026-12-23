/**
 * Programme blackboards (Substrate 40 F2, SPE-51528): a shared, ephemeral working board for a programme's agents, distilled into durable memory when
 * the programme closes.
 *
 * A board is not a new store. It is an F14-registered memory scope `graph:<programme>` of kind `programme`, so who may post and read is the registry's
 * and the grants' (F14), and its entries are `ttl: graph`: they live as long as the programme's graph and are hidden at its terminal. Close-out is
 * the one operation this adds: the owner (or an operator) promotes the newest entry of each subject to a durable scope, deterministically (no model,
 * no summary: what was written is what is kept), each with a footer naming its source entry, under an idempotency key so a re-run writes nothing
 * twice. Closing must happen before the programme's graph goes terminal, or there is nothing left to promote.
 *
 * Pure: the mode parse, the kind rule and the distillation plan test without a service. The gates, the reads and the writes are the service's.
 */
import type { MemoryEntry } from "./types.ts";

export const BLACKBOARD_MODES = ["off", "shadow", "enforce"] as const;
export type BlackboardMode = (typeof BLACKBOARD_MODES)[number];
/** The kinds a board takes: a working board, not a handoff channel. */
export const BLACKBOARD_KINDS = ["decision", "fact", "warning", "todo"] as const;
export type BlackboardKind = (typeof BLACKBOARD_KINDS)[number];
/** The kinds close-out promotes: a todo is working state and does not outlive the board. */
export const PROMOTED_KINDS: readonly string[] = ["decision", "fact", "warning"];
/** The subject of the marker entry that says a board is closed. Never promoted. */
export const CLOSED_SUBJECT = "blackboard:closed";
export const BLACKBOARD_READ_MAX = 200;
export const PROMOTION_MAX = 100;
/** The memory gate's own text cap, less room for the source footer. */
const TEXT_ROOM = 3800;

/** `SUBSTRATE_BLACKBOARD`: off unless `shadow` or `enforce` (case- and space-insensitive). */
export function parseBlackboardMode(raw: string | undefined): BlackboardMode {
	const value = raw?.trim().toLowerCase() ?? "";
	return value === "shadow" || value === "enforce" ? value : "off";
}

export function isBlackboardKind(value: unknown): value is BlackboardKind {
	return typeof value === "string" && (BLACKBOARD_KINDS as readonly string[]).includes(value);
}

export interface Promotion {
	source_id: string;
	kind: string;
	/** The destination subject: the source subject under the board's own namespace, or null when the source had none. */
	subject: string | null;
	text: string;
	truncated: boolean;
	idempotency_key: string;
}

export interface Distillation {
	promotions: Promotion[];
	/** Entries not promoted, by reason, so a dry run says what close-out would leave behind. */
	skipped: { todo: number; superseded_by_newer: number; marker: number; over_cap: number };
}

/**
 * The deterministic plan: of the entries in force on a board, promote the newest of each (kind, subject) for the promoted kinds, and every subject-less
 * entry. Newest is by `created`, ties by id, so the plan does not depend on read order. Past `PROMOTION_MAX` the rest are skipped and counted, never silently dropped.
 */
export function distil(boardId: string, scope: string, entries: readonly MemoryEntry[]): Distillation {
	const skipped = { todo: 0, superseded_by_newer: 0, marker: 0, over_cap: 0 };
	const newestFirst = [...entries].sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
	const seen = new Set<string>();
	const promotions: Promotion[] = [];
	for (const entry of newestFirst) {
		if (entry.subject === CLOSED_SUBJECT) {
			skipped.marker += 1;
			continue;
		}
		if (!PROMOTED_KINDS.includes(entry.kind)) {
			skipped.todo += 1;
			continue;
		}
		if (entry.subject !== undefined && entry.subject !== "") {
			const key = `${entry.kind}|${entry.subject}`;
			if (seen.has(key)) {
				skipped.superseded_by_newer += 1;
				continue;
			}
			seen.add(key);
		}
		if (promotions.length >= PROMOTION_MAX) {
			skipped.over_cap += 1;
			continue;
		}
		const footer = `\n\n[from blackboard ${scope}, entry ${entry.id}, by ${entry.writer}]`;
		const cut = entry.text.length > TEXT_ROOM;
		promotions.push({
			source_id: entry.id,
			kind: entry.kind,
			subject: entry.subject === undefined || entry.subject === "" ? null : `bb:${boardId}:${entry.subject}`,
			text: `${cut ? entry.text.slice(0, TEXT_ROOM) : entry.text}${footer}`,
			truncated: cut,
			idempotency_key: `blackboard:${scope}:${entry.id}`,
		});
	}
	return { promotions, skipped };
}

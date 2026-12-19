/**
 * Governed forgetting (Substrate 40 F8, SPE-51536): an operator forgets named memory once, sees exactly what will go before it does, and gets a
 * per-layer receipt after.
 *
 * It is a two-step wrapper around the forget primitive that already exists (`memory-forget.ts`, used by session rollback): `memory_forget_plan`
 * resolves the selection and reports each entry's state with a `plan_digest`; `memory_forget_commit` must present that digest, so a selection that
 * changed between plan and commit (an entry replaced, one forgotten by someone else) answers `stale-plan` and forgets nothing. Tombstone only: the rows
 * and the ledger stay for audit; what stops is serving (index mark) and the plane's document (deleted). Operator-only.
 *
 * The receipt names the layers the primitive reaches and, as plainly, the layers it does not: derived summaries, warehouse rows and sibling banks are
 * not wired to forgetting yet, so they are listed under `not_reached` rather than implied clean.
 *
 * Pure: the selector parse, the plan digest and the receipt test without a service.
 */
import { canonicalJson, sha256Hex } from "./event.ts";
import { FORGET_PAYLOAD_ENTRY_IDS, MAX_FORGET_ENTRIES, type ForgetReport } from "./memory-forget.ts";
import type { ParseOutcome } from "./repo-scope.ts";
import type { MemoryEntry } from "./types.ts";

export const FORGET_NOTE_MAX = 300;
/** Layers the primitive does not reach, said in every receipt. */
export const FORGET_NOT_REACHED = ["derived summaries", "warehouse rows", "sibling banks other than the writer's own"] as const;

export type ForgetSelector = { by: "ids"; entry_ids: string[] } | { by: "subject"; scope: string; subject: string };

/** Exactly one of `entry_ids` (1 to 200) or `scope` with `subject`. */
export function parseSelector(input: { entry_ids?: unknown; scope?: unknown; subject?: unknown }): ParseOutcome<ForgetSelector> {
	const hasIds = input.entry_ids !== undefined;
	const hasSubject = input.scope !== undefined || input.subject !== undefined;
	if (hasIds === hasSubject) return { ok: false, problem: "name exactly one of entry_ids, or scope with subject" };
	if (hasIds) {
		const ids = input.entry_ids;
		if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_FORGET_ENTRIES || !ids.every((id) => typeof id === "string" && id.length > 0)) {
			return { ok: false, problem: `entry_ids must be 1 to ${MAX_FORGET_ENTRIES} entry ids` };
		}
		return { ok: true, value: { by: "ids", entry_ids: [...new Set(ids as string[])].sort() } };
	}
	if (typeof input.scope !== "string" || input.scope.trim() === "" || typeof input.subject !== "string" || input.subject.trim() === "") return { ok: false, problem: "scope and subject must both be given" };
	return { ok: true, value: { by: "subject", scope: input.scope.trim(), subject: input.subject.trim() } };
}

export type EntryState = "in-force" | "already-forgotten" | "superseded" | "missing";

/** What one entry is, from the stored row: a forget marker and a real superseder are different things. */
export function entryState(entry: MemoryEntry | null, isMarker: (value: unknown) => boolean): EntryState {
	if (entry === null) return "missing";
	if (entry.superseded_by === undefined || entry.superseded_by === null || entry.superseded_by === "") return "in-force";
	return isMarker(entry.superseded_by) ? "already-forgotten" : "superseded";
}

export interface PlanEntry {
	id: string;
	state: EntryState;
	scope: string | null;
	kind: string | null;
	subject: string | null;
	writer: string | null;
}

export function planEntry(id: string, entry: MemoryEntry | null, isMarker: (value: unknown) => boolean): PlanEntry {
	return { id, state: entryState(entry, isMarker), scope: entry?.scope ?? null, kind: entry?.kind ?? null, subject: entry?.subject ?? null, writer: entry?.writer ?? null };
}

/** The digest a commit must present: over the sorted ids with each one's state, scope and kind, so any change to what would be forgotten changes it. */
export function planDigest(entries: readonly PlanEntry[]): string {
	const rows = [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((e) => [e.id, e.state, e.scope, e.kind]);
	return sha256Hex(canonicalJson({ v: 1, rows }));
}

export function parseNote(note: unknown): string {
	return typeof note === "string" ? note.trim().slice(0, FORGET_NOTE_MAX) : "";
}

export interface Receipt {
	forget_id: string;
	plan_digest: string;
	layers: {
		index: { marked: number; already_forgotten: number; already_superseded: number; missing: number };
		plane: { deleted: number; absent: number; pending: number; skipped: number };
		ledger: { emitted: boolean; reason?: string };
	};
	not_reached: readonly string[];
	complete: boolean;
	notice: string;
}

/** The per-layer receipt of a finished forget. `complete` is true only when no plane deletion is pending and the ledger note landed. */
export function buildReceipt(report: ForgetReport, digest: string): Receipt {
	const complete = report.plane_pending === 0 && report.ledger.emitted;
	return {
		forget_id: report.forget_id,
		plan_digest: digest,
		layers: {
			index: { marked: report.counts.marked, already_forgotten: report.counts.already_forgotten, already_superseded: report.counts.already_superseded, missing: report.counts.missing },
			plane: { deleted: report.plane.deleted, absent: report.plane.absent, pending: report.plane.pending, skipped: report.plane.skipped },
			ledger: report.ledger.emitted ? { emitted: true } : { emitted: false, reason: report.ledger.reason },
		},
		not_reached: FORGET_NOT_REACHED,
		complete,
		notice: complete
			? "Tombstoned: the entries no longer serve; rows and the ledger stay for audit. layers.plane says what happened to each plane document. The layers under not_reached are not wired to forgetting."
			: "Tombstoned in the index. A plane deletion is pending or the ledger note did not land: re-run the same commit to finish exactly that. The layers under not_reached are not wired to forgetting.",
	};
}

export { FORGET_PAYLOAD_ENTRY_IDS };

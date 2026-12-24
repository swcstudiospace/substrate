/**
 * CLI-readable retention posture (v1.11, phase 97, unit U3).
 *
 * A pure, read-only view over the write-ahead pending journal (`pending.ts`): how full the journal is
 * against its cap, how much is still unsynced, how old the oldest unsynced item is, and what the last
 * flush achieved. It writes nothing, starts nothing (no daemons, units, or timers), and changes no cap
 * value: it only surfaces the posture so the operator (or the owner of the cap) can decide.
 *
 * Proposed command shape (wiring is wave 2's job; this module stays importable without it):
 *
 *   substrate session retention [--json]
 *
 * Sample `--json` view (see {@link retentionStatusView}):
 *
 *   {
 *     "command": "retention", "depth": 401, "cap": 500, "nearFullAt": 400,
 *     "nearFull": true, "full": false, "unsynced": 400, "held": 0, "neverAttempted": 398,
 *     "corrupt": 1, "overflow": false,
 *     "oldest": { "kind": "checkpoint", "id": "ckpt_…", "queuedAt": "2026-01-01T00:00:00.000Z", "ageMs": 82800000, "attempts": 3 },
 *     "lastFlush": { "state": "ok", "at": "2026-11-30T10:00:00.000Z", "delivered": 12, "failed": 0, "remaining": 400 }
 *   }
 *
 * Human rendering (see {@link formatRetentionStatus}) prints the same fields as lines, with the
 * near-full warning as a visible `warning:` line (the phase-93 freshness precedent: visible loss and
 * visible risk, never silent).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_PENDING_ITEMS, listPending } from "./pending.ts";


/** Fraction of the cap at which the journal counts as near-full. Surfaced, never enforced here. */
export const NEAR_FULL_FRACTION = 0.8;
/** Depth at which the near-full warning appears. `Math.floor(500 * 0.8) = 400`. */
export const NEAR_FULL_AT = Math.floor(MAX_PENDING_ITEMS * NEAR_FULL_FRACTION);

const MAX_RECEIPT_CHARS = 300;

export type FlushState = "unknown" | "ok" | "partial" | "failed";

export interface FlushOutcome {
	state: FlushState;
	/** ISO time of the flush, when a receipt records it. */
	at?: string;
	delivered?: number;
	failed?: number;
	remaining?: number;
	/** Short human note. Never echoes journal content; receipts are operator-local summaries. */
	detail?: string;
}

export interface OldestUnsynced {
	kind: string;
	id: string;
	queuedAt: string;
	ageMs: number;
	attempts: number;
}

export interface RetentionStatus {
	/** Non-temp files in the journal directory: the exact population the cap (`writePending`) counts. */
	depth: number;
	cap: number;
	nearFullAt: number;
	nearFull: boolean;
	full: boolean;
	/** Valid journal items still awaiting delivery. */
	unsynced: number;
	/** Of `unsynced`, items a plain `session sync` skips until `--retry-held`. */
	held: number;
	/** Of `unsynced`, items with `attempts === 0` (never tried, e.g. queued while offline). */
	neverAttempted: number;
	/** Journal files reported and skipped (never deleted by this read). */
	corrupt: number;
	/** True when the directory holds more files than the listing reads (see `listPending`). */
	overflow: boolean;
	oldest: OldestUnsynced | null;
	lastFlush: FlushOutcome;
}

/** Parse `argv` for the proposed `retention` subcommand. Returns the reason on a refusal. */
export function parseRetentionArgs(argv: readonly string[]): { json: boolean } | { error: string } {
	if (argv.length === 0) return { json: false };
	if (argv.length === 1 && argv[0] === "--json") return { json: true };
	return { error: `unexpected arguments: ${argv.join(" ")}` };
}

/** Depth the cap counts: every non-temp entry of the directory (mirrors `writePending`). Missing dir reads as empty. */
function journalDepth(dir: string): number {
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
		throw error;
	}
	return names.filter((name) => !name.endsWith(".tmp")).length;
}

/** The receipt boundary: parsed once here, consumed as a named shape below. */
interface FlushReceiptShape {
	version?: unknown;
	outcome?: unknown;
	at?: unknown;
	delivered?: unknown;
	failed?: unknown;
	remaining?: unknown;
	detail?: unknown;
}

/**
 * Read one flush receipt strictly. A receipt is written by flush/sync paths (not by this module);
 * this reader only interprets it. Anything missing or malformed reads as `unknown`, never throws for
 * content reasons (an unreadable directory still throws: that is an operator-visible `io` error, not
 * a silent loss).
 */
export function readFlushOutcome(receiptPath: string | undefined): FlushOutcome {
	if (receiptPath === undefined) return { state: "unknown", detail: "no flush receipt yet" };
	let raw: string;
	try {
		raw = readFileSync(receiptPath, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { state: "unknown", detail: "no flush receipt yet" };
		return { state: "unknown", detail: "the flush receipt is unreadable" };
	}
	let value: unknown;
	try {
		value = JSON.parse(raw) as unknown;
	} catch {
		return { state: "unknown", detail: "the flush receipt is not valid JSON" };
	}
	if (typeof value !== "object" || value === null || Array.isArray(value)) return { state: "unknown", detail: "the flush receipt has an unknown shape" };
	const receipt = value as FlushReceiptShape;
	if (receipt.version !== 1) return { state: "unknown", detail: "the flush receipt has an unknown shape" };
	const state = receipt.outcome;
	if (state !== "ok" && state !== "partial" && state !== "failed") return { state: "unknown", detail: "the flush receipt has an unknown outcome" };
	const out: FlushOutcome = { state };
	if (typeof receipt.at === "string" && !Number.isNaN(Date.parse(receipt.at))) out.at = receipt.at;
	for (const key of ["delivered", "failed", "remaining"] as const) {
		const count = receipt[key];
		if (typeof count === "number" && Number.isInteger(count) && count >= 0) out[key] = count;
	}
	if (typeof receipt.detail === "string" && receipt.detail.length > 0) out.detail = receipt.detail.slice(0, MAX_RECEIPT_CHARS);
	return out;
}

/**
 * Read the retention posture. Pure and read-only: it lists the journal directory and parses the
 * optional flush receipt, and writes nothing anywhere.
 */
export function readRetentionStatus(dir: string, nowMs: number, receiptPath?: string): RetentionStatus {
	const depth = journalDepth(dir);
	const listing = listPending(dir);
	const realCorrupt = listing.corrupt.filter((entry) => entry.file !== "(directory)");
	const overflow = listing.corrupt.some((entry) => entry.file === "(directory)");
	let oldest: OldestUnsynced | null = null;
	let neverAttempted = 0;
	for (const item of listing.items) {
		if (item.attempts === 0) neverAttempted++;
		const queuedMs = Date.parse(item.queued_at);
		if (Number.isNaN(queuedMs)) continue;
		if (oldest === null || queuedMs < Date.parse(oldest.queuedAt)) {
			oldest = { kind: item.kind, id: item.id, queuedAt: item.queued_at, ageMs: Math.max(0, nowMs - queuedMs), attempts: item.attempts };
		}
	}
	return {
		depth,
		cap: MAX_PENDING_ITEMS,
		nearFullAt: NEAR_FULL_AT,
		nearFull: depth >= NEAR_FULL_AT,
		full: depth >= MAX_PENDING_ITEMS,
		unsynced: listing.items.length,
		held: listing.items.filter((item) => item.held !== undefined).length,
		neverAttempted,
		corrupt: realCorrupt.length,
		overflow,
		oldest,
		lastFlush: readFlushOutcome(receiptPath),
	};
}

/** JSON-safe view for `--json`: every field the human rendering prints. */
export function retentionStatusView(status: RetentionStatus): Record<string, unknown> {
	return {
		command: "retention",
		depth: status.depth,
		cap: status.cap,
		nearFullAt: status.nearFullAt,
		nearFull: status.nearFull,
		full: status.full,
		unsynced: status.unsynced,
		held: status.held,
		neverAttempted: status.neverAttempted,
		corrupt: status.corrupt,
		overflow: status.overflow,
		oldest: status.oldest,
		lastFlush: status.lastFlush,
	};
}

export function formatAge(ageMs: number): string {
	const seconds = Math.floor(ageMs / 1000);
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 48) return `${hours}h${minutes % 60 === 0 ? "" : `${minutes % 60}m`}`;
	return `${Math.floor(hours / 24)}d${hours % 24 === 0 ? "" : `${hours % 24}h`}`;
}

/** Human rendering: one fact per line, warning lines for near-full/full/overflow/corrupt. */
export function formatRetentionStatus(status: RetentionStatus): string[] {
	const lines = [`pending journal: ${status.depth}/${status.cap} items (near-full at ${status.nearFullAt})`];
	if (status.full) lines.push(`warning: the pending journal is full (${status.depth}/${status.cap}); new records are refused until \`substrate session sync\` delivers some`);
	else if (status.nearFull) lines.push(`warning: the pending journal is near-full (${status.depth}/${status.cap}, alert at ${status.nearFullAt})`);
	else lines.push(`status: ok (${status.cap - status.depth} slot(s) free)`);
	lines.push(`unsynced: ${status.unsynced} item(s), ${status.neverAttempted} never attempted`);
	if (status.held > 0) lines.push(`warning: ${status.held} item(s) held; \`substrate session sync --retry-held\` sends them again`);
	if (status.corrupt > 0 || status.overflow) {
		const overflowNote = status.overflow ? "; more files than the listing reads" : "";
		lines.push(`warning: ${status.corrupt} corrupt journal file(s) skipped, not deleted${overflowNote}`);
	}
	if (status.oldest === null) lines.push("oldest unsynced: none");
	else {
		const oldest = status.oldest;
		lines.push(`oldest unsynced: ${oldest.kind} ${oldest.id} queued ${oldest.queuedAt} (${formatAge(oldest.ageMs)} ago, ${oldest.attempts} attempt(s))`);
	}
	const flush = status.lastFlush;
	if (flush.state === "unknown") lines.push(`last flush: unknown${flush.detail === undefined ? "" : ` (${flush.detail})`}`);
	else {
		const counts = [
			flush.delivered === undefined ? null : `${flush.delivered} delivered`,
			flush.failed === undefined ? null : `${flush.failed} failed`,
			flush.remaining === undefined ? null : `${flush.remaining} remaining`,
		].filter((part): part is string => part !== null);
		lines.push(`last flush: ${flush.state}${flush.at === undefined ? "" : ` at ${flush.at}`}${counts.length === 0 ? "" : ` (${counts.join(", ")})`}${flush.detail === undefined ? "" : `: ${flush.detail}`}`);
	}
	return lines;
}

/** Where a flush/sync path should write the receipt this reader interprets (sibling of the journal dir, never inside it). */
export function defaultReceiptPath(pendingDir: string): string {
	return join(pendingDir, "..", "substrate-last-flush.json");
}

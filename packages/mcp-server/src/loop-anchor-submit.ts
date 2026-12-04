/**
 * GSPL loop gate-batch anchor submission (Phase 5, unit U6): submit one
 * `anchorRecord` (from `loop-notary.ts`) through the existing memo path,
 * and verify the anchor history against the chain (S8 8.2).
 *
 * Gated by `SUBSTRATE_LOOP_ANCHOR` (toggle, default off) and dry-run safe:
 * with the flag off, or `dryRun: true`, the injected submitter is never
 * called and the result is `{ dryRun: true }`. With the flag on, exactly
 * one submission of the record's `rootHex` runs.
 *
 * The actual memo submission stays with the caller: the production
 * submitter wraps the existing anchor path (`anchor.ts`'s `runAnchorJob` /
 * the memo primitives in `packages/ledger`), so this module touches no
 * network itself. A submission failure is returned as `{ error }` — the
 * batch stays in the backlog — and never thrown into the loop.
 *
 * `verifyAnchorHistory` is the first-verify step: it compares the anchors
 * table against an injected chain view (the integration doc records that no
 * devnet anchor has ever been sent) and returns the corrected record per
 * hour, naming every hour it had to correct.
 *
 * The flag parses like `config.ts`'s `toggleOn`: `1`, `true`, `yes` or
 * `on`, any case; anything else (unset included) is off.
 */

import type { LoopAnchorRecord } from "./loop-notary.ts";

/** The switch that enables loop anchor submission; default off. */
export const LOOP_ANCHOR_FLAG = "SUBSTRATE_LOOP_ANCHOR";

/** One memo submission of a gate batch's root; the production one wraps the anchor path. */
export type AnchorSubmitter = (rootHex: string) => Promise<{ signature: string }>;

export interface SubmitAnchorBatchInput {
	/** The memo submitter; never called while the flag is off or `dryRun` is set. */
	submitter: AnchorSubmitter;
	/** The anchor record to submit: its `rootHex` is the memo root. */
	record: LoopAnchorRecord;
	/** Preview: answer `{ dryRun: true }` without calling the submitter. */
	dryRun?: boolean;
	/** Environment to read the flag from; defaults to `process.env`. */
	env?: Record<string, string | undefined>;
}

export interface AnchorSubmitResult {
	/** The memo signature, when a submission ran and succeeded. */
	signature?: string;
	/** The submission failure's message, when a submission ran and failed. */
	error?: string;
	/** True when nothing was sent (flag off or dry-run). */
	dryRun: boolean;
}

/** A switch that is on for `on`, `1`, `true` or `yes` (any case); anything else, unset included, is off. */
function toggleOn(raw: string | undefined): boolean {
	return /^(1|true|yes|on)$/i.test(raw?.trim() ?? "");
}

/**
 * Submit one gate batch's anchor record. Flag off or `dryRun` → no
 * submitter call, `{ dryRun: true }`. Flag on → one submission of the
 * record's `rootHex`, returning its signature; a submitter failure
 * returns `{ error }` and the batch stays in the backlog. Never throws
 * for a submission failure.
 */
export async function submitAnchorBatch(input: SubmitAnchorBatchInput): Promise<AnchorSubmitResult> {
	const env = input.env ?? process.env;
	if (input.dryRun || !toggleOn(env[LOOP_ANCHOR_FLAG])) return { dryRun: true };
	try {
		const { signature } = await input.submitter(input.record.rootHex);
		return { signature, dryRun: false };
	} catch (cause) {
		return { error: cause instanceof Error ? cause.message : String(cause), dryRun: false };
	}
}

/** One anchors-table claim as the history check reads it. */
export interface AnchorHistoryTableRow {
	/** The hour covered, as an ISO string (`period_start`). */
	hour: string;
	/** The table's claim: a row exists naming a landed memo. */
	landed: boolean;
}

/** The chain's answer for one hour, as injected by the caller. */
export interface AnchorHistoryChainCheck {
	/** The hour asked about, as an ISO string (`period_start`). */
	hour: string;
	/** Whether the memo actually landed on chain. */
	landed: boolean;
}

/** One hour as the corrected record now stands. */
export interface AnchorHistoryHour {
	/** The hour, as an ISO string. */
	hour: string;
	/** The corrected verdict: the chain's answer when it answered, else the table's claim. */
	landed: boolean;
	/** True when the table and the chain disagreed and the record was corrected. */
	corrected: boolean;
	/** Why the record was corrected (naming the hour), or null when it was not. */
	correctionCause: string | null;
}

/** The corrected anchor history: per-hour verdicts, check gaps, and whether any anchor ever landed. */
export interface AnchorHistory {
	/** One entry per hour seen in either view, sorted by hour. */
	hours: AnchorHistoryHour[];
	/** Hours with no chain answer (the check gap; the table claim stands). */
	gaps: string[];
	/** Whether any hour's corrected verdict is landed. */
	everLanded: boolean;
}

/**
 * Compare the anchors table against an injected chain view and return the
 * corrected record. The chain is evidence: wherever the chain answered, its
 * verdict wins and any table disagreement is a correction naming the hour.
 * An hour the chain never answered is a gap: the table claim stands
 * uncorrected and the hour is listed in `gaps`. Pure: no network, no clock,
 * no key handling; a malformed input fails open to an empty history.
 */
export function verifyAnchorHistory(
	tableRows: readonly AnchorHistoryTableRow[] | null | undefined,
	chainCheck: readonly AnchorHistoryChainCheck[] | null | undefined,
): AnchorHistory {
	try {
		const table = new Map<string, boolean>();
		for (const row of tableRows ?? []) {
			if (row?.hour) table.set(row.hour, Boolean(row.landed));
		}
		const chain = new Map<string, boolean>();
		for (const check of chainCheck ?? []) {
			if (check?.hour) chain.set(check.hour, Boolean(check.landed));
		}
		const seen = [...new Set([...table.keys(), ...chain.keys()])].sort();
		const gaps: string[] = [];
		const hours: AnchorHistoryHour[] = [];
		let everLanded = false;
		for (const hour of seen) {
			const tableLanded = table.get(hour) ?? false;
			const chainLanded = chain.get(hour);
			if (chainLanded === undefined) {
				gaps.push(hour);
				if (tableLanded) everLanded = true;
				hours.push({ hour, landed: tableLanded, corrected: false, correctionCause: null });
				continue;
			}
			const corrected = chainLanded !== tableLanded;
			if (chainLanded) everLanded = true;
			hours.push({
				hour,
				landed: chainLanded,
				corrected,
				correctionCause: corrected
					? `${hour}: table claims ${tableLanded ? "landed" : "not landed"} but the chain ${chainLanded ? "has the memo" : "has no memo"}`
					: null,
			});
		}
		return { hours, gaps, everLanded };
	} catch {
		return { hours: [], gaps: [], everLanded: false };
	}
}

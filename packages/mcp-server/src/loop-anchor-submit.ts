/**
 * GSPL loop gate-batch anchor submission (Phase 5, unit U6): submit one
 * `anchorRecord` (from `loop-notary.ts`) through the existing memo path.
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

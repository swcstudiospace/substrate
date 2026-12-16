/**
 * `as_of` time-travel recall (v1.17 MF20): what the memory fabric held visible at a past instant.
 *
 * The ordered source is the receipt log (`memory_receipts`, read through `MemoryReceiptLog`). Its order is `recorded_at`, then
 * `bank`, then `dedupe_key`, and a receipt's position in that order is its seq. The table has no seq column (migration step 66 is not
 * changed to add one), so the position is the seq. `as_of_seq` is the highest seq whose receipt was recorded at or before the
 * requested instant, and two receipts recorded at the same instant are ordered by that position.
 *
 * Visibility: an entry is visible at instant T when its receipt was recorded at or before T and it was not superseded at or before
 * T. The supersession time is the `created` instant of the successor whose `supersedes` back-pointer names the entry. The index reads
 * it (`IndexStore.successorCreated`); the write that retires an entry sets both in one transaction, so this is the moment of
 * supersession. No reader follows a `superseded_by` pointer. An entry superseded after T therefore stays visible at T.
 *
 * Excluded at every instant, with no refusal, as live recall excludes them:
 * - a forgotten entry (its `superseded_by` is a forget tombstone, `isForgetMarker`): forget is retroactive, so an as_of never shows it;
 * - a superseded entry whose successor the caller may not read: the successor's visibility is checked before its `created` is read,
 *   so no instant of an unreadable successor is ever returned, and the entry is hidden at every instant.
 * A superseded entry whose successor cannot be determined at all (no single successor names it) is not guessed: an answer that would
 * show it is refused `supersession-unknown`.
 *
 * Verification runs before any item is returned, over every visible receipt. Each visible receipt is checked against its own ledger
 * record: its ledger write must exist under its dedupe key and name its entry (`chain-broken` otherwise, including an entry that is
 * gone), its ledger hash must equal the receipt's, and the entry's content must still recompute to that hash (`receipt-unverified`
 * otherwise). The first fault refuses the whole answer; no partial answer is returned.
 *
 * Deviation, stated plainly: `as_of` is a cut of the receipts log, not a cut of a global chain, and this module does NOT walk each
 * session's chain. The Greptime chain is per session, but receipts carry no session column, so a per-session walk needs a schema
 * change and is deferred. What is verified is each visible receipt against its ledger record, which is the check the brief asked for.
 * Refusal reasons say only that a link, a receipt or a supersession does not hold; they never name another caller's content.
 *
 * Every port call has a deadline (`timeoutMs`). A port that times out or throws yields `unavailable`, which the tool handler
 * serves as an error (`isError`); there is no fallback to the live answer, because a live answer is not a past view and must
 * never stand in for one. It never receives a half-built past view either. Candidates pass through `visibleToCaller` before they can appear.
 *
 * Flag `SUBSTRATE_RECALL_AS_OF` (default off). Off: a request carrying `as_of` is refused with `as-of-disabled`, with nothing read.
 * An absent `as_of` is `absent`, and the caller runs today's live recall untouched.
 * Candidate truncation fails closed: when the index search hits {@link ASOF_CANDIDATE_LIMIT} and more matches exist, the answer is `unavailable`, never `answered` with the full-log `as_of_seq`/`chain_head` the truncated view does not support.
 */
import { redact } from "./redact.ts";
import { visibleToCaller, type MemoryCaller } from "./memory-policy.ts";
import { UNTRUSTED_MEMORY_NOTICE, type RecallInput } from "./memory-recall.ts";
import type { LoggedReceipt } from "./memory-receipts-store.ts";
import { SYSTEM_TIMERS, withDeadline, type TimerSeam } from "./recall-snapshot.ts";

/**
 * What the index establishes about a candidate's supersession. `none`: never superseded. `at`: superseded at this instant, the `created`
 * of the successor that names it. `unknown`: superseded, but no single successor names it, so the instant is not established.
 * `hidden`: superseded by a successor the caller may not read; no instant is read or returned. `forgotten`: a forget tombstone.
 */
export type AsOfSupersession =
	| { state: "none" }
	| { state: "at"; at: string }
	| { state: "unknown" }
	| { state: "hidden"; at?: string }
	| { state: "forgotten" };

/** A candidate entry the query matched, superseded entries included, as the index holds it. */
export interface AsOfCandidate {
	id: string;
	text: string;
	scope?: string | undefined;
	repo?: string | null | undefined;
	supersession: AsOfSupersession;
}

/** The ports a time-travel recall reads through. Each is injected; this module reads no store itself. */
export interface AsOfDeps {
	/** `SUBSTRATE_RECALL_AS_OF`, as the config parsed it. Off: a present `as_of` is refused with `as-of-disabled`, and no port is read. */
	enabled: boolean;
	/** The receipt log, in log order (`MemoryReceiptLog.list`). */
	readReceiptLog(): Promise<LoggedReceipt[]>;
	/** Entries the index holds that match `query`, superseded ones included. `caller` is passed so supersession is read only for what it may see. */
	searchCandidates(query: string, caller: MemoryCaller): Promise<AsOfCandidate[]>;
	/** Whether the entry `entryId` recomputes to `eventHash`; null when that entry does not exist. */
	ledgerDigest(entryId: string, eventHash: string): Promise<boolean | null>;
	/** The clock, in epoch milliseconds. A requested instant after it is rejected. */
	now(): number;
	/** The deadline of each port call. */
	timeoutMs: number;
	timers?: TimerSeam;
}

/** One memory visible at the requested instant: its text, redacted, and the seq and receipt time it was logged under. */
export interface AsOfItem {
	id: string;
	text: string;
	seq: number;
	/** When its receipt was recorded, ISO. */
	at: string;
}

export type AsOfRejectReason = "as-of-disabled" | "as-of-invalid" | "as-of-future" | "query-missing";

/**
 * Why a whole answer is refused: a link of the chain is missing, a receipt does not match its ledger record, or a visible item was
 * superseded at an instant that cannot be established.
 */
export type AsOfRefusal = "chain-broken" | "receipt-unverified" | "supersession-unknown";

export type AsOfResult =
	| { state: "answered"; as_of: string; items: AsOfItem[]; as_of_seq: number; chain_head: string | null; notice: string }
	| { state: "rejected"; reason: AsOfRejectReason }
	| { state: "refused"; reason: AsOfRefusal }
	| { state: "unavailable"; reason: string };

/** What the handler gets back: `absent` when the request named no `as_of`, so the live recall runs unchanged. */
export type AsOfAnswer = AsOfResult | { state: "absent" };

/** More than this many index candidates matching the query fails closed as `unavailable`; the cap alone never implies a complete view. */
export const ASOF_CANDIDATE_LIMIT = 500;

/** Strict ISO 8601 with a time and a zone. A date alone is not an instant to time-travel to. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Answers one `memory_recall` request that may carry `as_of`. Absent `as_of` is `absent`, which keeps the live path byte-identical.
 * With the flag off (`deps.enabled`, from the config) a present `as_of` is refused, never silently answered live, and no port is read.
 */
export async function answerMemoryRecall(input: RecallInput, caller: MemoryCaller, deps: AsOfDeps): Promise<AsOfAnswer> {
	if (input.as_of === undefined) return { state: "absent" };
	if (!deps.enabled) return { state: "rejected", reason: "as-of-disabled" };
	if (typeof input.as_of !== "string") return { state: "rejected", reason: "as-of-invalid" };
	return recallAsOf({ asOf: input.as_of, query: typeof input.query === "string" ? input.query : "", caller }, deps);
}

/**
 * The memory visible to `caller` at `asOf`, with the receipt seq and head it was read at. Pure over its ports: it touches no store
 * and no flag. See the module header for the visibility rule and the verification.
 */
export async function recallAsOf(request: { asOf: string; query: string; caller: MemoryCaller }, deps: AsOfDeps): Promise<AsOfResult> {
	if (request.query.trim() === "") return { state: "rejected", reason: "query-missing" };
	const asOfMs = ISO_INSTANT.test(request.asOf) ? Date.parse(request.asOf) : Number.NaN;
	if (!Number.isFinite(asOfMs)) return { state: "rejected", reason: "as-of-invalid" };
	if (asOfMs > deps.now()) return { state: "rejected", reason: "as-of-future" };
	const asOf = new Date(asOfMs).toISOString();

	const timers = deps.timers ?? SYSTEM_TIMERS;
	let log: LoggedReceipt[];
	let candidates: AsOfCandidate[];
	try {
		[log, candidates] = await Promise.all([
			withDeadline(deps.readReceiptLog(), deps.timeoutMs, timers, "receipt log read"),
			withDeadline(deps.searchCandidates(request.query, request.caller), deps.timeoutMs, timers, "index search"),
		]);
	} catch (cause) {
		return { state: "unavailable", reason: redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200) };
	}

	if (candidates.length > ASOF_CANDIDATE_LIMIT) return { state: "unavailable", reason: `index candidate window truncated: more than ${ASOF_CANDIDATE_LIMIT} entries match the query, so no complete historical view can be claimed` };
	const order = logOrderFault(log);
	if (order !== null) return { state: "unavailable", reason: `receipt log does not verify: ${order}` };
	const visible = log.flatMap((receipt, index) => (Date.parse(receipt.recorded_at) <= asOfMs ? [{ receipt, seq: index + 1 }] : []));

	const supersededMs = new Map<string, number>();
	const unknownSupersession = new Set<string>();
	const visibleCandidates = new Map<string, AsOfCandidate>();
	const hiddenWithTime = new Map<string, number>();
	const noRead = new Set<string>();
	for (const candidate of candidates) {
		if (!visibleToCaller(candidate.scope, candidate.repo ?? null, request.caller)) {
			if (candidate.supersession.state === "forgotten" || candidate.supersession.state === "hidden" || candidate.supersession.state === "unknown" || candidate.supersession.state === "at") noRead.add(candidate.id);
			continue;
		}
		if (candidate.supersession.state === "forgotten") continue;
		if (candidate.supersession.state === "hidden") {
			if (candidate.supersession.at === undefined) continue;
			const at = Date.parse(candidate.supersession.at);
			if (!Number.isFinite(at)) continue;
			hiddenWithTime.set(candidate.id, at);
			visibleCandidates.set(candidate.id, candidate);
			supersededMs.set(candidate.id, at);
			continue;
		}
		visibleCandidates.set(candidate.id, candidate);
		if (candidate.supersession.state === "unknown") unknownSupersession.add(candidate.id);
		if (candidate.supersession.state !== "at") continue;
		const at = Date.parse(candidate.supersession.at);
		if (!Number.isFinite(at)) return { state: "unavailable", reason: `supersession of ${candidate.id} has no valid time` };
		supersededMs.set(candidate.id, at);
	}
	// Correct scoping: only caller-visible, query-matched, non-superseded-before-instant receipts are verified. Private,
	// forgotten, hidden-after-instant, superseded-after-instant and query-mismatched receipts never refuse.
	const callerVisible = visible.filter((v) => v.receipt.entry_id !== null && visibleCandidates.has(v.receipt.entry_id));
	const returnedReceipts: LoggedReceipt[] = [];
	const items: AsOfItem[] = [];
	for (const { receipt, seq } of callerVisible) {
		const candidate = visibleCandidates.get(receipt.entry_id as string);
		if (candidate === undefined) continue;
		const replacedAt = supersededMs.get(candidate.id);
		if (replacedAt !== undefined && replacedAt <= asOfMs) continue;
		items.push({ id: candidate.id, text: redact(candidate.text), seq, at: receipt.recorded_at });
		returnedReceipts.push(receipt);
	}
	// A visible item superseded at an unknown instant cannot be shown or hidden correctly, so the whole answer is refused.
	for (const { receipt } of visible) {
		if (receipt.entry_id !== null && unknownSupersession.has(receipt.entry_id)) return { state: "refused", reason: "supersession-unknown" };
	}
	let refusal: AsOfRefusal | null = null;
	try {
		refusal = await verifyLinks(returnedReceipts, deps, timers);
	} catch (cause) {
		return { state: "unavailable", reason: redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200) };
	}
	if (refusal !== null) return { state: "refused", reason: refusal };
	// as_of_seq/chain_head: highest seq among caller-visible receipts at or before as_of, independent of query.
	// Known-private/forbidden and forgotten-hidden are skipped; receipts with no candidate are assumed visible for head,
	// so a public non-matching receipt still advances the head while a known-private one does not.
	const head = [...visible].reverse().find(({ receipt }) => {
		if (receipt.entry_id === null) return true;
		const cand = candidates.find((c) => c.id === receipt.entry_id);
		if (cand === undefined) return true;
		if (!visibleToCaller(cand.scope, cand.repo ?? null, request.caller)) return false;
		if (cand.supersession.state === "forgotten") return false;
		if (cand.supersession.state === "hidden") {
			if (cand.supersession.at === undefined) return false;
			const at = Date.parse(cand.supersession.at);
			if (!Number.isFinite(at) || at <= asOfMs) return false;
			return true;
		}
		return true;
	}) ?? callerVisible.at(-1);
	return {
		state: "answered",
		as_of: asOf,
		items,
		as_of_seq: head === undefined ? 0 : head.seq,
		chain_head: head?.receipt.event_hash ?? null,
		notice: UNTRUSTED_MEMORY_NOTICE,
	};
}

/** Null when the log is in (recorded_at, bank, dedupe_key) order and every instant parses; otherwise the first fault. */
function logOrderFault(log: readonly LoggedReceipt[]): string | null {
	for (let index = 0; index < log.length; index += 1) {
		const current = log[index];
		if (current === undefined) continue;
		if (!Number.isFinite(Date.parse(current.recorded_at))) return `receipt ${index + 1} has no valid time`;
		const previous = index === 0 ? undefined : log[index - 1];
		if (previous !== undefined && compareLogOrder(previous, current) > 0) return `receipt ${index + 1} is out of order`;
	}
	return null;
}

function compareLogOrder(a: LoggedReceipt, b: LoggedReceipt): number {
	const byTime = Date.parse(a.recorded_at) - Date.parse(b.recorded_at);
	if (byTime !== 0) return byTime;
	if (a.bank !== b.bank) return a.bank < b.bank ? -1 : 1;
	if (a.dedupe_key === b.dedupe_key) return 0;
	return a.dedupe_key < b.dedupe_key ? -1 : 1;
}

/**
 * Checks each visible receipt against its ledger record and returns the first refusal, or null when every link holds. A receipt
 * with no ledger write, or a write that names no entry, is `chain-broken`; a ledger hash that differs from the receipt, or an
 * entry whose content no longer recomputes to it, is `receipt-unverified`. Digests are read in parallel, each under a deadline; a
 * deadline or a throw propagates to the caller as `unavailable`.
 */
async function verifyLinks(receipts: readonly LoggedReceipt[], deps: AsOfDeps, timers: TimerSeam): Promise<AsOfRefusal | null> {
	const linked: Array<{ receipt: LoggedReceipt; entryId: string }> = [];
	for (const receipt of receipts) {
		if (receipt.entry_id === null || receipt.entry_hash === null) return "chain-broken";
		if (receipt.entry_hash !== receipt.event_hash) return "receipt-unverified";
		linked.push({ receipt, entryId: receipt.entry_id });
	}
	const digests = await Promise.all(
		linked.map(({ receipt, entryId }) => withDeadline(deps.ledgerDigest(entryId, receipt.event_hash), deps.timeoutMs, timers, "ledger digest read")),
	);
	for (const digest of digests) {
		if (digest === null) return "chain-broken";
		if (!digest) return "receipt-unverified";
	}
	return null;
}

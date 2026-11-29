/**
 * Cross-layer reconciliation core (Phase 78, D78-1 to D78-4, D78-9).
 *
 * Pure: no I/O. The readers in `reconcile-read.ts` build the inputs, and this
 * module decides drift and shapes the report. Every output is sorted by key
 * (byte order), so the same inputs always produce the same report.
 *
 * Lease drift compares identity only. Expiry is never an input (D78-2): an
 * expired hold that has not been reaped yet is not drift, and a free key on
 * both sides is not drift.
 */
import { detectForks, envelopeIdempotencyKey } from "./event.ts";

/**
 * Wave 3 sole-fabric rule: every reconcile read and write carries this
 * envelope, and it is the envelope the write path already uses — never a
 * second ordering, dedup or replay scheme. `doc_id` names the reconcile
 * document, `seq` is the run's per-document sequence, and `arrived_ts` is
 * stamped by the reader at ingest time (a caller clock is never trusted for
 * arrival order). Per-document ordering is by `seq`: the write path never
 * reorders, and readers flag a row whose `seq` falls behind its document's
 * watermark as late (accepted, never dropped).
 */
export interface ReconcileEnvelope {
	doc_id: string;
	seq: number;
	arrived_ts: string;
}

/** The document id every reconcile run reads and writes under. */
export const RECONCILE_RUN_DOC_ID = "reconcile.report";

/** The document id a repair's compensating event carries. */
export const RECONCILE_REPAIR_DOC_ID = "reconcile.repair";

/** Build the envelope a run stamps on its reads and writes. `seq` truncates the way `step` does. */
export function reconcileEnvelope(seq: number, arrivedTs: string, docId: string = RECONCILE_RUN_DOC_ID): ReconcileEnvelope {
	return { doc_id: docId, seq: Math.trunc(seq), arrived_ts: arrivedTs };
}

/**
 * The idempotency key a reconcile write carries: `doc_id:seq` through the
 * envelope's own lookup — the same `_ik` semantics the write path already
 * enforces (first write wins, a replay is a no-op). A retried reconcile with
 * the same envelope therefore changes nothing and spends nothing.
 */
export function reconcileIdempotencyKey(envelope: Pick<ReconcileEnvelope, "doc_id" | "seq">): string {
	return (
		envelopeIdempotencyKey({ idempotency_key: undefined, doc_id: envelope.doc_id, seq: envelope.seq }) ??
		`${envelope.doc_id}:${Math.trunc(envelope.seq)}`
	);
}

/** One ledger row's envelope reference: the row id and the document position it arrived with. */
export interface EnvelopedRowRef {
	id: string;
	doc_id: string;
	seq: number;
}

/**
 * The late rows among `rows`: every row whose `seq` falls behind its own
 * document's tip (the document's maximum `seq`). Late rows are accepted —
 * the flag is derived at read time, so the write path never reorders. The
 * check is order-independent, so newest-first ledger pages and oldest-first
 * arrivals flag the same rows. Returns the row ids, in input order. The
 * input is never mutated.
 */
export function lateReconcileIds(rows: readonly EnvelopedRowRef[]): string[] {
	const tip = new Map<string, number>();
	for (const row of rows) {
		const seen = tip.get(row.doc_id);
		if (seen === undefined || row.seq > seen) tip.set(row.doc_id, row.seq);
	}
	return rows.filter((row) => row.seq < (tip.get(row.doc_id) ?? row.seq)).map((row) => row.id);
}

/**
 * A read-time view of enveloped rows in per-document `seq` order. Returns a
 * new array; the input (arrival order, which is what the write path keeps)
 * is never mutated.
 */
export function orderEnvelopedForRead<T extends EnvelopedRowRef>(rows: readonly T[]): T[] {
	return [...rows].sort(
		(a, b) => (a.doc_id < b.doc_id ? -1 : a.doc_id > b.doc_id ? 1 : a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
	);
}

/**
 * The forked branches among reconcile events: every event whose `prev` was
 * already claimed by an earlier event, in input order. Both branches are
 * kept — the result only flags the second claimants so a reader can mark
 * them, mirroring the fork-resolution rule. Resolution is a new event, never
 * a mutation.
 */
export function detectReconcileForks<T extends { hash: string; prev: string | null }>(events: T[]): T[] {
	return detectForks(events);
}

/** The three stores the reconcile compares. */
export type Layer = "ledger" | "index" | "cache";

/** A lease hold: who holds the node and at which epoch. `null` means free. */
export type LeaseHold = { surface: string; session_id: string; epoch: number } | null;

/** One mismatch. `key` is the lease key, the entry id, or the cache key. */
export interface Finding {
	comparison: "lease" | "memory" | "generation";
	key: string;
	detail: string;
}

/** The read-only reconcile report (`substrate.reconcile.report.v1`). */
export interface Report {
	schema: "substrate.reconcile.report.v1";
	generated_at: string;
	window_hours: number;
	counts: Record<string, number>;
	truncated: Record<string, boolean>;
	unchecked_memory_rows: number;
	/** Layers the run did not check; see `ReportInput.unchecked_layers`. */
	unchecked_layers: Layer[];
	findings: Finding[];
	first: { lease: Finding | null; memory: Finding | null; generation: Finding | null };
	clean: boolean;
	/** The run's envelope, echoed on the write so a replay carries the same `doc_id:seq`. Absent for runs made without one. */
	envelope?: ReconcileEnvelope | undefined;
	/** Ledger row ids flagged late by per-document `seq` during the run's reads. Accepted, never dropped. */
	late?: string[] | undefined;
}

/** Everything `buildReport` needs. `findings` may mix comparisons. */
export interface ReportInput {
	generated_at: string;
	window_hours: number;
	counts: Record<string, number>;
	truncated: Record<string, boolean>;
	unchecked_memory_rows: number;
	/** Layers the run did not check. `cache` when the cache is off: its counts are absent, so the layer is named here instead. */
	unchecked_layers: Layer[];
	findings: readonly Finding[];
	/** The run's envelope, echoed onto the report when the run carries one. */
	envelope?: ReconcileEnvelope | undefined;
	/** Ledger row ids the run's reads flagged late. */
	late?: readonly string[] | undefined;
}

/** Cache key prefix for generation counters: `substrate:v1` + `gen:graph:<id>`. */
const GENERATION_KEY_PREFIX = "substrate:v1:gen:graph:";

/** Tie-break order between comparisons that share a key. */
const COMPARISON_RANK: Record<Finding["comparison"], number> = {
	lease: 0,
	memory: 1,
	generation: 2,
};

function byteOrder(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function holdLabel(hold: NonNullable<LeaseHold>): string {
	return `surface=${hold.surface} session=${hold.session_id} epoch=${hold.epoch}`;
}

/**
 * Compare lease identity between the ledger's view and the index's view.
 *
 * Covers every key present on either side. Drift is: ledger held and index
 * free; index held and ledger free; or both held with a different surface,
 * session or epoch. Both free is not drift.
 *
 * @param ledger - key `graph_id/node_id` to the ledger's latest hold (or `null`).
 * @param index - key `graph_id/node_id` to the index's hold (or `null`).
 * @returns findings sorted by key.
 */
export function compareLeases(
	ledger: ReadonlyMap<string, LeaseHold>,
	index: ReadonlyMap<string, LeaseHold>,
): Finding[] {
	const findings: Finding[] = [];
	const keys = [...new Set([...ledger.keys(), ...index.keys()])].sort(byteOrder);
	for (const key of keys) {
		const held = ledger.get(key) ?? null;
		const indexed = index.get(key) ?? null;
		if (held === null && indexed === null) continue;
		if (held !== null && indexed === null) {
			findings.push({
				comparison: "lease",
				key,
				detail: `ledger holds ${holdLabel(held)}; index is free`,
			});
		} else if (held === null && indexed !== null) {
			findings.push({
				comparison: "lease",
				key,
				detail: `index holds ${holdLabel(indexed)}; ledger is free`,
			});
		} else if (held !== null && indexed !== null) {
			if (
				held.surface !== indexed.surface ||
				held.session_id !== indexed.session_id ||
				held.epoch !== indexed.epoch
			) {
				findings.push({
					comparison: "lease",
					key,
					detail: `identity differs: ledger ${holdLabel(held)}; index ${holdLabel(indexed)}`,
				});
			}
		}
	}
	return findings;
}

/**
 * Compare memory writes in both directions over the window.
 *
 * `index` holds the entry ids of `memory_entries` rows created in the window.
 * `ledger` holds the entry ids of accepted memory audit events in the window.
 *
 * @returns findings sorted by entry id.
 */
export function compareMemory(
	index: ReadonlySet<string>,
	ledger: ReadonlySet<string>,
): Finding[] {
	const keys = [...new Set([...index, ...ledger])].sort(byteOrder);
	const findings: Finding[] = [];
	for (const key of keys) {
		const inIndex = index.has(key);
		const inLedger = ledger.has(key);
		if (inIndex && !inLedger) {
			findings.push({
				comparison: "memory",
				key,
				detail: "index memory row has no accepted audit event in the window",
			});
		} else if (!inIndex && inLedger) {
			findings.push({
				comparison: "memory",
				key,
				detail: "accepted audit event has no index memory row in the window",
			});
		}
	}
	return findings;
}

/**
 * Find generation counters whose graph is absent from `graph_index`.
 *
 * @param genGraphIds - graph ids that have a `gen:graph:<id>` counter in the cache.
 * @param indexGraphIds - graph ids present in `graph_index`.
 * @returns one orphan finding per counter, keyed `substrate:v1:gen:graph:<id>`, sorted by key.
 */
export function compareGenerations(
	genGraphIds: ReadonlySet<string>,
	indexGraphIds: ReadonlySet<string>,
): Finding[] {
	return [...genGraphIds]
		.filter((id) => !indexGraphIds.has(id))
		.sort(byteOrder)
		.map((id) => ({
			comparison: "generation" as const,
			key: `${GENERATION_KEY_PREFIX}${id}`,
			detail: `generation counter for graph ${id} has no graph_index row`,
		}));
}

/**
 * Assemble the report from the comparison findings and the layer counts.
 *
 * Findings are sorted by key, with comparison rank and detail as tie-breaks.
 * `first` is the first finding of each comparison in that order. `clean` is
 * true only when there are no findings and no truncation flag is set.
 *
 * @param input - the counts, truncation flags and findings to report.
 * @returns the report; the input is not mutated.
 */
export function buildReport(input: ReportInput): Report {
	const findings = [...input.findings].sort(
		(a, b) =>
			byteOrder(a.key, b.key) ||
			COMPARISON_RANK[a.comparison] - COMPARISON_RANK[b.comparison] ||
			byteOrder(a.detail, b.detail),
	);
	const firstOf = (comparison: Finding["comparison"]): Finding | null =>
		findings.find((finding) => finding.comparison === comparison) ?? null;
	const anyTruncated = Object.values(input.truncated).some(Boolean);
	return {
		schema: "substrate.reconcile.report.v1",
		generated_at: input.generated_at,
		window_hours: input.window_hours,
		counts: Object.fromEntries(Object.entries(input.counts).sort(([a], [b]) => byteOrder(a, b))),
		truncated: Object.fromEntries(Object.entries(input.truncated).sort(([a], [b]) => byteOrder(a, b))),
		unchecked_memory_rows: input.unchecked_memory_rows,
		unchecked_layers: input.unchecked_layers,
		findings,
		first: {
			lease: firstOf("lease"),
			memory: firstOf("memory"),
			generation: firstOf("generation"),
		},
		clean: findings.length === 0 && !anyTruncated,
		...(input.envelope !== undefined ? { envelope: { ...input.envelope } } : {}),
		...(input.late !== undefined ? { late: [...input.late] } : {}),
	};
}

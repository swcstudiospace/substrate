/**
 * Backlog enumeration (D5).
 *
 * Pure classifier over injected corpus manifest records. It reads no files and
 * touches no services: the caller supplies records and the current timestamp,
 * this module splits each corpus into due / degraded / never-arrived / healthy.
 *
 * Classification (the due/degraded/never-arrived ledger):
 * - `not-due`       `dueAtTsMs > nowTsMs`: not in the backlog yet.
 * - `never-arrived` due and `arrivedTsMs === null`: ingestion never landed.
 * - `healthy`       due, arrived, provenance `real-model`, accepted.
 * - `degraded`      due and arrived but NOT healthy: bypass-accepted docs,
 *   docs recorded with provenance `degraded`, docs that arrived with null
 *   provenance (indexed while the bypass served, before the D3 provenance
 *   header existed — pre-provenance damage, part of the ledger), and docs
 *   that arrived but were not accepted.
 *
 * Invariant per corpus: `due === degraded + neverArrived + healthy`, never
 * negative. `enumerateBacklog` throws if the invariant would break instead of
 * emitting a ledger that does not add up.
 */

export type Provenance = "real-model" | "bypass" | "degraded" | null;

export interface BacklogRecord {
	/** Corpus the document belongs to (one dataset per corpus, see docs/corpus.md). */
	corpus: string;
	/** Stable document identity within the corpus. */
	docId: string;
	/** Epoch ms when the document became due. */
	dueAtTsMs: number;
	/** Epoch ms when the document arrived at the plane, or null when it never did. */
	arrivedTsMs: number | null;
	/** Extraction provenance, or null when the record predates provenance. */
	provenance: Provenance;
	/** Whether the plane accepted the document. */
	accepted: boolean;
}

export type BacklogClass = "healthy" | "degraded" | "never-arrived" | "not-due";

export interface CorpusCounts {
	total: number;
	notDue: number;
	due: number;
	degraded: number;
	neverArrived: number;
	healthy: number;
}

export interface CorpusBacklog {
	corpus: string;
	/** Surface fields so a row can be rendered without unpacking `counts`. */
	due: number;
	degraded: number;
	neverArrived: number;
	healthy: number;
	counts: CorpusCounts;
}

/** Classify one record at `nowTsMs`. Pure; no clock, no I/O. */
export function classifyRecord(record: BacklogRecord, nowTsMs: number): BacklogClass {
	if (record.dueAtTsMs > nowTsMs) return "not-due";
	if (record.arrivedTsMs === null) return "never-arrived";
	if (record.provenance === "real-model" && record.accepted) return "healthy";
	return "degraded";
}

/**
 * Enumerate the backlog per corpus, sorted by corpus name. Records are not
 * mutated. Throws on a violated invariant (fail-closed ledger).
 */
export function enumerateBacklog(records: readonly BacklogRecord[], nowTsMs: number): CorpusBacklog[] {
	const byCorpus = new Map<string, CorpusCounts>();
	for (const record of records) {
		let entry = byCorpus.get(record.corpus);
		if (entry === undefined) {
			entry = { total: 0, notDue: 0, due: 0, degraded: 0, neverArrived: 0, healthy: 0 };
			byCorpus.set(record.corpus, entry);
		}
		entry.total += 1;
		switch (classifyRecord(record, nowTsMs)) {
			case "not-due":
				entry.notDue += 1;
				break;
			case "never-arrived":
				entry.due += 1;
				entry.neverArrived += 1;
				break;
			case "healthy":
				entry.due += 1;
				entry.healthy += 1;
				break;
			case "degraded":
				entry.due += 1;
				entry.degraded += 1;
				break;
		}
	}
	const corpora = [...byCorpus.keys()].sort();
	return corpora.map((corpus) => {
		const counts = byCorpus.get(corpus) as CorpusCounts;
		const reconciled = counts.due === counts.degraded + counts.neverArrived + counts.healthy;
		const nonNegative = [counts.total, counts.notDue, counts.due, counts.degraded, counts.neverArrived, counts.healthy].every(
			(n) => n >= 0,
		);
		if (!reconciled || !nonNegative) {
			throw new Error(`backlog invariant violated for corpus ${corpus}`);
		}
		return { corpus, due: counts.due, degraded: counts.degraded, neverArrived: counts.neverArrived, healthy: counts.healthy, counts };
	});
}

/**
 * The extraction audit: the corpus side of the extraction contract (KB Module Programme Wave 2).
 *
 * The failure this closes: a document can sit in the plane as "processed" while its extraction is
 * empty or degraded. The LightRAG LLM bridge, when its own circuit breaker is open (subscription
 * exhausted), deliberately serves an empty extraction whose entity descriptions carry the
 * `<|COMPLETE|>` sentinel; LightRAG graphs it without complaint, and before this module substrate
 * never looked. The document then answers queries with nothing — silently.
 *
 * The audit probes each active manifest row through the plane's own query path (local mode,
 * context-only) using the document's name as the question, and classifies what comes back:
 *
 *   - `verified` — the context names at least one extracted entity and carries no sentinel.
 *   - `quarantined` / `empty-extraction` — the context names no entity at all.
 *   - `quarantined` / `degraded-extraction` — the sentinel appears anywhere in the context.
 *   - `unknown` — the probe itself failed; the row is left exactly as it was. No evidence, no verdict.
 *
 * A verdict is written to the row's yield sidecar (migration step 64) and counted in corpus status.
 * Quarantine is a label, never a delete: the row and its plane document stay, and a later audit
 * that finds real extraction clears the row back to `verified` — that is the retry.
 *
 * Known limit, stated plainly: the probe asks about the document by name, so a document whose
 * extracted entities share no vocabulary with its name can be quarantined in error. That is why
 * quarantine is a visible, reversible label for an operator to review, not a removal.
 */
import type { LightragConfig } from "../config.ts";
import type { FetchLike } from "../planes/lightrag.ts";
import { documentName, queryWithGraph } from "../planes/lightrag.ts";
import type { CorpusStore, ManifestRow, YieldState } from "./store.ts";

/** The closed set of markers a degraded extraction leaves in graph text. Extend only with evidence of a new one. */
export const EXTRACTION_SENTINELS: readonly string[] = ["<|COMPLETE|>"];

/** Why a row was quarantined: nothing was extracted, or what was extracted is the bridge's degraded marker. */
export type YieldReason = "empty-extraction" | "degraded-extraction";

/** What one probe of one document found. `unknown` carries the probe's failure reason and writes nothing. */
export type YieldVerdict =
	| { state: "verified" }
	| { state: "quarantined"; reason: YieldReason }
	| { state: "unknown"; reason: string };

/** The evidence a probe returns: how many entities the context names, and whether a sentinel rides in it. */
export interface YieldEvidence {
	entities: number;
	sentinel: boolean;
}

/**
 * Count the entities a context-only reply names and scan it for a degraded-extraction sentinel.
 * The context renders each entity as a JSON object with an `"entity"` key; relations use
 * `"entity1"`/`"entity2"` and are not counted here.
 */
export function readYieldEvidence(contextText: string): YieldEvidence {
	const entities = (contextText.match(/"entity"\s*:/g) ?? []).length;
	const sentinel = EXTRACTION_SENTINELS.some((marker) => contextText.includes(marker));
	return { entities, sentinel };
}

/** The contract itself, as a pure decision: sentinel first (degraded beats empty), then yield, else verified. */
export function classifyYield(evidence: YieldEvidence): { state: YieldState; reason: YieldReason | null } {
	if (evidence.sentinel) return { state: "quarantined", reason: "degraded-extraction" };
	if (evidence.entities === 0) return { state: "quarantined", reason: "empty-extraction" };
	return { state: "verified", reason: null };
}

/** The question the audit asks about one document: its plane name, extension and separators flattened to words. */
export function probeQuestion(row: Pick<ManifestRow, "path">): string {
	return documentName(row.path)
		.replace(/\.[a-z0-9]+$/i, "")
		.replace(/[_-]+/g, " ")
		.trim();
}

/** One document probed through the plane's query path. A failed probe is `unknown`, never a verdict. */
export async function probeDocumentYield(
	config: LightragConfig,
	row: Pick<ManifestRow, "path">,
	fetchImpl: FetchLike = fetch,
	timeoutMs = 150_000,
): Promise<YieldVerdict> {
	const answered = await queryWithGraph(config, probeQuestion(row), fetchImpl, { mode: "local", topK: 5, timeoutMs });
	if (!answered.ok) return { state: "unknown", reason: answered.reason };
	const evidence = readYieldEvidence(answered.chunks.map((chunk) => chunk.content).join("\n"));
	const classified = classifyYield(evidence);
	return classified.state === "verified" ? { state: "verified" } : { state: "quarantined", reason: classified.reason ?? "empty-extraction" };
}

/** The four counts an audit run reports; `audited` is always verified + quarantined + unknown. */
export interface ExtractionAuditSummary {
	audited: number;
	verified: number;
	quarantined: number;
	unknown: number;
	/** Rows with no plane document: nothing to probe, counted apart so the four-way sum stays exact. */
	skipped: number;
	byReason: Record<YieldReason, number>;
}

/**
 * Audit up to `limit` active manifest rows, writing each verdict to its row's yield sidecar.
 * Sequential on purpose: every probe is a bridge LLM call, and the bridge queue is two workers —
 * the audit backpressures itself rather than flooding the extraction path it is checking.
 * A sidecar write that reports no row (tombstoned mid-run) counts as unknown: the audit reached
 * a verdict it could not record, and says so instead of claiming it.
 */
export async function auditExtractionYield(
	deps: { store: CorpusStore; config: LightragConfig; fetchImpl?: FetchLike; timeoutMs?: number },
	limit: number,
): Promise<ExtractionAuditSummary> {
	const { rows, truncated } = await deps.store.activeRows(limit);
	if (truncated) throw new Error(`corpus-extraction-audit: active manifest exceeds limit ${limit}: refusing to audit a prefix as the whole corpus`);
	const summary: ExtractionAuditSummary = {
		audited: 0,
		verified: 0,
		quarantined: 0,
		unknown: 0,
		skipped: 0,
		byReason: { "empty-extraction": 0, "degraded-extraction": 0 },
	};
	for (const row of rows) {
		if (row.documentId === null) {
			summary.skipped += 1;
			continue;
		}
		const verdict = await probeDocumentYield(deps.config, row, deps.fetchImpl, deps.timeoutMs);
		summary.audited += 1;
		if (verdict.state === "unknown") {
			summary.unknown += 1;
			continue;
		}
		const recorded = await deps.store.markYield({
			repo: row.repo,
			path: row.path,
			yieldState: verdict.state,
			yieldReason: verdict.state === "quarantined" ? verdict.reason : null,
		});
		if (!recorded) {
			summary.unknown += 1;
			continue;
		}
		if (verdict.state === "verified") {
			summary.verified += 1;
		} else {
			summary.quarantined += 1;
			summary.byReason[verdict.reason] += 1;
		}
	}
	return summary;
}

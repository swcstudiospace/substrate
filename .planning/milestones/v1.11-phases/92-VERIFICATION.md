# Phase 92 VERIFICATION — Projection contract, consumer side: COMPLETE

Branch `gsd/v1-11-92-projection` (from main). Units: U1 header parse, U2 provenance store, U3 drift kernel, archive-spec mirror, Wave 2 wiring + census, Wave 3 store flip. tsc clean; 284/284 across 9 suites.

## Criterion-by-criterion evidence

1. **Header read**: `parseProjectionHeader` (total, never throws) reads runtimeId/seq/checksum/generated-at/correlation-id from `<!-- substrate:projection ... -->`; missing header → `legacy-unverified`, never rejected. Malformed/future-dated (>60s skew)/unreadable → closed reason codes. Verified: parser matrix (each malformed field, skew boundary, mismatch, unreadable ×3, CRLF, dup-attr, uppercase checksum, header-only body, non-first-line).
2. **Provenance stored + carried**: migration step 53 adds nullable `prov_generated_at`/`prov_class` (+check, +digest pin, +down); `toFileProvenance` mapper; row mapping carries the class so recall surfaces it inline with no second lookup. 6 mapper tests (sidecar exact, pre-sidecar → legacy, drifted stays, invalid → legacy, ingested-at fallback, null-vs-zero).
3. **Drift found + graphed visibly**: `projectionDriftFindings` (checksum claim vs recompute, header seq vs previously ingested seq; headerless never judged); on plane write `commitFileState` graphs drifted with prior-version link (sha-prefix/seq/documentId kept referenceable); findings carry ids + field + ≤12-char prefixes only; report path gains `drifted` count + one `docs.corpus.drift` warning per file; no second reconciler, no new MCP surface. Clean re-ingest clears the mark; failed writes never move the baseline. Graph + baseline bounded (5000 entries, FIFO).
4. **Backfill census**: new `corpus/census.ts` runner (read-only adapter over live checkouts; writes only to inline scratch manifest/plane); `formatCensusSummary` counts-only. Live read-only census of `.planning` (743 files): verified=0, legacy=743, drifted=0 — archive predates headers, all-legacy is the expected baseline.
5. **Recall carries drifted**: Wave 3 store flip — `CorpusStore.markProvenance` persists sidecar at the same commit point (fail-closed both directions: sidecar failure → manifest-unavailable, graph untouched); recall-side read through `toFileProvenance` carries `class: drifted`; clean re-ingest flips back. Test-proven, no recall-path change.

## Fixture end-to-end (the Done proof)

Hand-edited fixture → ingest → both `checksum` + `transition-seq` findings in kernel order → prior version referenceable → exactly one `docs.corpus.drift` warning + note `drifted: 1` with zero content/hash leakage; first-sight mismatch; seq-only regression; clean recovery; headerless never graphed.

## Notes

- Retry: drift-suspect batches resend unanswered failures only (max 3 attempts, 20ms backoff, conflicts excluded); plane answers identical text with the held document, so lost-reply resends collapse rather than duplicate.
- Ingest-local graph is the drift store; step-53 sidecar is the recall surface; both flip atomically at commit.

<!-- openwiki:v1 {"module":"packages/mcp-server/src/corpus (1/2)","sourcesHash":"dc49d1465d59e4a7934c87b1cbf3a3dd2d4580bdf6733159f99e3a2864b3effe","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/corpus/anchor.ts","packages/mcp-server/src/corpus/authority-index.ts","packages/mcp-server/src/corpus/census.ts","packages/mcp-server/src/corpus/digest-retain.ts","packages/mcp-server/src/corpus/drift.ts","packages/mcp-server/src/corpus/extraction-audit-run.ts","packages/mcp-server/src/corpus/extraction-audit.ts","packages/mcp-server/src/corpus/index-plane.ts","packages/mcp-server/src/corpus/ingest.ts","packages/mcp-server/src/corpus/mutex.ts","packages/mcp-server/src/corpus/names.ts","packages/mcp-server/src/corpus/neardup.ts","packages/mcp-server/src/corpus/plan.ts","packages/mcp-server/src/corpus/rank.ts","packages/mcp-server/src/corpus/recall-suites-run.ts","packages/mcp-server/src/corpus/recall-suites.ts"]} -->
# packages/mcp-server/src/corpus (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements corpus ingest, lookup, ranking, provenance and drift checks, near-duplicate detection, and operator audit runs under `packages/mcp-server/src/corpus`.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/corpus/anchor.ts`: `ANCHOR_LOOKUP_MAX_PAGES`, `MAX_ANCHOR_CANDIDATES`, `AnchorVerifier`, and `corpusAnchorStatus(ports, root, verify = verifyEventRef)`, returning a `CorpusAnchorResponse`.
- `packages/mcp-server/src/corpus/authority-index.ts`: `AUTHORITY_MAX_ROWS`, `VERSION_CHECK_MS`, `FEEDBACK_TTL_MS`, `LOOKUP_BUDGET_MS`, `Snapshot`, `AuthorityIndexDeps`, `snapshotOf`, and `AuthorityIndex` with `invalidate()`, `invalidateFeedback()`, and `lookup()`.
- `packages/mcp-server/src/corpus/ingest.ts`: `corpusGate`, `CorpusGate`, `GateReason`, `GATE_REASONS`, `REFUSAL_REASONS`, `CorpusIngestSettings`, `CorpusIngestDeps`, `ingestCorpus`, `withCorpusLock`, `parseProjectionHeader`, `canonicalProjectionBody`, `projectionDriftFindings`, `priorHeaderSeq`, `driftStatusOf`, `driftedFiles`, `driftedFilesFor`, `clearDriftGraph`, `chunkByLimits`, and provenance and drift constants and types. `packages/mcp-server/src/corpus/census.ts` calls `ingestCorpus` against its internal scratch store and plane.
- `packages/mcp-server/src/corpus/drift.ts`: `DRIFT_REASONS`, `DRIFT_FIELDS`, `CHECKSUM_PREFIX_LENGTH`, `isDriftReason`, `checksumPrefix`, `fingerprintContent`, `detectDrift`, and drift input, finding, class, and verdict types.
- `packages/mcp-server/src/corpus/digest-retain.ts`: `RETAIN_LEG_WAIT_MS`, `DIGEST_RETAIN_TEXT_MAX`, `DigestRetainPart`, `splitDigestRetain`, `DigestRetainDeps`, `deliveryOf`, and `retainDigestOutcome`.
- `packages/mcp-server/src/corpus/census.ts`: `CensusProject`, `CensusProjectCounts`, `CensusReport`, `CENSUS_MAX_FILES_PER_PROJECT`, `CENSUS_MAX_BODY_BYTES`, `CensusFileSystem`, `nodeCensusFileSystem`, `runCorpusCensus`, and `formatCensusSummary`.
- `packages/mcp-server/src/corpus/extraction-audit.ts`: `EXTRACTION_SENTINELS`, `YieldReason`, `YieldVerdict`, `YieldEvidence`, `readYieldEvidence`, `classifyYield`, `probeQuestion`, `probeDocumentYield`, `ExtractionAuditSummary`, and `auditExtractionYield`. `packages/mcp-server/src/corpus/extraction-audit-run.ts` is its CLI entry point.
- `packages/mcp-server/src/corpus/recall-suites.ts`: `RecallProbe`, `RecallSuite`, `RECALL_SUITES`, `RecallFailure`, `RecallProbeResult`, `RecallSuiteResult`, `scoreRecallContext`, and `runRecallSuite`. `packages/mcp-server/src/corpus/recall-suites-run.ts` is its CLI entry point.
- `packages/mcp-server/src/corpus/index-plane.ts`: `createDocIndexBulkPlane`. `packages/mcp-server/src/corpus/neardup.ts`: `NeardupDeps` and `corpusNeardupReply`. `packages/mcp-server/src/corpus/plan.ts`: `CorpusPlan`, `planRepos`, and `planCorpus`. `packages/mcp-server/src/corpus/rank.ts`: `DocAuthority`, `AuthorityLookup`, `RERANK_AUTHORITY_FLOOR`, `STALE_FEEDBACK_MIN`, `ShadowNote`, `ReflectedCitations`, `corpusKeyOf`, `staleByFeedback`, and `reflectCitations`. `packages/mcp-server/src/corpus/mutex.ts`: `AsyncMutex`. `packages/mcp-server/src/corpus/names.ts`: `planeDocumentIdForName`.

## Contracts (invariants and failure behaviour the code enforces)

- In `packages/mcp-server/src/corpus/anchor.ts`, root events are read newest first in pages, deduplicated by event id, matched on action and root, and capped at five judged candidates. A complete read with no match returns `unanchored`; a partial or failed read returns `unverified` with a gap reason. Candidates are judged newest first, the first `anchored` verdict wins, otherwise the newest verdict is returned. Candidate content is rehashed, and a verifier verdict whose event hash differs is replaced with `unverified`, except when the verdict status is `mismatch`. Verifier `CheckpointVerifyError` values map `not-found` to `unanchored` and other codes to `unverified`; other throws become `unverified`.
- In `packages/mcp-server/src/corpus/authority-index.ts`, manifest snapshots are keyed by manifest version, feedback is cached separately, and generation counters prevent loads started before `invalidate()` or `invalidateFeedback()` from publishing. A clear during a load sets one follow-up load. Truncated active-row reads set `partial` and disable copy comparison in `snapshotOf`. Failed manifest or feedback reads retain prior held state and set retry times; feedback adjustment or demotion failures fall back to stored counts or an empty demoted set.
- In `packages/mcp-server/src/corpus/ingest.ts`, `ingestCorpus` runs under one `AsyncMutex`. Tombstones run before inserts, superseded plane deletes run after recording, documents are recorded only after plane acceptance, and refusals occur for request-document refusal reasons, SHA mismatch, or secret findings. Identical active rows can be `unchanged` or metadata-`updated`; renamed rows delete the old plane document before insert unless another active row holds it. Drift headers are parsed without rejecting documents, findings carry checksum prefixes capped at 12 characters, and clean recorded ingests clear prior drift graph entries.
- In `packages/mcp-server/src/corpus/drift.ts`, `detectDrift` returns closed reasons from `DRIFT_REASONS`, treats missing stored identity or missing observed sequence as `legacy`, reports checksum mismatch before sequence regression, and treats sequence advance or equality as non-drift.
- In `packages/mcp-server/src/corpus/census.ts`, each discovered file is counted once as `verified`, `legacy`, or `drifted`; unreadable, empty, and oversize files count as `legacy`. It throws when its pure drift tally disagrees with the scratch ingest drift graph or ingest note.
- In `packages/mcp-server/src/corpus/extraction-audit.ts`, sentinel evidence classifies before empty evidence, failed probes return `unknown` and write no verdict, and `auditExtractionYield` throws when active rows exceed the supplied limit. In `packages/mcp-server/src/corpus/recall-suites.ts`, sentinel context fails before empty-context and missing-term checks.
- In `packages/mcp-server/src/corpus/plan.ts`, tombstone candidates must be active, non-`digest`, covered by `(repo, source)`, within `maxTier`, and unreported. Renames pair first within a repo, then only across `local/` repos. In `packages/mcp-server/src/corpus/rank.ts`, `off` returns input chunks, `shadow` returns input chunks with a shadow note, and `on` reorders only known corpus citations within their original slots.

## Connections (what it depends on)

- Shared corpus types and helpers from `@​substrate/corpus`, including protocol constants, document naming and validation, supersession detection, scoring, and near-duplicate comparison.
- Server modules outside the directory: `packages/mcp-server/src/corpus/store.ts` types via relative imports shown as `./store.ts`, plus `../anchor-verify-deps.ts`, `../checkpoint-verify.ts`, `../event.ts`, `../redact.ts`, `../types.ts`, `../config.ts`, `../embed.ts`, `../memory-retain.ts`, `../memory-policy.ts`, `../planes/lightrag.ts`, `../planes/lightrag-bulk.ts`, `../docs-index/index.ts`, and `../docs-ingest.ts`.
- Node built-ins `node:crypto`, `node:fs/promises`, and `node:path` in census, drift, ingest, digest-retain, index-plane, and names code.

## Review notes (what to check when it changes)

- Check pagination and duplicate-id handling in `packages/mcp-server/src/corpus/anchor.ts`, especially `until`, page caps, unreadable-row counting, and the rehash comparison.
- Check cache timing, generation, and follow-up logic in `packages/mcp-server/src/corpus/authority-index.ts` together, because lookup joins loads while clears replace them.
- Check phase ordering and shared-document reference counts in `packages/mcp-server/src/corpus/ingest.ts` before changing plane writes, manifest writes, or the mutex scope.
- Check closed reason and verdict sets in `packages/mcp-server/src/corpus/drift.ts`, `packages/mcp-server/src/corpus/ingest.ts`, and `packages/mcp-server/src/corpus/extraction-audit.ts` against callers that switch on them.
- Check caps and truncation flags in `packages/mcp-server/src/corpus/census.ts`, `packages/mcp-server/src/corpus/authority-index.ts`, and `packages/mcp-server/src/corpus/index-plane.ts`, because several paths treat a truncated read differently from a complete read.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts`
- `packages/mcp-server/src/cross-layer-reconcile.ts`
- `packages/mcp-server/src/dataplane/features/corpus/corpus.testkit.ts`
- `packages/mcp-server/src/dataplane/features/corpus/digest-gap.ts`
- `packages/mcp-server/src/dataplane/features/corpus/hooks.ts`
- `packages/mcp-server/src/dataplane/features/corpus/host.ts`
- `packages/mcp-server/src/dataplane/features/corpus/regression-root.ts`
- `packages/mcp-server/src/dataplane/server/corpus-host.ts`
- `packages/mcp-server/src/fabric/consistency-live.ts`
- `packages/mcp-server/src/index-store.ts`
- `packages/mcp-server/src/loop-hotstate.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/remote-tei-faults.ts`
- `packages/mcp-server/src/reserved-actions.ts`
- `packages/mcp-server/src/server.ts`
- `packages/mcp-server/src/session-rollback.testkit.ts`

## Files

- `packages/mcp-server/src/corpus/anchor.ts`
- `packages/mcp-server/src/corpus/authority-index.ts`
- `packages/mcp-server/src/corpus/census.ts`
- `packages/mcp-server/src/corpus/digest-retain.ts`
- `packages/mcp-server/src/corpus/drift.ts`
- `packages/mcp-server/src/corpus/extraction-audit-run.ts`
- `packages/mcp-server/src/corpus/extraction-audit.ts`
- `packages/mcp-server/src/corpus/index-plane.ts`
- `packages/mcp-server/src/corpus/ingest.ts`
- `packages/mcp-server/src/corpus/mutex.ts`
- `packages/mcp-server/src/corpus/names.ts`
- `packages/mcp-server/src/corpus/neardup.ts`
- `packages/mcp-server/src/corpus/plan.ts`
- `packages/mcp-server/src/corpus/rank.ts`
- `packages/mcp-server/src/corpus/recall-suites-run.ts`
- `packages/mcp-server/src/corpus/recall-suites.ts`

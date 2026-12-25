<!-- openwiki:v1 {"module":"packages/mcp-server/src/corpus (1/2)","sourcesHash":"6fbf294538a7d054136e701ddaf644518ef5a9d0df41ba7b0ba24f9457dff224","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/corpus/anchor.ts","packages/mcp-server/src/corpus/authority-index.ts","packages/mcp-server/src/corpus/census.ts","packages/mcp-server/src/corpus/digest-retain.ts","packages/mcp-server/src/corpus/drift.ts","packages/mcp-server/src/corpus/extraction-audit-run.ts","packages/mcp-server/src/corpus/extraction-audit.ts","packages/mcp-server/src/corpus/index-plane.ts","packages/mcp-server/src/corpus/ingest.ts","packages/mcp-server/src/corpus/mutex.ts","packages/mcp-server/src/corpus/names.ts","packages/mcp-server/src/corpus/neardup.ts","packages/mcp-server/src/corpus/plan.ts","packages/mcp-server/src/corpus/rank.ts","packages/mcp-server/src/corpus/recall-suites-run.ts","packages/mcp-server/src/corpus/recall-suites.ts"]} -->
# packages/mcp-server/src/corpus (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements corpus anchor verification, ingest and planning, authority ranking, provenance and drift checks, near-duplicate detection, and operator audits for the MCP server.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/corpus/anchor.ts` exports `ANCHOR_LOOKUP_MAX_PAGES`, `MAX_ANCHOR_CANDIDATES`, `AnchorVerifier`, and `corpusAnchorStatus(ports, root, verify?)`, which returns a `CorpusAnchorResponse`.
- `packages/mcp-server/src/corpus/authority-index.ts` exports `AUTHORITY_MAX_ROWS`, `VERSION_CHECK_MS`, `FEEDBACK_TTL_MS`, `LOOKUP_BUDGET_MS`, `Snapshot`, `AuthorityIndexDeps`, `snapshotOf`, and `AuthorityIndex` with `invalidate()`, `invalidateFeedback()`, and `lookup()` returning an `AuthorityLookup` or `null`. `packages/mcp-server/src/corpus/rank.ts` exports `corpusKeyOf`, `staleByFeedback`, and `reflectCitations(chunks, lookup, mode)`, which consumes that lookup.
- `packages/mcp-server/src/corpus/ingest.ts` exports `corpusGate`, `ingestCorpus`, `withCorpusLock`, `parseProjectionHeader`, `canonicalProjectionBody`, `projectionDriftFindings`, `chunkByLimits`, provenance and drift constants/types, and drift-graph accessors. `packages/mcp-server/src/corpus/plan.ts` exports `planRepos` and pure `planCorpus`. `packages/mcp-server/src/corpus/census.ts` calls `ingestCorpus` against its internal scratch store and plane, and exports `nodeCensusFileSystem`, `runCorpusCensus`, and `formatCensusSummary`.
- `packages/mcp-server/src/corpus/drift.ts` exports `detectDrift`, `fingerprintContent`, `checksumPrefix`, `isDriftReason`, and closed reason/field constants. `packages/mcp-server/src/corpus/digest-retain.ts` exports `splitDigestRetain`, `deliveryOf`, and `retainDigestOutcome`. `packages/mcp-server/src/corpus/neardup.ts` exports `corpusNeardupReply`, which calls `corpusGate`. `packages/mcp-server/src/corpus/index-plane.ts` exports `createDocIndexBulkPlane`; `packages/mcp-server/src/corpus/names.ts` exports `planeDocumentIdForName`; `packages/mcp-server/src/corpus/mutex.ts` exports `AsyncMutex`.
- `packages/mcp-server/src/corpus/extraction-audit.ts` exports `readYieldEvidence`, `classifyYield`, `probeQuestion`, `probeDocumentYield`, and `auditExtractionYield`, called by the script in `packages/mcp-server/src/corpus/extraction-audit-run.ts`. `packages/mcp-server/src/corpus/recall-suites.ts` exports `RECALL_SUITES`, `scoreRecallContext`, and `runRecallSuite`, called by `packages/mcp-server/src/corpus/recall-suites-run.ts`.

## Contracts (invariants and failure behaviour the code enforces)

- `corpusAnchorStatus` reads newest-first, judges at most five matching candidates, returns the first `anchored` verdict or the newest verdict otherwise, and returns `unverified` rather than `unanchored` when the read has a gap, no ledger, a page limit, or undecodable/unhashable rows. It recomputes each candidate's content hash and rejects a verdict whose event hash does not match, except for `mismatch` verdicts.
- `AuthorityIndex.lookup` never rejects in the shown code; missing store, missing snapshot, load failure, or budget expiry yields `null` or the held snapshot. Version checks and feedback loads are throttled by `VERSION_CHECK_MS` and `FEEDBACK_TTL_MS`; failed reads set retry times. Generation counters prevent loads started before `invalidate` or `invalidateFeedback` from publishing, and an in-flight clear schedules exactly one follow-up load.
- `detectDrift` returns closed reasons instead of throwing for malformed, unreadable, empty, or future-dated inputs in the shown paths, emits findings in checksum-then-sequence order, and limits checksum prefixes to `CHECKSUM_PREFIX_LENGTH`. `parseProjectionHeader` and `projectionDriftFindings` are total in the shown code and treat missing headers as legacy rather than refusals.
- `ingestCorpus` runs under a process-local lock and sequences tombstones, inserts, conflict resolution, then superseded deletes. Documents failing `documentRefusal`, sha256 comparison, or secret-finding scans are settled `refused` and not sent; plane or manifest failures settle individual documents `failed`. `planCorpus` only tombstones active, non-digest rows covered by scope and at or below `maxTier`.
- `auditExtractionYield` throws when active rows exceed the limit, counts rows without a document as `skipped`, leaves `unknown` probes unwritten, and counts an unrecorded verdict as `unknown`. `runCorpusCensus` classifies every counted file once and throws if its pure tally disagrees with the ingest drift graph or note. `retainDigestOutcome` catches write failures and reports `pending` for unsettled, unwaited, or queued forwards.

## Connections (what it depends on)

Files import types and constants from `@​substrate/corpus`; `packages/mcp-server/src/corpus/anchor.ts` also uses `../anchor-verify-deps.ts`, `../checkpoint-verify.ts`, `../event.ts`, and `../redact.ts`. Ingest, census, and index-plane code use `../planes/lightrag-bulk.ts`, `../docs-index/index.ts`, and local `store.ts`; audits and recall use `../planes/lightrag.ts` and `../config.ts`. Near-duplicate code uses `../embed.ts`; digest retain uses `../memory-retain.ts`, `../memory-policy.ts`, and local `reflect-service.ts` types.

## Review notes (what to check when it changes)

Check changes to caps, TTLs, budgets, closed status/reason sets, and redacted prefix lengths. Preserve the `unverified` versus `unanchored` distinction, generation and follow-up handling in `AuthorityIndex`, lock scope in `ingestCorpus`, and truncated/partial handling in authority, census, audit, and plane listings. Verify that refusals happen before plane writes, that drift and provenance data carry prefixes rather than full hashes or content, and that script exit codes in the two `*-run.ts` files still distinguish usage errors from audit or recall failures.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts`
- `packages/mcp-server/src/cross-layer-reconcile.ts`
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

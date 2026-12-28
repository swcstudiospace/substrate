<!-- openwiki:v1 {"module":"packages/mcp-server/src (36/50)","sourcesHash":"a704c917166175a862fe523b1acff4a009a4e15465b34c652e475234f31cf0c4","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/memory-forget-plane.ts","packages/mcp-server/src/memory-forget.ts","packages/mcp-server/src/memory-graph.ts","packages/mcp-server/src/memory-health-port.ts","packages/mcp-server/src/memory-health.ts","packages/mcp-server/src/memory-lineage.ts","packages/mcp-server/src/memory-linkage-audit.ts","packages/mcp-server/src/memory-policy.ts","packages/mcp-server/src/memory-provenance.ts","packages/mcp-server/src/memory-push.ts","packages/mcp-server/src/memory-quality.ts","packages/mcp-server/src/memory-quota.ts","packages/mcp-server/src/memory-recall.ts"]} -->
# packages/mcp-server/src (36/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements governed memory forgetting, recall, visibility, quality, health, lineage, and provenance for the MCP server.

## Interface

`packages/mcp-server/src/memory-forget.ts` exports `forgetEntries`, `parseForgetRequest`, `parseForgetPayload`, `buildForgetEvent`, `selectForRollback`, `forgetIdFor`, `forgetMarker`, `isForgetMarker`, `forgetIdOfMarker`, `isForgetId`, `assertForgetPayloadWithinCap`, `forgetIdempotencyKey`, constants such as `MAX_FORGET_ENTRIES` and `FORGET_PLANE_CONCURRENCY`, and types including `ForgetDeps`, `ForgetRequest`, `ForgetReport`, and `PlaneDeleteResult`. `forgetEntries` receives all index, plane, ledger, and clock access through `ForgetDeps`.

`packages/mcp-server/src/memory-forget-plane.ts` exports `planeDeleteFor`, which returns the `deletePlaneDocument` callback consumed by `forgetEntries`, plus `forgetDocumentId`, `ForgetPlaneOptions`, and `ForgetUnavailableError`.

`packages/mcp-server/src/memory-recall.ts` exports `recallMemories`, `recallAcrossBanks`, `resolveRecallBanks`, `dedupeHits`, `attachRelated`, `clampRecallBudgetMs`, `fanOutBriefRecall`, and `briefFanoutOf`. `recallMemories` is the entry point taking `RecallDeps`, a query, caller surface, and optional caller repository.

`packages/mcp-server/src/memory-policy.ts` exports `parseScope`, `grantFor`, `allowedForWriter`, `parseGrants`, `conflictPlan`, `resolveTrust`, `resolveActor`, `reverifyAfter`, `needsReverification`, `memoryExpiry`, `memoryGraphId`, `grantedToCaller`, and `visibleToCaller`. `packages/mcp-server/src/memory-quality.ts` exports `qualityOf`, `attachQuality`, and `memoryKindLifetimeMs`. `packages/mcp-server/src/memory-quota.ts` exports `parseMemoryQuota`, `checkQuota`, and `payloadIsSafe`.

`packages/mcp-server/src/memory-health.ts` exports `scoreBank`, `validateHealthInputs`, `readHealthInputs`, `memoryHealthScorecard`, and `parseMemoryHealthFlag`; `packages/mcp-server/src/memory-health-port.ts` exports `indexHealthPort` and `writerOfBank`. `packages/mcp-server/src/memory-lineage.ts` exports `buildLineage`. `packages/mcp-server/src/memory-provenance.ts` exports `memoryProvenance`. `packages/mcp-server/src/memory-graph.ts` exports `reduceEvent`, `graphLinks`, and `causalChain`. `packages/mcp-server/src/memory-linkage-audit.ts` exports `summarizeLinkage`, `scopeLinkageRows`, and `LINKAGE_AUDIT_SQL`. `packages/mcp-server/src/memory-push.ts` exports `memoryPushFromEnv`, `pushQuery`, `focusHash`, `selectPush`, and `MemoryPushCache`.

## Contracts

`forgetEntries` revalidates its request, derives a deterministic `fg_` identifier from sorted distinct entry ids, reason, rollback id, and checkpoint id, reads entries, marks open entries, then attempts plane deletion, then builds one ledger event. Per-entry outcomes are `marked`, `already_forgotten`, `already_superseded`, or `missing`. Entries superseded by another entry or forgotten by another call do not get plane deletion from this call. Plane failures become `pending` with a clipped reason; a throwing injected delete becomes retryable `pending`. Ledger emit failure is reported in `ledger`, not thrown. Read failures, mark failures, and a still-open entry after an unchanged mark propagate as errors.

`parseForgetRequest` rejects unknown keys, malformed ids, control characters, empty entry lists, more than 1000 raw ids, and more than 200 distinct ids. `parseForgetPayload` rejects unknown keys, inconsistent counts, duplicate payload ids, payloads over 16000 UTF-8 bytes, and counts that do not sum to `entry_count`. `selectForRollback` validates ISO instants and limits from 1 to 5000, rejects `until` before `after`, deduplicates ids, and trims over-returned store results while marking them truncated.

`planeDeleteFor` returns skipped success when config is null, when `vmGuest` is true, or when no document id can be derived. A `false` delete result or `not-found` error maps to absent success. `timeout`, `network`, `server`, and `rate-limit` map to retryable failure; other error kinds map to non-retryable failure.

`grantFor` returns the first matching grant or `null`. A wildcard grant matches only surfaces listed in `SURFACES`. `parseGrants` drops candidates with no valid surface, scope, or kind. `conflictPlan` requires review for `global` scope; without a subject it resolves as `append`, decisions as `versioned`, todos as `lww`, and other kinds as `append`. `resolveTrust` returns `agent-claimed` unless reviewed or, for `verified-by-test`, the source event was verified. `visibleToCaller` restricts `agent:` scopes to the matching caller surface and matching normalized repository, and applies repository grants first.

`scoreBank` returns `no-data` with all fields null for zero entries; each rate is null when its own denominator is zero. `validateHealthInputs` rejects non-counts, numerator-over-denominator values, and entry-count/newest-timestamp mismatch. `readHealthInputs` converts timeout, rejection, and invalid readings into `unavailable` results. `memoryHealthScorecard` returns `disabled` without calling the port when disabled, and deduplicates and sorts bank names.

`buildLineage` returns an absent or unknown entry stage without throwing when the entry read fails or returns null. Supersession walks are cycle-aware and bounded by `maxHops`, defaulting to `LINEAGE_MAX_HOPS`. Receipt failures map to `failed`, `not_found` to `absent`, and unavailable or thrown receipt reads to `unknown`.

`memoryProvenance` throws `MemoryVerifyError` for an empty or over-200-character starting id and for an unknown starting entry. Missing later links are collected in `dangling`; cycles and hop limits terminate each direction. Governance lookups run only when `entry_hash` is non-empty.

`qualityOf` treats a non-forget-marker `superseded_by` as stale by supersession before checking per-kind lifetime. Forgotten markers do not count as supersession. `attachQuality` compares hits sharing scope, kind, and subject by parsed creation time and marks all but the newest as superseded within that reply.

`checkQuota` allows a superseding write regardless of count and otherwise allows only when used count is below `max`. `payloadIsSafe` accepts only `PAYLOAD_FIELDS` keys and rejects string values changed by `redact`.

`recallMemories` returns degraded empty results for an empty query or VM guest, non-degraded empty results when Hindsight is unconfigured, and degraded results when bank resolution refuses. Forgotten-entry lookup failure or timeout withholds hits naming an entry id. `selectPush` drops stale, foreign-repository, empty-after-redaction, and hazard-matching hits, deduplicates by pushed id, and caps output at `MEMORY_PUSH_MAX`.

## Connections

`packages/mcp-server/src/memory-forget.ts` depends on `canonicalJson` and `sha256Hex` from `packages/mcp-server/src/event.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and types from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/memory-forget-plane.ts` depends on `retainDocumentId` from `packages/mcp-server/src/memory-retain.ts` and `bankForSurface`, `deleteDocument`, and Hindsight types from `packages/mcp-server/src/planes/hindsight.ts`.

`packages/mcp-server/src/memory-policy.ts` depends on `normalizeIdentifier`, `TERMINAL_GRAPH_STATUSES`, and shared memory types. `packages/mcp-server/src/memory-recall.ts` depends on Hindsight recall, bank topology, recall decay, trust weighting, quality attachment, redaction, and visibility checks. `packages/mcp-server/src/memory-health.ts` depends on `withDeadline` and `envFlag`. `packages/mcp-server/src/memory-provenance.ts` depends on supersession handling from `packages/mcp-server/src/memory-record.ts` and verification from `packages/mcp-server/src/memory-verify.ts`. `packages/mcp-server/src/memory-push.ts` depends on steering hazard patterns and derived recall hit types.

## Review notes

Check forget changes for marker format compatibility with `parseEntryId`, deterministic id derivation, count summation, bounded concurrency, re-run behavior for the same forget id, and the ordering of mark before plane deletion and ledger emission. Check whether new plane error kinds are classified retryable or non-retryable in `RETRYABLE_KINDS`.

Check policy changes against scope canonicalization, wildcard handling for unknown surfaces, `agent:` self restriction, global review behavior, trust downgrade rules, and expiry behavior for unparseable creation times. Check recall changes for bank-prefix refusal, caller-bank-first ordering, visibility filtering before per-bank caps, deduplication identity across banks, forgotten-hit withholding, and preservation of partial-result degradation reporting.

Check health changes for zero-denominator null rates, numerator clamping in `indexHealthPort`, and validation of `newestEntryMs` against `entryCount`. Check lineage and provenance changes for hop bounds, cycle handling, forgotten-marker termination, dangling-link reporting, and that provenance hops carry hashes and ids without entry text.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/memory-forget-plane.ts`
- `packages/mcp-server/src/memory-forget.ts`
- `packages/mcp-server/src/memory-graph.ts`
- `packages/mcp-server/src/memory-health-port.ts`
- `packages/mcp-server/src/memory-health.ts`
- `packages/mcp-server/src/memory-lineage.ts`
- `packages/mcp-server/src/memory-linkage-audit.ts`
- `packages/mcp-server/src/memory-policy.ts`
- `packages/mcp-server/src/memory-provenance.ts`
- `packages/mcp-server/src/memory-push.ts`
- `packages/mcp-server/src/memory-quality.ts`
- `packages/mcp-server/src/memory-quota.ts`
- `packages/mcp-server/src/memory-recall.ts`

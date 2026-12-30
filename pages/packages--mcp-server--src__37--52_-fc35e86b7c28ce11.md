<!-- openwiki:v1 {"module":"packages/mcp-server/src (37/52)","sourcesHash":"b866cb1dd38a6305b2e0656b38a33dde21647134e21a9bce620c117651eeeb98","sourceSha":"2583958c0de05bea6be45b6ec75cc3aa4be868cc","sources":["packages/mcp-server/src/memory-forget-plane.ts","packages/mcp-server/src/memory-forget.ts","packages/mcp-server/src/memory-graph.ts","packages/mcp-server/src/memory-health-port.ts","packages/mcp-server/src/memory-health.ts","packages/mcp-server/src/memory-lineage.ts","packages/mcp-server/src/memory-linkage-audit.ts","packages/mcp-server/src/memory-policy.ts","packages/mcp-server/src/memory-provenance.ts","packages/mcp-server/src/memory-push.ts","packages/mcp-server/src/memory-quality.ts","packages/mcp-server/src/memory-quota.ts","packages/mcp-server/src/memory-recall-dataplane.ts"]} -->
# packages/mcp-server/src (37/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements governed memory lifecycle logic — forgetting, policy, expiry, provenance, health, quality, quota, push selection, linkage audit, and recall post-processing — mostly as pure functions or functions over injected dependencies.

## Interface

`packages/mcp-server/src/memory-forget.ts` exports `ForgetError`, `isForgetId`, `forgetMarker`, `isForgetMarker`, `forgetIdOfMarker`, `forgetIdFor`, `parseForgetRequest`, `assertForgetPayloadWithinCap`, `parseForgetPayload`, `forgetIdempotencyKey`, `buildForgetEvent`, `forgetEntries`, `selectForRollback`, constants including `FORGET_ACTION`, `FORGET_MARKER_PREFIX`, `MAX_FORGET_ENTRIES`, `MAX_FORGET_RAW_ENTRIES`, `FORGET_PLANE_CONCURRENCY`, and types including `ForgetRequest`, `ForgetPayload`, `ForgetDeps`, `PlaneDeleteResult`, `ForgetReport`, `RollbackSelectDeps`. `packages/mcp-server/src/memory-forget-plane.ts` exports `ForgetUnavailableError`, `forgetDocumentId`, and `planeDeleteFor`, which returns the `deletePlaneDocument` dependency consumed by `forgetEntries`. `packages/mcp-server/src/memory-graph.ts` exports `reduceEvent`, `graphLinks`, `causalChain`, `LINKED_EVENTS`, and `CAUSAL_WINDOW`. `packages/mcp-server/src/memory-health.ts` exports `parseMemoryHealthFlag`, `claudeMemPlaneStatus`, `scoreBank`, `validateHealthInputs`, `readHealthInputs`, and `memoryHealthScorecard`; `packages/mcp-server/src/memory-health-port.ts` exports `writerOfBank` and `indexHealthPort`, which implements `MemoryHealthPort`. `packages/mcp-server/src/memory-lineage.ts` exports `buildLineage` and `LINEAGE_MAX_HOPS`. `packages/mcp-server/src/memory-linkage-audit.ts` exports `LINKAGE_AUDIT_SQL`, `summarizeLinkage`, and `scopeLinkageRows`. `packages/mcp-server/src/memory-policy.ts` exports `parseScope`, `isMemoryKind`, `isMemoryTtl`, `normalizeSubject`, `conflictKey`, `DEFAULT_GRANTS`, `grantFor`, `allowedForWriter`, `parseGrants`, `conflictPlan`, `TRUST_SHELF_LIFE_DAYS`, `reverifyAfter`, `needsReverification`, `resolveTrust`, `resolveActor`, `isTerminalGraphStatus`, `memoryGraphId`, `memoryExpiry`, `grantedToCaller`, and `visibleToCaller`. `packages/mcp-server/src/memory-provenance.ts` exports `memoryProvenance`. `packages/mcp-server/src/memory-push.ts` exports `memoryPushFromEnv`, `pushQuery`, `focusHash`, `selectPush`, and `MemoryPushCache`. `packages/mcp-server/src/memory-quality.ts` exports `MEMORY_KIND_LIFETIME_DAYS`, `memoryKindLifetimeMs`, `qualityOf`, and `attachQuality`. `packages/mcp-server/src/memory-quota.ts` exports `parseMemoryQuota`, `checkQuota`, `QUOTA_REFUSAL_REMEDY`, `PAYLOAD_FIELDS`, and `payloadIsSafe`. `packages/mcp-server/src/memory-recall-dataplane.ts` exports `recallKeep`, `applyRecallFeatures`, and `edgesShadowed`.

## Contracts

In `packages/mcp-server/src/memory-forget.ts`, `forgetMarker` throws `ForgetError` unless the id matches `fg_` plus 26 lowercase hex characters; `isForgetMarker` requires that prefix and suffix shape. `parseForgetRequest` rejects non-objects, unknown keys, malformed ids, control characters, more than `MAX_FORGET_RAW_ENTRIES` raw ids, zero distinct ids, more than `MAX_FORGET_ENTRIES` distinct ids, and `rollback` without `rollback_id` or `checkpoint_id`; duplicates collapse and results are sorted. `parseForgetPayload` rejects unknown keys, count sums not equal to `entry_count`, duplicate or excess `entry_ids`, and payloads over `FORGET_PAYLOAD_MAX_BYTES`. `forgetIdFor` hashes sorted distinct entry ids with reason and rollback/checkpoint ids. `forgetEntries` re-validates its request, reads before mutating, calls `markForgotten` only for entries classified open, re-reads an open entry the mark did not change and throws `store_inconsistent` if it is still open, attempts plane deletion only for `marked` or own-marker `already_forgotten` entries, converts a thrown plane delete to `pending` with `retryable: true`, and converts an emit failure to `ledger: { emitted: false }` instead of throwing; read and mark failures propagate. Concurrency is bounded by `mapBounded` at `FORGET_PLANE_CONCURRENCY`. `selectForRollback` rejects unknown keys, non-ISO `after`/`until`, `until` before `after`, and limits outside 1 to `MAX_ROLLBACK_SELECT_LIMIT`, and trims over-returned store results while reporting `truncated`.

In `packages/mcp-server/src/memory-forget-plane.ts`, a null config returns `skipped: "plane-not-configured"`, a VM guest returns `skipped: "vm-guest"`, and a null document id returns `skipped: "no-document-id"`; a `false` delete result or `not-found` error returns `absent: true`; other errors return `ok: false` with `retryable` true only for `timeout`, `network`, `server`, and `rate-limit`. In `packages/mcp-server/src/memory-health.ts`, `scoreBank` returns `no-data` with all fields null for `entryCount === 0`, and `ratio` returns null for a zero denominator; `validateHealthInputs` returns null for non-counts, a `newestEntryMs` nullness mismatching `entryCount`, or a numerator above its denominator; `readHealthInputs` maps rejection to `error`, deadline failure to `timeout`, and invalid readings to `invalid`. `memoryHealthScorecard` returns `disabled` without calling the port when `enabled` is false, and de-duplicates and sorts bank names.

In `packages/mcp-server/src/memory-policy.ts`, `parseScope` returns null for unrecognised families, empty ids, and `global:` with an id; `grantFor` returns null when no grant matches, treats `*` as matching only surfaces in `SURFACES`, and requires `scope.id === writer` for `self` grants; `parseGrants` drops malformed operator grants without throwing; `resolveTrust` returns the requested trust only when reviewed, or `verified-by-test` only when unreviewed and `sourceEventVerified`, otherwise downgrading to `agent-claimed`; `memoryExpiry` expires `30d` entries at `created + MEMORY_TTL_30D_MS`, expires `graph` entries when the graph lookup is null or terminal, and returns not-expired for unparseable `30d` creation times and other ttls. In `packages/mcp-server/src/memory-quality.ts`, a non-marker `supersededBy` or lineage override outranks lifetime staleness, and a `forgotten:` marker is excluded by `isForgottenMarker`. In `packages/mcp-server/src/memory-quota.ts`, `checkQuota` allows a superseding write regardless of count, and `payloadIsSafe` rejects non-allowlisted keys and string values changed by `redact`. In `packages/mcp-server/src/memory-recall-dataplane.ts`, `applyRecallFeatures` returns the reply unchanged when the engine does not run `memory`; the in-force step withholds hits naming an entry when its read fails, while `collapse`, `mark`, and `rank` are wrapped so a throw returns the prior hits.

## Connections

`packages/mcp-server/src/memory-forget.ts` depends on `canonicalJson` and `sha256Hex` from `packages/mcp-server/src/event.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and types from `packages/mcp-server/src/types.ts`; all store, plane, ledger, and clock access arrives through `ForgetDeps` and `RollbackSelectDeps`. `packages/mcp-server/src/memory-forget-plane.ts` depends on `retainDocumentId` from `packages/mcp-server/src/memory-retain.ts` and `bankForSurface`, `deleteDocument`, and Hindsight types from `packages/mcp-server/src/planes/hindsight.ts`. `packages/mcp-server/src/memory-health.ts` depends on `withDeadline` from `packages/mcp-server/src/docs-freshness.ts`, `envFlag` from `packages/mcp-server/src/env-flag.ts`, and Claude-mem types from `packages/mcp-server/src/planes/claude-mem.ts` and `packages/mcp-server/src/planes/claude-mem-lifecycle.ts`. `packages/mcp-server/src/memory-policy.ts` depends on `normalizeIdentifier` from `packages/mcp-server/src/event.ts`, `redact`, `TERMINAL_GRAPH_STATUSES` from `packages/mcp-server/src/index-sweep.ts`, and type vocabularies from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/memory-provenance.ts` depends on `packages/mcp-server/src/memory-record.ts` and `packages/mcp-server/src/memory-verify.ts`. `packages/mcp-server/src/memory-push.ts` depends on `envFlag`, `DerivedMemoryHit` from `packages/mcp-server/src/memory-recall.ts`, and `STEERING_AGENT_HAZARD_RE` from `packages/mcp-server/src/planning/steering.ts`. `packages/mcp-server/src/memory-recall-dataplane.ts` depends on the dataplane engine and memory feature modules under `packages/mcp-server/src/dataplane/`, plus `packages/mcp-server/src/memory-banks.ts`, `packages/mcp-server/src/memory-recall.ts`, `packages/mcp-server/src/planes/hindsight.ts`, and `packages/mcp-server/src/redact.ts`.

## Review notes

Check any change to marker format, `forgetIdFor` inputs, or `retainDocumentId`/`bankForSurface` usage in `packages/mcp-server/src/memory-forget-plane.ts` against idempotent re-runs and writer-bank selection. Check ordering in `forgetEntries`: reads, mark, plane deletes, then emit, and that plane or emit failures remain reported rather than thrown. Check count and cap changes against `parseForgetPayload` sums and the payload byte cap. Check `packages/mcp-server/src/memory-policy.ts` changes to `SURFACES`, grants, scope normalisation, or `visibleToCaller` for both scope-class and repository-grant restrictions. Check `packages/mcp-server/src/memory-quality.ts` and `packages/mcp-server/src/memory-push.ts` redaction, deduplication, caps, and stale filtering together, since push reuses quality freshness. Check `packages/mcp-server/src/memory-recall-dataplane.ts` fallbacks so advisory-step failures preserve prior hits while the in-force failure still withholds entry-named hits.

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
- `packages/mcp-server/src/memory-recall-dataplane.ts`

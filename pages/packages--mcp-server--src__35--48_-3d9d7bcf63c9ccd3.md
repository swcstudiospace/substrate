<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/48)","sourcesHash":"477ceff3ed7cc78be8cd593730e3c6f354cc83dcf634ea338fbfc4e4f9cf0146","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/memory-forget-plane.ts","packages/mcp-server/src/memory-forget.ts","packages/mcp-server/src/memory-graph.ts","packages/mcp-server/src/memory-health-port.ts","packages/mcp-server/src/memory-health.ts","packages/mcp-server/src/memory-lineage.ts","packages/mcp-server/src/memory-policy.ts","packages/mcp-server/src/memory-provenance.ts","packages/mcp-server/src/memory-push.ts","packages/mcp-server/src/memory-quality.ts","packages/mcp-server/src/memory-quota.ts","packages/mcp-server/src/memory-recall.ts","packages/mcp-server/src/memory-receipt-verify.ts"]} -->
# packages/mcp-server/src (35/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements governed memory forgetting, recall, quality and health reporting, provenance, policy, and receipt verification over injected stores and the Hindsight plane.

## Interface

- `packages/mcp-server/src/memory-forget.ts` exports `forgetEntries`, `selectForRollback`, `parseForgetRequest`, `parseForgetPayload`, `buildForgetEvent`, `forgetIdFor`, `forgetMarker`, `isForgetMarker`, `forgetIdOfMarker`, `isForgetId`, `assertForgetPayloadWithinCap`, `forgetIdempotencyKey`, constants such as `MAX_FORGET_ENTRIES`, `FORGET_PLANE_CONCURRENCY`, and types `ForgetDeps`, `ForgetReport`, `PlaneDeleteResult`; `forgetEntries` calls its injected `readEntry`, `markForgotten`, `deletePlaneDocument`, optional `documentShared`, `emit`, and `now`.
- `packages/mcp-server/src/memory-forget-plane.ts` exports `planeDeleteFor`, `forgetDocumentId`, `ForgetUnavailableError`, and `ForgetPlaneOptions`; `planeDeleteFor` returns the `deletePlaneDocument` callback consumed by `forgetEntries`.
- `packages/mcp-server/src/memory-recall.ts` exports `recallMemories`, `recallAcrossBanks`, `fanOutBriefRecall`, `briefFanoutOf`, `resolveRecallBanks`, `dedupeHits`, `attachRelated`, `clampRecallBudgetMs`, `recencyBoostForAgeMs`, and related types/constants.
- `packages/mcp-server/src/memory-policy.ts` exports `parseScope`, `grantFor`, `allowedForWriter`, `parseGrants`, `conflictPlan`, `conflictKey`, `normalizeSubject`, `resolveTrust`, `resolveActor`, `memoryExpiry`, `visibleToCaller`, `grantedToCaller`, and `DEFAULT_GRANTS`.
- `packages/mcp-server/src/memory-health.ts` exports `scoreBank`, `validateHealthInputs`, `readHealthInputs`, `memoryHealthScorecard`, and `parseMemoryHealthFlag`; `packages/mcp-server/src/memory-health-port.ts` exports `indexHealthPort` and `writerOfBank`.
- `packages/mcp-server/src/memory-lineage.ts` exports `buildLineage`; `packages/mcp-server/src/memory-provenance.ts` exports `memoryProvenance`; `packages/mcp-server/src/memory-quality.ts` exports `qualityOf`, `attachQuality`, and `memoryKindLifetimeMs`; `packages/mcp-server/src/memory-push.ts` exports `selectPush`, `pushQuery`, `focusHash`, `memoryPushFromEnv`, and `MemoryPushCache`; `packages/mcp-server/src/memory-quota.ts` exports `parseMemoryQuota`, `checkQuota`, and `payloadIsSafe`; `packages/mcp-server/src/memory-graph.ts` exports `reduceEvent`, `graphLinks`, and `causalChain`; `packages/mcp-server/src/memory-receipt-verify.ts` exports `verifyMemoryReceipt` and `entryDigestMatches`.

## Contracts

- `forgetEntries` re-validates its request, derives a deterministic `fg_` id, marks index entries before plane deletion, never overwrites existing `superseded_by`, attempts plane deletion only for entries marked by this call or the same forget id, and emits one ledger draft. Read/mark failures throw; plane and emit failures are reported in `ForgetReport`.
- `planeDeleteFor` returns skipped success for no config, VM guest, or no document id; `false` or `not-found` deletion becomes `absent`; other errors become pending with `retryable` only for `timeout`, `network`, `server`, and `rate-limit` kinds.
- Forget payloads enforce exact keys, count sums, capped entry-id lists, and `FORGET_PAYLOAD_MAX_BYTES`; rollback selection validates ISO instants, `until >= after`, and limit bounds.
- Recall drops hits failing `visibleToCaller`, drops forgotten-entry hits, withholds entry-naming hits when the forgotten lookup fails or times out, caps per-bank results through `recallBank`, dedupes by bank/document then identical text, and returns degraded replies instead of throwing for bank failures.
- Health scoring returns `null` rates for zero denominators, `no-data` for empty banks, and `unavailable` for port timeout, error, or invalid readings; lineage caps supersession walks and marks cycles; provenance throws only for malformed/unknown starting ids and reports later gaps in `dangling`, `back`, or `forward`.

## Connections

- Forget code depends on `event.ts`, `redact.ts`, `types.ts`, `memory-retain.ts`, and `planes/hindsight.ts`. Recall depends on `planes/hindsight.ts`, `planes/relations.ts`, `memory-banks.ts`, `memory-policy.ts`, `memory-quality.ts`, `recall-snapshot.ts`, `recall-decay.ts`, and `trust-weight.ts`. Provenance and receipt verification depend on `memory-record.ts`, `memory-verify.ts`, `memory-receipts.ts`, and `memory-receipts-store.ts`. Most store, clock, fetch, and ledger access is injected through dependency interfaces.

## Review notes

- Check changes to marker parsing, `superseded_by === undefined` classification, re-read handling after a missed mark, and bounded concurrency in `memory-forget.ts`.
- Check bank/document derivation and retryable-kind mapping in `memory-forget-plane.ts` against retain/delete behaviour.
- Check visibility, granted-repo, forgotten-entry, topology, decay, trust, and quality ordering in `memory-recall.ts`, especially paths that filter before caps or swallow lookup errors.
- Check denominator, numerator-clamping, and validation rules in health, quota, policy expiry, and receipt-verification code before changing any threshold or status mapping.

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
- `packages/mcp-server/src/memory-policy.ts`
- `packages/mcp-server/src/memory-provenance.ts`
- `packages/mcp-server/src/memory-push.ts`
- `packages/mcp-server/src/memory-quality.ts`
- `packages/mcp-server/src/memory-quota.ts`
- `packages/mcp-server/src/memory-recall.ts`
- `packages/mcp-server/src/memory-receipt-verify.ts`

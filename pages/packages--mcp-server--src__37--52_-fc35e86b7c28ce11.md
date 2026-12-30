<!-- openwiki:v1 {"module":"packages/mcp-server/src (37/52)","sourcesHash":"4d6e6ff21f0362777a2bdf12ad3bc8ccaead3d1623ff8cb4176dc873bc15891c","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/memory-forget.ts","packages/mcp-server/src/memory-graph.ts","packages/mcp-server/src/memory-health-port.ts","packages/mcp-server/src/memory-health.ts","packages/mcp-server/src/memory-lineage.ts","packages/mcp-server/src/memory-linkage-audit.ts","packages/mcp-server/src/memory-policy.ts","packages/mcp-server/src/memory-provenance.ts","packages/mcp-server/src/memory-push.ts","packages/mcp-server/src/memory-quality.ts","packages/mcp-server/src/memory-quota.ts","packages/mcp-server/src/memory-recall-dataplane.ts"]} -->
# packages/mcp-server/src (37/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements dependency-injected memory governance, forgetting, provenance, health, quality, and recall post-processing primitives.

## Interface

- `packages/mcp-server/src/memory-forget.ts` exports `ForgetError`, `parseForgetRequest`, `parseForgetPayload`, `buildForgetEvent`, `forgetIdFor`, `forgetMarker`, `isForgetMarker`, `forgetEntries`, and `selectForRollback`, with limits and outcome vocabularies as constants. `forgetEntries` calls `parseForgetRequest`, `forgetIdFor`, injected `ForgetDeps`, and `buildForgetEvent`; `selectForRollback` calls injected `entriesCreatedAfter`.
- `packages/mcp-server/src/memory-graph.ts` exports `reduceEvent`, `graphLinks`, and `causalChain`. `packages/mcp-server/src/memory-lineage.ts` exports `buildLineage`; `packages/mcp-server/src/memory-linkage-audit.ts` exports `LINKAGE_AUDIT_SQL`, `summarizeLinkage`, and `scopeLinkageRows`; `packages/mcp-server/src/memory-provenance.ts` exports `memoryProvenance`.
- `packages/mcp-server/src/memory-health.ts` exports `scoreBank`, `validateHealthInputs`, `readHealthInputs`, `memoryHealthScorecard`, `claudeMemPlaneStatus`, and `parseMemoryHealthFlag`. `packages/mcp-server/src/memory-health-port.ts` exports `writerOfBank` and `indexHealthPort`, adapting `BankHealthSource.bankCounts` to `MemoryHealthPort.readBank`.
- `packages/mcp-server/src/memory-policy.ts` exports scope, grant, conflict, trust, expiry, and visibility functions including `parseScope`, `grantFor`, `parseGrants`, `conflictPlan`, `resolveTrust`, `memoryExpiry`, `grantedToCaller`, and `visibleToCaller`.
- `packages/mcp-server/src/memory-push.ts` exports `memoryPushFromEnv`, `pushQuery`, `focusHash`, `selectPush`, and `MemoryPushCache`. `packages/mcp-server/src/memory-quality.ts` exports `qualityOf` and `attachQuality`; `packages/mcp-server/src/memory-quota.ts` exports `parseMemoryQuota`, `checkQuota`, and `payloadIsSafe`.
- `packages/mcp-server/src/memory-recall-dataplane.ts` exports `recallKeep`, `applyRecallFeatures`, and `edgesShadowed`, using an injected `RecallPassContext`.

## Contracts

- `parseForgetRequest` in `packages/mcp-server/src/memory-forget.ts` rejects unknown keys, bad types, control characters, malformed ids, empty lists, more than 1000 raw ids, and more than 200 distinct ids; it de-duplicates and sorts ids. A `rollback` request requires `rollback_id` or `checkpoint_id`. `parseForgetPayload` rejects payloads over 16000 UTF-8 bytes, repeated ids, wrong truncated-id counts, and counts or plane tallies not summing to `entry_count`.
- `forgetEntries` re-validates its request. Initial reads and the mark propagate throws. An entry still open after not being changed causes a second read, and still-open then throws `ForgetError` with rule `store_inconsistent`. Plane `documentShared`, delete throws, and non-ok results become `skipped` or redacted, length-clipped `pending`; emit failure is returned in `ledger`, not thrown. Entries marked by another forget id, superseded, or missing do not get plane deletion in that call.
- `scoreBank` in `packages/mcp-server/src/memory-health.ts` returns all-null rates for zero entries and `null` for any rate whose denominator is zero. `validateHealthInputs` rejects non-counts, numerators above denominators, and `newestEntryMs === null` mismatched with `entryCount === 0`. `readHealthInputs` converts port errors, deadline failure, and invalid readings to `unavailable`; disabled `memoryHealthScorecard` returns without calling the port.
- `buildLineage` in `packages/mcp-server/src/memory-lineage.ts` catches entry and receipt reader rejects, caps each supersession direction by `maxHops`, stops on cycles, and always appends `outbox: not-applicable` and `cdc: not-recorded` stages after a found entry. `memoryProvenance` in `packages/mcp-server/src/memory-provenance.ts` throws `MemoryVerifyError` for a malformed or unknown starting id, records missing later links in `dangling`, treats a forget marker as terminal forward, and lets governance-lookup errors propagate.
- `grantFor` in `packages/mcp-server/src/memory-policy.ts` returns `null` when no grant matches; `"*"` matches only surfaces in `SURFACES`. `parseGrants` drops malformed grants after warning. `memoryExpiry` expires `30d` at `created + MEMORY_TTL_30D_MS`, expires `graph` when the graph lookup is `null` or terminal, and returns not-expired for other ttls and unparseable `30d` dates.
- `qualityOf` in `packages/mcp-server/src/memory-quality.ts` ignores a forgotten marker as supersession, prefers an explicit superseder over lifetime expiry, and gives unknown kinds no lifetime. `payloadIsSafe` in `packages/mcp-server/src/memory-quota.ts` allows only `PAYLOAD_FIELDS` and rejects string values changed by `redact`.

## Connections

`packages/mcp-server/src/memory-forget.ts` depends on `canonicalJson` and `sha256Hex` from `packages/mcp-server/src/event.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and types from `packages/mcp-server/src/types.ts`; storage, plane deletion, ledger emission, and time are injected. `packages/mcp-server/src/memory-policy.ts` also uses `normalizeIdentifier`, `redact`, and `TERMINAL_GRAPH_STATUSES` from `packages/mcp-server/src/index-sweep.ts`. `packages/mcp-server/src/memory-health.ts` uses `withDeadline`, `envFlag`, and claude-mem lifecycle helpers. `packages/mcp-server/src/memory-provenance.ts` uses `packages/mcp-server/src/memory-record.ts` and `packages/mcp-server/src/memory-verify.ts`. `packages/mcp-server/src/memory-recall-dataplane.ts` depends on the dataplane engine and memory feature modules, plus `packages/mcp-server/src/memory-recall.ts` and `packages/mcp-server/src/planes/hindsight.ts` types.

## Review notes

Check that `superseded_by === undefined` remains the only “in force” test in `packages/mcp-server/src/memory-forget.ts` and that forget markers are never parsed as entry ids. Check count, plane, payload-cap, and id-truncation consistency together, because `buildForgetEvent` relies on `parseForgetPayload`. Check bounded-concurrency helpers preserve input order when reads or re-reads change classification. In `packages/mcp-server/src/memory-health.ts` and `packages/mcp-server/src/memory-health-port.ts`, check clamping in the port against rejection in `validateHealthInputs`. In `packages/mcp-server/src/memory-recall-dataplane.ts`, check that only `inForceOnly` may withhold hits while later steps remain failure-tolerant.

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

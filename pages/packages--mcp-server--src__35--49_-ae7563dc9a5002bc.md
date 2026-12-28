<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/49)","sourcesHash":"2b68d7aa8b3c0e4fbf96c55a73e0d58aa2fda77fd2afaf4cefa8de67bf2acfc8","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/memory-digest.ts","packages/mcp-server/src/memory-forget-plane.ts","packages/mcp-server/src/memory-forget.ts","packages/mcp-server/src/memory-graph.ts","packages/mcp-server/src/memory-health-port.ts","packages/mcp-server/src/memory-health.ts","packages/mcp-server/src/memory-lineage.ts","packages/mcp-server/src/memory-linkage-audit.ts","packages/mcp-server/src/memory-policy.ts","packages/mcp-server/src/memory-provenance.ts","packages/mcp-server/src/memory-push.ts","packages/mcp-server/src/memory-quality.ts","packages/mcp-server/src/memory-quota.ts"]} -->
# packages/mcp-server/src (35/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements governed-memory support: subscription digests, forgetting, graph/health/lineage/provenance/quality views, and write-policy decisions.

## Interface

- `packages/mcp-server/src/memory-digest.ts` exports `parseSubscription`, `parseSubscriptionSeed`, `DigestBoard` (`subscribe`/`unsubscribe`/`list`), `matchesSubscription`, `digestSince`, `selectDigest`, `MemoryDigestSettings`, `DigestSubscription`, and constants including `DIGEST_MAX_SUBSCRIPTIONS`, `DIGEST_MAX_ENTRIES`, `DIGEST_WINDOW_MS`, `DIGEST_CANDIDATE_LIMIT`. Within the shown code, `parseSubscriptionSeed` calls `parseSubscription`; no other caller is shown.
- `packages/mcp-server/src/memory-forget.ts` exports `parseForgetRequest`, `forgetEntries`, `selectForRollback`, `buildForgetEvent`, `parseForgetPayload`, `assertForgetPayloadWithinCap`, `forgetIdFor`, `forgetMarker`, `isForgetId`, `isForgetMarker`, `forgetIdOfMarker`, `forgetIdempotencyKey`, `ForgetError`, associated types, and limit/marker constants.
- `packages/mcp-server/src/memory-forget-plane.ts` exports `ForgetUnavailableError`, `forgetDocumentId`, and `planeDeleteFor`, which returns the `deletePlaneDocument`-shaped function used by `forgetEntries`.
- `packages/mcp-server/src/memory-graph.ts` exports `reduceEvent`, `graphLinks`, `causalChain`, `ReducedEvent`, `LINKED_EVENTS`, and `CAUSAL_WINDOW`.
- `packages/mcp-server/src/memory-health.ts` exports `parseMemoryHealthFlag`, `scoreBank`, `validateHealthInputs`, `readHealthInputs`, `memoryHealthScorecard`, and the port/reading/score types. `packages/mcp-server/src/memory-health-port.ts` exports `writerOfBank` and `indexHealthPort`, which implements that port from `BankHealthSource.bankCounts`.
- `packages/mcp-server/src/memory-lineage.ts` exports `buildLineage`, `LINEAGE_MAX_HOPS`, and lineage/reader types. `packages/mcp-server/src/memory-provenance.ts` exports `memoryProvenance` and its deps/result types.
- `packages/mcp-server/src/memory-linkage-audit.ts` exports `summarizeLinkage`, `scopeLinkageRows`, `LINKAGE_AUDIT_SQL`, and row/audit types.
- `packages/mcp-server/src/memory-policy.ts` exports `parseScope`, `normalizeSubject`, `conflictKey`, `DEFAULT_GRANTS`, `grantFor`, `allowedForWriter`, `parseGrants`, `conflictPlan`, `TRUST_SHELF_LIFE_DAYS`, `reverifyAfter`, `needsReverification`, `resolveTrust`, `resolveActor`, `isTerminalGraphStatus`, `memoryGraphId`, `memoryExpiry`, `grantedToCaller`, `visibleToCaller`, and related types/constants.
- `packages/mcp-server/src/memory-push.ts` exports `memoryPushFromEnv`, `pushQuery`, `focusHash`, `selectPush`, `MemoryPushCache`, and push constants. `packages/mcp-server/src/memory-quality.ts` exports `MEMORY_KIND_LIFETIME_DAYS`, `memoryKindLifetimeMs`, `qualityOf`, and `attachQuality`. `packages/mcp-server/src/memory-quota.ts` exports `parseMemoryQuota`, `checkQuota`, `payloadIsSafe`, `PAYLOAD_FIELDS`, and `QUOTA_REFUSAL_REMEDY`.

## Contracts

- Digest subscriptions require an already-canonical scope, deduplicate and sort `kinds`, trim/lowercase `subject_prefix` (1–120 chars), cap a board at 20 per surface, cap selected digest entries at 8, de-duplicate by `id`, exclude `superseded_by !== undefined` or `expired === true`, and match only `created > max(since, now - DIGEST_WINDOW_MS)`.
- `parseForgetRequest` and `parseForgetPayload` reject unknown keys, bad types/patterns, control characters, and inconsistent counts; requests allow 1–200 distinct sorted entry ids from at most 1000 raw ids, and `rollback` requires `rollback_id` or `checkpoint_id`. `forgetIdFor` hashes sorted distinct ids with reason/rollback/checkpoint. `forgetEntries` re-validates, reads, marks open entries, then deletes plane documents with concurrency 4 for entries marked by this call or the same forget id; skipped plane handling applies to other-forgotten, superseded, and missing entries. Emit failure is reported in `ledger`, not thrown; read/mark failure propagates.
- `planeDeleteFor` returns skipped results for null config, VM guest, or no document id; `not-found`/false delete is `absent`; retryable is true only for `timeout`, `network`, `server`, and `rate-limit` kinds.
- Health scoring returns `null` ratios for zero denominators, `no-data` for zero entries, rejects readings where numerators exceed denominators or `entryCount === 0` disagrees with `newestEntryMs === null`, and converts timeout/error/invalid reads to `unavailable`. Disabled scorecards return without calling the port.
- `buildLineage` bounds each supersession direction by `maxHops` (default 10), stops on cycles and reports `failed`, returns early with `complete: false` when the head entry is absent/unknown, and always appends `outbox: not-applicable` and `cdc: not-recorded` stages when the head exists. `memoryProvenance` throws `MemoryVerifyError` only for malformed/unknown starting id in the shown code; missing later links go to `dangling`.
- Policy is deny-by-omission in `grantFor`: unknown writers do not match `"*"`, `self` grants require `scope.id === writer`, `parseScope` returns `null` for unrecognised scope classes or `global:<​id>`, global scope sets `requiresReview`, `decision` with subject resolves `versioned`, `todo` with subject resolves `lww`, and unreviewed non-`agent-claimed` trust downgrades unless `verified-by-test` has `sourceEventVerified`.
- Push selection drops `stale` hits, other-repo hits, empty redacted text, and hazard-regex matches, caps at 3 items and 200-char bodies, and caches at most 500 sessions with 300000 ms non-empty / 60000 ms empty validity. Quality marks superseded before lifetime staleness and treats only `verified-by-test`/`human-confirmed` trust or `ledger_status: "verified"` as verified. Quota parsing returns `null` unless a safe integer ≥1; superseding writes pass `checkQuota` regardless of count.

## Connections

- `packages/mcp-server/src/memory-digest.ts` depends on `canonicalMemoryScope` from `packages/mcp-server/src/memory-scope.ts`, `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`, and types/constants from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/memory-forget.ts` depends on `canonicalJson`/`sha256Hex` from `packages/mcp-server/src/event.ts` and `redact` from `packages/mcp-server/src/redact.ts`; its store, plane, ledger, and clock access are injected via `ForgetDeps` and `RollbackSelectDeps`. `packages/mcp-server/src/memory-forget-plane.ts` depends on `retainDocumentId`, Hindsight plane helpers, and `MemoryEntry`.
- `packages/mcp-server/src/memory-health.ts` depends on `withDeadline` and `envFlag`; `packages/mcp-server/src/memory-policy.ts` depends on `normalizeIdentifier`, `redact`, `TERMINAL_GRAPH_STATUSES`, and shared types. `packages/mcp-server/src/memory-provenance.ts` depends on `memory-record.ts` and `memory-verify.ts`. `packages/mcp-server/src/memory-push.ts` depends on `envFlag`, `DerivedMemoryHit`, and `STEERING_AGENT_HAZARD_RE`. `packages/mcp-server/src/memory-quality.ts` and `packages/mcp-server/src/memory-quota.ts` depend on forgotten-marker/redact helpers shown in their imports.

## Review notes

- Check any change to marker handling against both readers of `superseded_by`: digest/quality code distinguishes `forgotten:` markers, while forget classification treats any defined `superseded_by` as not open.
- Check caps and ordering together: digest candidate/entry limits, forget raw/distinct/payload limits, rollback limit/truncation, lineage/provenance hop bounds, and push cache eviction.
- Check failure mapping changes in `forgetEntries`, `planeDeleteFor`, `readHealthInputs`, and `buildLineage`, especially cases converted to reports/statuses instead of throws.
- Check scope normalisation and grant changes against `visibleToCaller` and `grantedToCaller`, since repo/agent/graph visibility is enforced separately from write grants.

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

- `packages/mcp-server/src/memory-digest.ts`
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

<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/49)","sourcesHash":"df40f0c4b4740488d162b851a10fa6b2f7d3a1d8c34712d71ff43e925286dbd7","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/memory-digest.ts","packages/mcp-server/src/memory-forget-plane.ts","packages/mcp-server/src/memory-forget.ts","packages/mcp-server/src/memory-graph.ts","packages/mcp-server/src/memory-health-port.ts","packages/mcp-server/src/memory-health.ts","packages/mcp-server/src/memory-lineage.ts","packages/mcp-server/src/memory-linkage-audit.ts","packages/mcp-server/src/memory-policy.ts","packages/mcp-server/src/memory-provenance.ts","packages/mcp-server/src/memory-push.ts","packages/mcp-server/src/memory-quality.ts","packages/mcp-server/src/memory-quota.ts"]} -->
# packages/mcp-server/src (35/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements memory subscriptions and digests, forgetting, governance policy, and read-time quality, health, lineage, provenance, push, quota, and linkage checks over memory entries.

## Interface

- `packages/mcp-server/src/memory-digest.ts` exports `parseSubscription`, `parseSubscriptionSeed`, `DigestBoard`, `matchesSubscription`, `digestSince`, `selectDigest`, and constants including `DIGEST_MAX_SUBSCRIPTIONS`, `DIGEST_MAX_ENTRIES`, `DIGEST_WINDOW_MS`, and `DIGEST_CANDIDATE_LIMIT`; within the given source, `parseSubscriptionSeed` calls `parseSubscription` and `DigestBoard` is seeded from its constructor argument.
- `packages/mcp-server/src/memory-forget.ts` exports `parseForgetRequest`, `forgetIdFor`, `forgetMarker`, `isForgetMarker`, `forgetIdOfMarker`, `parseForgetPayload`, `buildForgetEvent`, `assertForgetPayloadWithinCap`, `forgetEntries`, and `selectForRollback`; `forgetEntries` calls the injected `ForgetDeps` and re-validates its request with `parseForgetRequest`.
- `packages/mcp-server/src/memory-forget-plane.ts` exports `ForgetUnavailableError`, `forgetDocumentId`, and `planeDeleteFor`, which returns the `deletePlaneDocument` function consumed by `forgetEntries`.
- `packages/mcp-server/src/memory-policy.ts` exports `parseScope`, `grantFor`, `allowedForWriter`, `parseGrants`, `conflictPlan`, `resolveTrust`, `resolveActor`, `memoryExpiry`, `grantedToCaller`, and `visibleToCaller`.
- `packages/mcp-server/src/memory-health.ts` exports `parseMemoryHealthFlag`, `scoreBank`, `validateHealthInputs`, `readHealthInputs`, and `memoryHealthScorecard`; `packages/mcp-server/src/memory-health-port.ts` exports `writerOfBank` and `indexHealthPort`.
- `packages/mcp-server/src/memory-graph.ts` exports `reduceEvent`, `graphLinks`, and `causalChain`; `packages/mcp-server/src/memory-lineage.ts` exports `buildLineage`; `packages/mcp-server/src/memory-provenance.ts` exports `memoryProvenance`.
- `packages/mcp-server/src/memory-push.ts` exports `memoryPushFromEnv`, `pushQuery`, `focusHash`, `selectPush`, and `MemoryPushCache`; `packages/mcp-server/src/memory-quality.ts` exports `qualityOf` and `attachQuality`; `packages/mcp-server/src/memory-quota.ts` exports `parseMemoryQuota`, `checkQuota`, and `payloadIsSafe`; `packages/mcp-server/src/memory-linkage-audit.ts` exports `summarizeLinkage` and `scopeLinkageRows`.

## Contracts

- `parseSubscription` in `packages/mcp-server/src/memory-digest.ts` refuses a scope that is not already canonical, kinds outside `MEMORY_KINDS`, and a `subject_prefix` that is blank or over 120 characters; kinds are deduplicated and sorted, and the prefix is trimmed and lowercased. `DigestBoard.subscribe` returns `false` at 20 subscriptions per surface unless replacing an existing key, and `selectDigest` excludes entries with `superseded_by !== undefined` or `expired === true`, deduplicates by `id`, sorts newest first, and caps at 8.
- `matchesSubscription` requires exact scope, listed kind when kinds are non-empty, case-insensitive subject prefix, a finite `created` parse, and `createdMs > max(Date.parse(sub.since), nowMs - DIGEST_WINDOW_MS)`.
- `parseForgetRequest` in `packages/mcp-server/src/memory-forget.ts` throws or returns `ForgetError` with `rule` and `path` for unknown keys, bad types, control characters, malformed ids, more than 1000 raw or 200 distinct entry ids, an empty list, and a `rollback` reason with neither `rollback_id` nor `checkpoint_id`. `forgetMarker` throws on a malformed forget id.
- `forgetEntries` reads before marking, marks only entries classified open, re-reads an open entry that the mark did not change and throws `store_inconsistent` if it is still open, attempts plane deletion only for `marked` and own-`already_forgotten` entries, reports plane throws as pending retryable, and reports emit failure in `ledger` without throwing.
- `parseForgetPayload` enforces the 16000-byte cap, exact keys, `entry_ids` length equal to `min(entry_count, 50)`, and counts and plane maps each summing to `entry_count`. `selectForRollback` requires ISO `after`, `until` not before `after`, and `limit` between 1 and 5000.
- `scoreBank` in `packages/mcp-server/src/memory-health.ts` returns `no-data` with all fields null when `entryCount === 0`, and `ratio` returns null on a zero denominator. `validateHealthInputs` returns null for non-counts, mismatched `newestEntryMs`, and numerators above denominators; `readHealthInputs` returns `unavailable` for timeout, error, or invalid instead of throwing.
- `buildLineage` in `packages/mcp-server/src/memory-lineage.ts` bounds each supersession direction by `maxHops` (default 10), stops on a visited id and marks supersession `failed` for a cycle, and wraps reader calls so rejections become `unknown`.
- `grantFor` in `packages/mcp-server/src/memory-policy.ts` returns null when no grant matches scope class, kind, surface, wildcard-known-surface, and `self` conditions. `memoryExpiry` expires `30d` at `created + 30 days` inclusively, expires `graph` when the graph lookup is null or terminal, and otherwise returns not expired, including for unparseable `created`.
- `selectPush` in `packages/mcp-server/src/memory-push.ts` drops stale hits, hits retained for another repository, empty redacted text, and text matching `STEERING_AGENT_HAZARD_RE`, then caps at 3 items and 200 characters. `payloadIsSafe` in `packages/mcp-server/src/memory-quota.ts` returns false for keys outside `PAYLOAD_FIELDS` or string values changed by `redact`.

## Connections

- `packages/mcp-server/src/memory-digest.ts` depends on `canonicalMemoryScope` from `packages/mcp-server/src/memory-scope.ts` and types from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/memory-forget.ts` depends on `canonicalJson` and `sha256Hex` from `packages/mcp-server/src/event.ts` and `redact` from `packages/mcp-server/src/redact.ts`; `packages/mcp-server/src/memory-forget-plane.ts` depends on `retainDocumentId`, `bankForSurface`, and `deleteDocument` from the Hindsight plane modules named in its imports.
- `packages/mcp-server/src/memory-policy.ts` depends on `normalizeIdentifier`, `redact`, and `TERMINAL_GRAPH_STATUSES`; `packages/mcp-server/src/memory-health.ts` depends on `withDeadline`; `packages/mcp-server/src/memory-provenance.ts` depends on `memory-record.ts` and `memory-verify.ts`; `packages/mcp-server/src/memory-push.ts` depends on `DerivedMemoryHit` and `STEERING_AGENT_HAZARD_RE`.

## Review notes

- Check boundary changes in `packages/mcp-server/src/memory-digest.ts` and `packages/mcp-server/src/memory-forget.ts`: strict `>` versus `>=` on windows and `after`, caps applied before versus after deduplication, and sort stability on equal `created` values.
- Check that `superseded_by` handling stays consistent across `selectDigest`, `qualityOf`, `memoryProvenance`, and `forgetEntries`, especially the `forgotten:` marker versus a real superseder id.
- Check any change to `ForgetDeps.markForgotten` usage in `packages/mcp-server/src/memory-forget.ts` against the one-statement, no-overwrite shape the code assumes, and that plane and ledger failures remain reported rather than thrown.
- Check `validateHealthInputs`, `visibleToCaller`, and `grantedToCaller` for new fields or scope spellings, since each silently returns null or false on unrecognised input.
- Check `parseGrants` and `DEFAULT_GRANTS` changes in `packages/mcp-server/src/memory-policy.ts` for wildcard, `self`, and scope-class interactions, and `checkQuota` for the read-then-compare sequence with no locking in the given code.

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

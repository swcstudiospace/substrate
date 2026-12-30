<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/52)","sourcesHash":"c160f595f5cda0e85a0f84eefea2943ae7299b904f8b7c5233aa99443d70d846","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/orchestration.ts","packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts","packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts","packages/mcp-server/src/r2.ts","packages/mcp-server/src/rag-flow.ts","packages/mcp-server/src/rag-machine.ts","packages/mcp-server/src/rag-retry.ts"]} -->
# packages/mcp-server/src (41/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides pure decision logic, validation, and in-process state for delegation, parity checks, phase and planning helpers, presence, preload, R2, and RAG serving.

## Interface

- `packages/mcp-server/src/orchestration.ts`: `agentNamespace`, `checkDelegationPermission`, `buildDelegation`, `recordDelegationAudit` (`DelegationAuditPort`), `LeaderFence.acquire/renew/assertFresh/fencedWrite/snapshot`, and `DelegationQueue.enqueue/dequeue/fail/listDead/deadCount/pendingCount`.
- `packages/mcp-server/src/outbox-file.ts`: `outboxBackoffMs` and `OutboxFile.read/append/rewrite` with `durable`.
- `packages/mcp-server/src/parity-gate.ts`: `checkRecordMapping`, `flattenedNameMatches`, `manifestRecords`, `citationMatches`, `runSample`, `FROZEN_SAMPLE`, `PARITY_THRESHOLD`, `SAMPLE_TOP_K`; `packages/mcp-server/src/parity-run.ts`: `parsePartArgs`, `reasonCategory`, `runPartA`, `runPartB`, `runParity`, which call the gate functions.
- `packages/mcp-server/src/phase-entry.ts`: `phaseEntryFromEnv`, `parsePhaseEntryInput`, `nodeSuffix`, `matchSimilarNode`, `summarizeSimilar` and window/limit constants.
- `packages/mcp-server/src/phase-retrieval.ts`: `parsePhaseFindInput`, `labelsOf`, `snippetOf`, `cardFrom`, `rankAndCap`.
- `packages/mcp-server/src/plan-hint.ts`: `hintQuery`, `shapeHint`, `planHintFor`.
- `packages/mcp-server/src/planning-backlog.ts`: `PlanningBacklog.select/stored/failed`; `packages/mcp-server/src/planning-coedit.ts`: `sectionSubject`, `parseSectionRef`, `parseSectionText`, `sectionOfSubject`; `packages/mcp-server/src/planning-hash-store.ts`: `planningDestinationKey`, `planningPageKey`, `memoryPlanningHashStore`, `bunPlanningHashStore`.
- `packages/mcp-server/src/preload.ts`: `RepoAccess.record/topRepos/size`, `requireComplete`, `startPreloader`.
- `packages/mcp-server/src/presence.ts`: `presenceFromEnv`, `presenceTtlS`, `readWorkItems`, `derivePresenceState`, `normalizePresencePath`, `pathsOverlap`, `overlappingFiles`, `PresenceBoard.publish/clear/who`.
- `packages/mcp-server/src/programme-graph.ts`: `programmeFromEnv`, `parseMember`, `foldMembers`, `estateFrontier`, `memberKey`.
- `packages/mcp-server/src/r2.ts`: `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters`, `lockHolds`, `r2RetentionProbe`.
- `packages/mcp-server/src/rag-flow.ts`: `searchThroughRag`, `ingestThroughRag`, `queryLightragThroughRag`; `packages/mcp-server/src/rag-machine.ts`: `RagStateMachine`, singleton `ragMachine`, `resetRagMachine`, `ingestRefusalIsGate`, `getCachedRagResult`, `setCachedRagResult`, `lightragReplayKey`, `withLightragNotice`, `augmentRagQuery`, `ragGraphCounts`, `hindsightRagFallback`; `packages/mcp-server/src/rag-retry.ts`: `ragRetryDelay`.

## Contracts

- Delegation permission returns `empty-allowlist` when the allowlist has size 0 and `not-allowed` unless both sessions hold the repo; `DelegationQueue.enqueue` throws on duplicate id, and `dequeue`/`fail` move expired or failed entries to the dead-letter list.
- `LeaderFence` stores one lease per worktree; `assertFresh` rejects missing holds, holder mismatch, and epoch or lease-id mismatch, and `fencedWrite` does not invoke its callback when that check fails.
- `OutboxFile.read` returns `null` for missing or unreadable files and skips malformed or invalid lines; failed appends or rewrites set `durable` false until a later save succeeds, after which appends become whole-file rewrites.
- Parity fails with no mismatches listed when the listing is truncated or there are no records; any unmatched record, document, or field difference makes `checkRecordMapping` not ok, and `runSample` requires at least one query and `rate >= threshold`.
- Input parsers in phase, planning, presence, and programme files reject malformed ids, out-of-range limits, oversized text, and duplicate work-item ids with `{ok:false}` results rather than throwing.
- `PresenceBoard` prunes expired entries on reads and writes, keys entries by surface and session, and rejects new entries at total or per-surface caps.
- `loadR2Settings` returns `null` without an endpoint and throws `PlaneConfigError` for missing or half-configured key pairs; `lockHolds` returns false for disabled rules, prefix mismatches, and unknown condition types.
- RAG admission admits one half-open probe, refuses while cooling or probing, settles probes in `finally`, and does not retry circuit-open or timed-out LightRAG failures; degraded or fallback results are not stored in the replay cache.
- `planHintFor` resolves `null` on refusal, error, or deadline rather than rejecting.

## Connections

- `packages/mcp-server/src/orchestration.ts` imports from `packages/mcp-server/src/handoff.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/repo-allowlist.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/parity-run.ts` imports `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/parity-gate.ts`, `packages/mcp-server/src/planes/lightrag-bulk.ts`, and `packages/mcp-server/src/planes/lightrag.ts`; the gate also uses `@​substrate/corpus` and `packages/mcp-server/src/planes/lightrag.ts`.
- `packages/mcp-server/src/rag-flow.ts` and `packages/mcp-server/src/rag-machine.ts` depend on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/docs-search.ts`, `packages/mcp-server/src/planes/lightrag.ts`, `packages/mcp-server/src/rag-retry.ts`, and types from `packages/mcp-server/src/service.ts` and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/planning-backlog.ts` uses `packages/mcp-server/src/docs-ingest.ts` types and `planningPageKey`; `packages/mcp-server/src/r2.ts` uses `packages/mcp-server/src/blob-store-s3.ts`, `packages/mcp-server/src/ledger-period-archive.ts`, `packages/mcp-server/src/planes/plane-kit.ts`, and `zod`.
- Several modules use `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/repo-scope.ts`, and Node `fs`, `path`, `crypto`, or timers.

## Review notes

- Check TTL normalization, epoch and lease-id comparisons, and expiry boundaries when lease, fence, queue, presence, or preload code changes.
- Check that parity path comparisons keep `/` boundaries, handling of `file:​//` and flattened names, and fail-closed truncated or empty inputs.
- Check redaction order in `snippetOf`, reason sanitization in `reasonCategory`, and error-code-only reporting in `countedR2Client` and `OutboxFile`.
- Check RAG probe ownership, replay-key scoping by surface, deep copying at cache boundaries, and that partial or degraded replies remain uncached.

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

- `packages/mcp-server/src/orchestration.ts`
- `packages/mcp-server/src/outbox-file.ts`
- `packages/mcp-server/src/parity-gate.ts`
- `packages/mcp-server/src/parity-run.ts`
- `packages/mcp-server/src/phase-entry.ts`
- `packages/mcp-server/src/phase-retrieval.ts`
- `packages/mcp-server/src/plan-hint.ts`
- `packages/mcp-server/src/planning-backlog.ts`
- `packages/mcp-server/src/planning-coedit.ts`
- `packages/mcp-server/src/planning-hash-store.ts`
- `packages/mcp-server/src/preload.ts`
- `packages/mcp-server/src/presence.ts`
- `packages/mcp-server/src/programme-graph.ts`
- `packages/mcp-server/src/r2.ts`
- `packages/mcp-server/src/rag-flow.ts`
- `packages/mcp-server/src/rag-machine.ts`
- `packages/mcp-server/src/rag-retry.ts`

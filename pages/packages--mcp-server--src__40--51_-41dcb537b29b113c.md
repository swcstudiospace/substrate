<!-- openwiki:v1 {"module":"packages/mcp-server/src (40/51)","sourcesHash":"f4126b55656ee7412cc43583b7617d15610f317b040df62a2a779618e1716f42","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts","packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts","packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts"]} -->
# packages/mcp-server/src (40/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides observability, audit gating, programme orchestration, parity checks, phase retrieval, planning support, cache preload, presence, and durable outbox helpers.

## Interface

- `packages/mcp-server/src/observe.ts` exports `createObservability`, `createTraceExporter`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `toolCallsIn`, `toolLabel`, `auditToolCalls`, `reportDeniedToolCalls`, `recordToolDispatch`, `measureToolDispatch`, `auditRefusal`, `traceparentOf`, `startRequestSpan`, `buildGraphEvidence`, `chainState`, plus `Observability`, `SloHistory`, `CheckpointWrite`, `CheckpointFiles`, and `McpToolCall`. Its `Observability` object supplies instruments, tracer, audit log, SLO evaluation, checkpointing, and the `SubstrateObserver` used internally.
- `packages/mcp-server/src/orchestration.ts` exports `agentNamespace`, `checkDelegationPermission`, `buildDelegation`, `recordDelegationAudit`, `LeaderFence`, and `DelegationQueue`.
- `packages/mcp-server/src/outbox-file.ts` exports `OutboxFile` and `outboxBackoffMs`.
- `packages/mcp-server/src/parity-gate.ts` exports `checkRecordMapping`, `manifestRecords`, `flattenedNameMatches`, `citationMatches`, `runSample`, `FROZEN_SAMPLE`, `PARITY_THRESHOLD`, and `SAMPLE_TOP_K`; `packages/mcp-server/src/parity-run.ts` exports `parsePartArgs`, `reasonCategory`, `runPartA`, `runPartB`, and `runParity`, which call those comparators.
- `packages/mcp-server/src/phase-entry.ts` exports `parsePhaseEntryInput`, `matchSimilarNode`, and `summarizeSimilar`. `packages/mcp-server/src/phase-retrieval.ts` exports `parsePhaseFindInput`, `labelsOf`, `snippetOf`, `cardFrom`, and `rankAndCap`. `packages/mcp-server/src/plan-hint.ts` exports `hintQuery`, `shapeHint`, and `planHintFor`.
- `packages/mcp-server/src/planning-backlog.ts` exports `PlanningBacklog`; `packages/mcp-server/src/planning-coedit.ts` exports `sectionSubject`, `parseSectionRef`, `parseSectionText`, and `sectionOfSubject`; `packages/mcp-server/src/planning-hash-store.ts` exports `planningDestinationKey`, `planningPageKey`, `memoryPlanningHashStore`, and `bunPlanningHashStore`.
- `packages/mcp-server/src/preload.ts` exports `RepoAccess`, `requireComplete`, and `startPreloader`. `packages/mcp-server/src/presence.ts` exports `presenceFromEnv`, `presenceTtlS`, `readWorkItems`, `derivePresenceState`, `normalizePresencePath`, `pathsOverlap`, `overlappingFiles`, and `PresenceBoard`. `packages/mcp-server/src/programme-graph.ts` exports `programmeFromEnv`, `parseMember`, `foldMembers`, and `estateFrontier`.

## Contracts

- `packages/mcp-server/src/observe.ts`: `normalizeRoute` returns a listed route or `"[redacted]"`; `toolLabel` returns a served name or `"unrecognized"`. `auditToolCalls` processes fail-closed calls first; an `AuditUnavailableError` creates a denial, records a denied attempt, and appends one `batchNotDispatched` correction per graph. Once denied, later calls are not recorded as allowed. For MCP transport, denied calls are also reported. `measureToolDispatch` records latency and `ok`/`error` outcomes even when dispatch throws, then propagates the error.
- `packages/mcp-server/src/observe.ts` checkpoint writes use `<​path>.part` plus rename, reject oversized serialisations, deduplicate failure logs by reason, and share one in-flight write; `flush` waits for in-flight work before a fresh write.
- `packages/mcp-server/src/orchestration.ts`: empty allowlists deny delegation; non-granted claims deny fencing; `assertFresh` requires matching surface, session, epoch, and lease id. `DelegationQueue.enqueue` throws on duplicate ids; `dequeue` moves expired entries to the dead-letter list.
- `packages/mcp-server/src/outbox-file.ts`: reads keep the last entry per key and count malformed lines; failed appends or rewrites set `durable` false until a later write succeeds. After failure, appends rewrite the whole snapshot.
- `packages/mcp-server/src/parity-gate.ts`: truncated listings and empty record sets fail; sample success requires at least one query and `rate >= threshold`, checking only five sources.
- Input parsers in `packages/mcp-server/src/phase-entry.ts`, `packages/mcp-server/src/phase-retrieval.ts`, `packages/mcp-server/src/planning-coedit.ts`, and `packages/mcp-server/src/programme-graph.ts` validate identifiers, limits, and text sizes and return problem objects rather than throwing for those cases.

## Connections

- `packages/mcp-server/src/observe.ts` depends on `@​substrate/audit`, `@​substrate/observability`, `@​substrate/evidence`, local config, service types, tool names, cardinality limits, and metrics history.
- `packages/mcp-server/src/orchestration.ts` depends on local handoff, lease, repo-allowlist, and surface types. `packages/mcp-server/src/parity-run.ts` depends on local config, LightRAG planes, and `packages/mcp-server/src/parity-gate.ts`, which depends on `@​substrate/corpus`.
- `packages/mcp-server/src/planning-backlog.ts` depends on docs-ingest types and `packages/mcp-server/src/planning-hash-store.ts`. `packages/mcp-server/src/preload.ts` depends on brief and config types. `packages/mcp-server/src/plan-hint.ts` depends on the local Nexus port type.

## Review notes

- Check changes to audit ordering, denial handling, batch correction grouping, and bounded labels in `packages/mcp-server/src/observe.ts` against dispatch behaviour.
- Check checkpoint single-flight, restore, size-limit, and timer changes for lost or overlapping writes.
- Check fence epoch and lease-id changes, queue expiry ordering, and outbox failure recovery.
- Check parser bounds and redaction-before-truncation in phase retrieval and planning code.
- Check parity fail-closed cases, citation suffix matching, and plane-reason categorisation.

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

- `packages/mcp-server/src/observe.ts`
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

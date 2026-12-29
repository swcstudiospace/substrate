<!-- openwiki:v1 {"module":"packages/mcp-server/src (39/50)","sourcesHash":"e96ee252d19f5c0bde64063e0defb76acaa6757c12c2cb59d86f07e1737ad902","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts","packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts","packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts"]} -->
# packages/mcp-server/src (39/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides observability and audit adapters plus pure validation, queueing, fencing, and selection helpers for the MCP server in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/observe.ts`: exports `SUBSTRATE_VERSION`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `createTraceExporter`, `createObservability`, `toolCallsIn`, `toolLabel`, `auditToolCalls`, `recordToolDispatch`, `measureToolDispatch`, `auditRefusal`, `traceparentOf`, `startRequestSpan`, `buildGraphEvidence`, `chainState`, `MAX_EVIDENCE_RECORDS`, the `Observability`, `CheckpointWrite`, `CheckpointFiles`, `McpToolCall`, `AuditOutcome`, and `ToolDispatchSample` types, and re-exports `auditStats` and `renderEvidenceHtml`. `createObservability` returns instruments, tracer, audit, SLO targets, observer, snapshot and evaluation methods, `checkpoint`, `flush`, `start`, and `stop`.
- `packages/mcp-server/src/orchestration.ts`: exports `agentNamespace`, `checkDelegationPermission`, `buildDelegation`, `recordDelegationAudit`, `LeaderFence`, `DelegationQueue`, and their delegation, fence-token, queue, and dead-letter types.
- `packages/mcp-server/src/outbox-file.ts`: exports `OutboxFile`, `outboxBackoffMs`, `OutboxFileOptions`, and `OutboxFileRead`.
- `packages/mcp-server/src/parity-gate.ts`: exports `checkRecordMapping`, `flattenedNameMatches`, `manifestRecords`, `citationMatches`, `runSample`, `FROZEN_SAMPLE`, `PARITY_THRESHOLD`, and `SAMPLE_TOP_K`. `packages/mcp-server/src/parity-run.ts` exports `parsePartArgs`, `reasonCategory`, `runPartA`, `runPartB`, and `runParity`, importing those comparators for its I/O.
- `packages/mcp-server/src/phase-entry.ts`: exports `phaseEntryFromEnv`, `parsePhaseEntryInput`, `nodeSuffix`, `matchSimilarNode`, and `summarizeSimilar`. `packages/mcp-server/src/phase-retrieval.ts` exports `parsePhaseFindInput`, `labelsOf`, `snippetOf`, `cardFrom`, and `rankAndCap`. `packages/mcp-server/src/plan-hint.ts` exports `hintQuery`, `shapeHint`, and `planHintFor`.
- `packages/mcp-server/src/planning-backlog.ts` exports `PlanningBacklog`; `packages/mcp-server/src/planning-coedit.ts` exports `sectionSubject`, `parseSectionRef`, `parseSectionText`, and `sectionOfSubject`; `packages/mcp-server/src/planning-hash-store.ts` exports `planningDestinationKey`, `planningPageKey`, `memoryPlanningHashStore`, and `bunPlanningHashStore`.
- `packages/mcp-server/src/preload.ts`: exports `RepoAccess`, `requireComplete`, and `startPreloader`. `packages/mcp-server/src/presence.ts` exports `presenceFromEnv`, `normalizePresencePath`, `pathsOverlap`, `overlappingFiles`, and `PresenceBoard`. `packages/mcp-server/src/programme-graph.ts` exports `programmeFromEnv`, `parseMember`, `foldMembers`, and `estateFrontier`.

## Contracts

`observe.ts` bounds route and tool metric labels through `KNOWN_ROUTES` and `KNOWN_TOOLS`, with unknown tools becoming `unrecognized`. `auditToolCalls` sorts fail-closed calls before fail-open calls, stops recording further calls as allowed after a denial, rethrows non-`AuditUnavailableError` errors, and appends per-graph `batchNotDispatched` corrections. `recordClaimWithdrawal` converts append failure to `written: false`, records the audit metric, and writes to stderr. Checkpoint writes are single-flight through `checkpointOnce`; `flush` waits for an in-flight write before starting a fresh one. `writeCheckpoint` returns, rather than throws, when no path is configured or the serialized checkpoint exceeds `MAX_CHECKPOINT_BYTES`. `refreshPlaneGauges` is single-flight and clears its reading on failure.

`orchestration.ts` returns `empty-allowlist` or `not-allowed` from `checkDelegationPermission` when either session lacks the repo. `LeaderFence.assertFresh` requires matching surface, session, epoch, and lease id before `fencedWrite` invokes its callback. `DelegationQueue.enqueue` throws on duplicate ids; `dequeue` moves expired entries to the dead-letter list and returns live entries in enqueue order.

`outbox-file.ts` keeps the last valid line per key on read, counts malformed lines, sets `durable` false after a failed save, and rewrites the whole snapshot after an unsaved state. `parity-gate.ts` fails record mapping when the listing is truncated or the record set is empty, and `runSample` requires at least one query and a rate at or above its threshold. `phase-entry.ts`, `phase-retrieval.ts`, `planning-coedit.ts`, and `programme-graph.ts` reject inputs outside their stated regex, length, and limit bounds. `planHintFor` races recall against a deadline and returns `null` on refusal, error, or timeout. `PlanningBacklog.select` skips pages whose current content hash was previously refused and orders remaining pages by failure count, then urgency. `PresenceBoard` prunes expired entries on reads and writes and enforces total and per-surface caps.

## Connections

These files depend on `@​substrate/audit`, `@​substrate/observability`, `@​substrate/evidence`, and `@​substrate/corpus`, on Node `fs`, `http`, `crypto`, and `path`, and on sibling modules including `config.ts`, `service.ts`, `types.ts`, `redact.ts`, `lease.ts`, `handoff.ts`, `repo-allowlist.ts`, `env-flag.ts`, `repo-scope.ts`, `metrics-history.ts`, `audit-alarm.ts`, `insights/route.ts`, `dataplane/features/observability/cardinality.ts`, `planes/lightrag.ts`, `planes/lightrag-bulk.ts`, `docs-ingest.ts`, and `anda/port.ts`.

## Review notes

Check that new routes and tools are added to `KNOWN_ROUTES` and `KNOWN_TOOLS` in `observe.ts`. Check audit ordering, denial propagation, `onAuditUnwritten` calls, and per-graph correction grouping when batch behaviour changes. Check checkpoint single-flight, size-limit, and restore-seeding paths together. Check that parity comparators still fail closed on truncated or empty inputs, that `snippetOf` redacts before truncating, and that new caps in `preload.ts`, `presence.ts`, and `planning-hash-store.ts` are enforced at every write path.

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

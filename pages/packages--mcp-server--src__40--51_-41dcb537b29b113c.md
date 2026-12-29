<!-- openwiki:v1 {"module":"packages/mcp-server/src (40/51)","sourcesHash":"97312025825820ddeb61d92792651f1d91b8dd470729b99106581cca03d1d6f8","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts","packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts","packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts","packages/mcp-server/src/r2.ts"]} -->
# packages/mcp-server/src (40/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` adapts observability, audit, and evidence for the MCP server and hosts small pure decision modules for delegation, parity checks, phase recall, planning, preload, presence, programme graphs, and R2 archiving.

## Interface

- `packages/mcp-server/src/observe.ts`: exports `SUBSTRATE_VERSION`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `createTraceExporter`, `createObservability`, `toolCallsIn`, `toolLabel`, `PRIVATE_LIVE_TARGET_TOOLS`, `auditToolCalls`, `recordToolDispatch`, `measureToolDispatch`, `auditRefusal`, `traceparentOf`, `startRequestSpan`, `buildGraphEvidence`, `chainState`, `MAX_EVIDENCE_RECORDS`, plus `Observability`, `SloHistory`, `CheckpointWrite`, `CheckpointFiles`, `McpToolCall`, `AuditOutcome`, and `ToolDispatchSample` types; re-exports `auditStats` and `renderEvidenceHtml`. `createObservability` returns the `observer` passed to the service and the `snapshot`/`evaluate*`/`budgets`/`history`/`checkpoint`/`flush`/`start`/`stop` surface.
- `packages/mcp-server/src/orchestration.ts`: exports `agentNamespace`, `checkDelegationPermission`, `buildDelegation`, `recordDelegationAudit`, `LeaderFence`, and `DelegationQueue`, with `DelegationInput`, `Delegation`, `DelegationAuditEntry`, `DelegationAuditPort`, `FenceToken`, `FenceResult`, `QueueTask`, `QueueEntry`, and `DeadLetter` types.
- `packages/mcp-server/src/outbox-file.ts`: exports `outboxBackoffMs`, `OutboxFile`, `OutboxFileOptions`, and `OutboxFileRead`; owners call `read`, `append`, and `rewrite` and read `durable`.
- `packages/mcp-server/src/parity-gate.ts` and `packages/mcp-server/src/parity-run.ts`: export `checkRecordMapping`, `flattenedNameMatches`, `manifestRecords`, `citationMatches`, `runSample`, `FROZEN_SAMPLE`, `PARITY_THRESHOLD`, `SAMPLE_TOP_K`, and, for the CLI path, `parsePartArgs`, `reasonCategory`, `runPartA`, `runPartB`, and `runParity`.
- `packages/mcp-server/src/phase-entry.ts`, `packages/mcp-server/src/phase-retrieval.ts`, `packages/mcp-server/src/plan-hint.ts`: export `parsePhaseEntryInput`, `nodeSuffix`, `matchSimilarNode`, `summarizeSimilar`; `parsePhaseFindInput`, `labelsOf`, `snippetOf`, `cardFrom`, `rankAndCap`; and `hintQuery`, `shapeHint`, `planHintFor`, with their limit and deadline constants.
- `packages/mcp-server/src/planning-backlog.ts`, `packages/mcp-server/src/planning-coedit.ts`, `packages/mcp-server/src/planning-hash-store.ts`: export `PlanningBacklog`; `sectionSubject`, `parseSectionRef`, `parseSectionText`, `sectionOfSubject`; and `planningDestinationKey`, `planningPageKey`, `memoryPlanningHashStore`, `bunPlanningHashStore`, with `PLANNING_HASH_MAX_ROWS`.
- `packages/mcp-server/src/preload.ts`, `packages/mcp-server/src/presence.ts`, `packages/mcp-server/src/programme-graph.ts`: export `RepoAccess`, `requireComplete`, `startPreloader`; `presenceFromEnv`, `normalizePresencePath`, `pathsOverlap`, `overlappingFiles`, `PresenceBoard`; and `programmeFromEnv`, `memberKey`, `parseMember`, `foldMembers`, `estateFrontier`.
- `packages/mcp-server/src/r2.ts`: exports `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters`, `lockHolds`, `r2RetentionProbe`, `R2_FREE_CLASS_A`, `R2_FREE_CLASS_B`, and `R2_BUDGET_WARN`.

## Contracts

`auditToolCalls` sorts fail-closed calls first, records `allowed` before dispatch, turns an `AuditUnavailableError` into a per-id denial, appends a fail-open `denied` record plus a per-graph `batch` correction for already-recorded calls, and afterwards records remaining calls as `denied` without appending them. `auditRefusal` maps every request element to a `-32000` error, using the specific denial or the whole-batch message. `toolLabel` and `normalizeRoute` return bounded fallbacks (`unrecognized`, `other`) for unknown names; `KNOWN_TOOLS` is built from `SERVED_TOOL_NAMES`. `recordClaimWithdrawal` appends its own `denied` record, counts the audit outcome, and writes to stderr when unwritten.

`createObservability` restores a checkpoint synchronously, seeds the registry, and warns instead of failing boot on an unreadable or invalid checkpoint. Checkpoint writes serialise, refuse payloads over `MAX_CHECKPOINT_BYTES`, write `<​path>.part` then rename, log each failure reason once, and are single-flight through `checkpointOnce`; `flush` waits for any in-flight write then runs a fresh `checkpointOnce`. `refreshPlaneGauges` is single-flight and clears the reading on failure. `buildGraphEvidence` uses one `verifiedView` pass capped at `maxRecords`, names the graph by the returned selector, and sets `attribution` to `exact` only when selector and requested id match.

`LeaderFence.acquire` denies with `held-not-holder` when `decideClaim` does not grant; `renew` returns `unheld`, `not-holder`, or the heartbeat reason; `assertFresh` returns `unheld`, `not-holder`, or `stale-epoch`; `fencedWrite` does not invoke its callback when not fresh. `DelegationQueue.enqueue` throws on a duplicate pending id; `dequeue` drains all pending entries, moving expired ones to the dead-letter list; `fail` returns `false` for unknown ids. `checkDelegationPermission` returns `empty-allowlist` for an empty allowlist and `not-allowed` unless both sessions hold the repo.

`OutboxFile.read` returns `null` for a missing or unreadable file, skips and counts malformed lines, and keeps the last line per key. After a failed save `durable` is false and later `append` calls rewrite the whole snapshot; `rewrite` writes a pid-suffixed temp file then renames. `checkRecordMapping` fails closed on a truncated listing or zero records. `runSample` requires at least one query and `rate >= threshold`. `PlanningBacklog.select` forgets non-pending keys, skips content-identical refused pages, respects `limit` and `maxGated`, and orders by failure count then urgency. `PresenceBoard` prunes expired entries on reads and writes, keys entries by surface and session, and enforces total and per-surface caps. `RepoAccess` caps repos, fields, and per-repo times and evicts the least recently seen repo. `loadR2Settings` returns `null` without an endpoint and throws `PlaneConfigError` for missing or half-configured key pairs; `countedR2Client` rethrows failures with only a validated error code.

## Connections

`packages/mcp-server/src/observe.ts` depends on `@​substrate/audit`, `@​substrate/observability`, and `@​substrate/evidence`, plus local `config.ts`, `redact.ts`, `service.ts` types, `tool-names.ts`, `insights/route.ts`, `metrics-history.ts`, `audit-alarm.ts`, and dataplane operations modules. `packages/mcp-server/src/orchestration.ts` depends on `handoff.ts`, `lease.ts`, and `repo-allowlist.ts`. `packages/mcp-server/src/parity-gate.ts` depends on `@​substrate/corpus` and `planes/lightrag.ts`; `packages/mcp-server/src/parity-run.ts` adds `config.ts`, `planes/lightrag-bulk.ts`, and `node:fs/promises`. The planning modules depend on `docs-ingest.ts`, `planning-hash-store.ts`, `repo-scope.ts`, and `node:crypto`. `packages/mcp-server/src/r2.ts` depends on `zod`, `blob-store-s3.ts`, `ledger-period-archive.ts`, and `planes/plane-kit.ts`, and constructs `Bun.S3Client`.

## Review notes

Check that any new route or tool is added to the bounded lists in `packages/mcp-server/src/observe.ts` and that metric attributes never take raw caller strings. Check audit ordering and the per-graph correction when batch or fail-closed behaviour changes. Check checkpoint single-flight, size refusal, and restore seeding when persistence changes. Check that `LeaderFence`, `DelegationQueue`, `OutboxFile`, `PresenceBoard`, and `RepoAccess` keep their caps and expiry behaviour, and that parity, phase, and planning parsers keep their fail-closed and content-keyed behaviour.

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
- `packages/mcp-server/src/r2.ts`

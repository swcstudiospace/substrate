<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/52)","sourcesHash":"f4126b55656ee7412cc43583b7617d15610f317b040df62a2a779618e1716f42","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts","packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts","packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts"]} -->
# packages/mcp-server/src (41/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides observability, auditing, coordination, persistence helpers, parity checks, and bounded in-memory features for the MCP server.

## Interface

- `packages/mcp-server/src/observe.ts`: exports `SUBSTRATE_VERSION`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `createTraceExporter`, `createObservability`, `toolCallsIn`, `toolLabel`, `auditToolCalls`, `reportDeniedToolCalls`, `recordToolDispatch`, `measureToolDispatch`, `auditRefusal`, `traceparentOf`, `startRequestSpan`, `buildGraphEvidence`, `chainState`, `MAX_EVIDENCE_RECORDS`, `PRIVATE_LIVE_TARGET_TOOLS`, the `Observability`, `SloHistory`, `CheckpointWrite`, `CheckpointFiles`, `McpToolCall`, `AuditOutcome`, and `ToolDispatchSample` types, and re-exports `auditStats` and `renderEvidenceHtml`.
- `packages/mcp-server/src/orchestration.ts`: exports `agentNamespace`, `checkDelegationPermission`, `buildDelegation`, `recordDelegationAudit`, `LeaderFence`, `DelegationQueue`, and delegation, fence, queue, and dead-letter types.
- `packages/mcp-server/src/outbox-file.ts`: exports `OutboxFile`, `outboxBackoffMs`, `OutboxFileOptions`, and `OutboxFileRead`.
- `packages/mcp-server/src/parity-gate.ts`: exports `checkRecordMapping`, `flattenedNameMatches`, `manifestRecords`, `citationMatches`, `runSample`, `FROZEN_SAMPLE`, `PARITY_THRESHOLD`, `SAMPLE_TOP_K`, and mapping/sample types.
- `packages/mcp-server/src/parity-run.ts`: exports `parsePartArgs`, `reasonCategory`, `runPartA`, `runPartB`, `runParity`, `Part`, `ParityOutcome`, and `ParityDeps`; it calls the comparators in `packages/mcp-server/src/parity-gate.ts`.
- `packages/mcp-server/src/phase-entry.ts`: exports `phaseEntryFromEnv`, `parsePhaseEntryInput`, `nodeSuffix`, `matchSimilarNode`, `summarizeSimilar`, scan/window/limit constants, and phase/cost types.
- `packages/mcp-server/src/phase-retrieval.ts`: exports `parsePhaseFindInput`, `labelsOf`, `snippetOf`, `cardFrom`, `rankAndCap`, limits, and label/card types.
- `packages/mcp-server/src/plan-hint.ts`: exports `hintQuery`, `shapeHint`, `planHintFor`, `PlanHint`, and deadline/count/text constants.
- `packages/mcp-server/src/planning-backlog.ts`: exports `PlanningBacklog`, `PlanningSelectionRules`, and `PlanningSelection`; `packages/mcp-server/src/planning-coedit.ts` exports `sectionSubject`, `parseSectionRef`, `parseSectionText`, `sectionOfSubject`, and section limits; `packages/mcp-server/src/planning-hash-store.ts` exports `planningDestinationKey`, `planningPageKey`, `PlanningHashStore`, `memoryPlanningHashStore`, and `bunPlanningHashStore`.
- `packages/mcp-server/src/preload.ts`: exports `RepoAccess`, `requireComplete`, `startPreloader`, window/cap constants, and preloader types.
- `packages/mcp-server/src/presence.ts`: exports `presenceFromEnv`, `presenceTtlS`, `readWorkItems`, `derivePresenceState`, `normalizePresencePath`, `pathsOverlap`, `overlappingFiles`, `PresenceBoard`, settings/limits, and presence types.
- `packages/mcp-server/src/programme-graph.ts`: exports `programmeFromEnv`, `memberKey`, `parseMember`, `foldMembers`, `estateFrontier`, programme constants, and member/frontier types.

No caller outside these sources is shown for most exports.

## Contracts

`packages/mcp-server/src/observe.ts` records fail-closed tool calls before fail-open calls, refuses a batch whole after an `AuditUnavailableError`, appends per-graph `batch` corrections for already-recorded calls, bounds metric tool labels to `SERVED_TOOL_NAMES` plus `unrecognized`, and bounds routes to `KNOWN_ROUTES` plus a fixed fallback. Checkpoint writes are single-flight, size-checked against `MAX_CHECKPOINT_BYTES`, written to `<​path>.part`, then renamed; `flush` waits for an in-flight write before taking a fresh one. Restoring an unreadable or invalid checkpoint starts fresh with a warning. Evidence selection is capped by `maxRecords`, defaulting to `MAX_EVIDENCE_RECORDS`.

`packages/mcp-server/src/orchestration.ts` denies delegation when the allowlist is empty or either session lacks the repo. `LeaderFence` stores one lease per worktree and rejects writes whose surface, session, epoch, or lease id no longer match. `DelegationQueue.enqueue` throws on a duplicate pending id; `dequeue` moves expired entries to the dead-letter list.

`packages/mcp-server/src/outbox-file.ts` reads JSONL with last-line-per-key winning and malformed lines skipped and counted. `append` rewrites the whole snapshot after a failed save; `durable` is false from a failed save until a save succeeds. Files are created with mode `0600` in a `0700` directory, and rewrites use a PID-named temp file plus rename.

`packages/mcp-server/src/parity-gate.ts` fails record mapping for a truncated listing or zero records, emits typed mismatches for missing, unparseable, dataset, source, version, and unverifiable cases, and passes the sample only when at least one query runs and the top-five hit rate meets `threshold`.

`packages/mcp-server/src/phase-entry.ts`, `packages/mcp-server/src/phase-retrieval.ts`, `packages/mcp-server/src/planning-coedit.ts`, and `packages/mcp-server/src/programme-graph.ts` validate ids, queries, limits, and text by regex or range and return problem results rather than throwing. `packages/mcp-server/src/plan-hint.ts` races recall against a deadline and returns `null` on refusal, error, or timeout. `packages/mcp-server/src/planning-backlog.ts` remembers gate refusals and plane failures by content hash until content changes. `packages/mcp-server/src/preload.ts` caps repos, events per repo, and field lengths, and skips overlapping ticks. `packages/mcp-server/src/presence.ts` prunes expired entries on reads and writes and enforces board, surface, file, intent, and item caps.

## Connections

These files depend on `@​substrate/audit`, `@​substrate/observability`, `@​substrate/evidence`, `@​substrate/corpus`, Node `fs`, `fs/promises`, `http`, `crypto`, and `path`, and internal modules including `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/service.ts`, `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/handoff.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/repo-allowlist.ts`, `packages/mcp-server/src/planes/lightrag.ts`, `packages/mcp-server/src/planes/lightrag-bulk.ts`, `packages/mcp-server/src/tool-names.ts`, `packages/mcp-server/src/tool-telemetry.ts`, `packages/mcp-server/src/metrics-history.ts`, and `packages/mcp-server/src/dataplane/features/observability/cardinality.ts`. Several files read only the portions of larger interfaces they need through `Pick<​...>` parameters.

## Review notes

Check that new routes and tool names update the bounded allowlists in `packages/mcp-server/src/observe.ts`, that audit ordering and batch-correction behaviour stay append-only, and that checkpoint, gauge, and timer paths remain single-flight. Check fence epoch/lease comparisons, queue expiry ordering, outbox recovery after failed saves, parity fail-closed branches, content-hash invalidation in `packages/mcp-server/src/planning-backlog.ts`, snippet redaction before truncation in `packages/mcp-server/src/phase-retrieval.ts`, and every numeric cap or regex change against its exported constant.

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

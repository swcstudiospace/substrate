<!-- openwiki:v1 {"module":"packages/mcp-server/src (40/51)","sourcesHash":"9b9822efb49989a89d46053573bff3960e70ca3350ac779b9df160544491e73d","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts","packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts","packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts"]} -->
# packages/mcp-server/src (40/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` adapts observability and audit infrastructure for the MCP server and provides pure, injectable helpers for delegation, parity checks, planning, presence, and phase-related queries.

## Interface

- `packages/mcp-server/src/observe.ts`: exports `SUBSTRATE_VERSION`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `createTraceExporter`, `createObservability`, `toolCallsIn`, `toolLabel`, `auditToolCalls`, `recordToolDispatch`, `measureToolDispatch`, `auditRefusal`, `traceparentOf`, `startRequestSpan`, `buildGraphEvidence`, `chainState`, `MAX_EVIDENCE_RECORDS`, the `Observability`, `SloHistory`, `CheckpointWrite`, `CheckpointFiles`, `McpToolCall`, `AuditOutcome`, and `ToolDispatchSample` types, and re-exports `auditStats` and `renderEvidenceHtml`. `createObservability` returns an object whose `observer` implements the imported `SubstrateObserver` shape; `auditToolCalls` and `measureToolDispatch` accept caller-supplied calls and a dispatch function.
- `packages/mcp-server/src/orchestration.ts`: exports `agentNamespace`, `checkDelegationPermission`, `buildDelegation`, `recordDelegationAudit`, `LeaderFence`, and `DelegationQueue`, plus delegation, fence, queue, and dead-letter types. `recordDelegationAudit` calls the injected `DelegationAuditPort.appendAudit`.
- `packages/mcp-server/src/outbox-file.ts`: exports `outboxBackoffMs`, `OutboxFile`, `OutboxFileOptions`, and `OutboxFileRead`. Owners supply entry validation, key extraction, and snapshot callbacks.
- `packages/mcp-server/src/parity-gate.ts` and `packages/mcp-server/src/parity-run.ts`: the former exports `checkRecordMapping`, `flattenedNameMatches`, `manifestRecords`, `FROZEN_SAMPLE`, `PARITY_THRESHOLD`, `SAMPLE_TOP_K`, `citationMatches`, and `runSample`; the latter exports `parsePartArgs`, `runPartA`, `runPartB`, `runParity`, `reasonCategory`, `ParityOutcome`, `ParityDeps`, and `Part`. `runParity` dispatches to `runPartA` or `runPartB`; the parts call the injected fetch or plane-reading functions.
- `packages/mcp-server/src/phase-entry.ts`, `packages/mcp-server/src/phase-retrieval.ts`, and `packages/mcp-server/src/plan-hint.ts`: export input parsers and aggregators including `parsePhaseEntryInput`, `matchSimilarNode`, `summarizeSimilar`, `parsePhaseFindInput`, `labelsOf`, `cardFrom`, `rankAndCap`, `hintQuery`, `shapeHint`, and `planHintFor`. `planHintFor` calls the injected `NexusPort.recall`.
- `packages/mcp-server/src/planning-backlog.ts`, `packages/mcp-server/src/planning-coedit.ts`, and `packages/mcp-server/src/planning-hash-store.ts`: export `PlanningBacklog`, section-reference and text parsers, `sectionSubject`, `sectionOfSubject`, `planningDestinationKey`, `planningPageKey`, `memoryPlanningHashStore`, and `bunPlanningHashStore`.
- `packages/mcp-server/src/preload.ts`, `packages/mcp-server/src/presence.ts`, and `packages/mcp-server/src/programme-graph.ts`: export `RepoAccess`, `requireComplete`, `startPreloader`, `presenceFromEnv`, `PresenceBoard`, path-overlap helpers, `programmeFromEnv`, `parseMember`, `foldMembers`, and `estateFrontier`.

External callers outside these files are not shown in the provided sources.

## Contracts

- In `packages/mcp-server/src/observe.ts`, `normalizeRoute` returns the pathname only when it is in `KNOWN_ROUTES`; `toolLabel` returns the name only when it is in `KNOWN_TOOLS`, otherwise `unrecognized`. `auditToolCalls` sorts fail-closed calls before fail-open calls, converts `AuditUnavailableError` into entries in `denials`, rethrows other errors, and after a denial records remaining calls as denied without dispatching them through that function. `batchNotDispatched` appends one correction record per graph, including a null-graph group. `recordClaimWithdrawal` catches audit-append failures, records `written: false`, and writes to stderr. Checkpoint writes serialize to `<​path>.part`, rename over the target, reject payloads over `MAX_CHECKPOINT_BYTES` before writing, and are single-flight through `checkpointInFlight`; `flush` waits for an in-flight write before starting a fresh one. `readCheckpointFile` returns a null checkpoint with a warning for unreadable or invalid files, but no warning for `ENOENT`.
- `packages/mcp-server/src/orchestration.ts`: `checkDelegationPermission` returns failure for an empty allowlist or when either session lacks the repo. `LeaderFence.acquire` and `renew` return denial objects for held, missing, non-holder, or stale state; `fencedWrite` does not invoke its callback when `assertFresh` fails. `DelegationQueue.enqueue` throws on a duplicate pending id; `dequeue` moves expired entries to the dead-letter list and returns only non-expired entries; `fail` returns `false` for an unknown id.
- `packages/mcp-server/src/outbox-file.ts`: `read` returns `null` for a missing or unreadable file, skips malformed lines, keeps the last entry per key, and counts malformed lines. `append` rewrites the whole snapshot when a previous save failed. Failed saves set the internal unsaved flag, which makes `durable` false until a later save succeeds.
- `packages/mcp-server/src/parity-gate.ts`: `checkRecordMapping` returns failure for a truncated listing or an empty record set before comparing fields. `runSample` counts non-answering queries as misses and requires at least one query plus `rate >= threshold`. `packages/mcp-server/src/parity-run.ts` returns exit code `2` for bad arguments or missing configuration, `1` for a failed part, and `0` only when the selected part succeeds.
- Input parsers in `packages/mcp-server/src/phase-entry.ts`, `packages/mcp-server/src/phase-retrieval.ts`, `packages/mcp-server/src/planning-coedit.ts`, and `packages/mcp-server/src/programme-graph.ts` reject non-string, malformed, empty, or over-limit values with `{ ok: false, problem }` results rather than throwing. `packages/mcp-server/src/presence.ts` prunes expired entries on reads and writes, keys entries by surface plus session, and enforces total and per-surface caps in `publish`. `packages/mcp-server/src/preload.ts` drops remembered requests whose repo, branch, or graph id exceeds `PRELOAD_FIELD_CAP`, caps per-repo timestamps, and returns an inert preloader when disabled.

## Connections

- `packages/mcp-server/src/observe.ts` depends on `@​substrate/audit`, `@​substrate/observability`, `@​substrate/evidence`, Node filesystem and HTTP types, and local modules including `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/service.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/metrics-history.ts`, and observability cardinality and SLO helpers.
- `packages/mcp-server/src/orchestration.ts` depends on `packages/mcp-server/src/handoff.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/repo-allowlist.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/parity-run.ts` depends on `packages/mcp-server/src/parity-gate.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/planes/lightrag-bulk.ts`, and `packages/mcp-server/src/planes/lightrag.ts`; `packages/mcp-server/src/parity-gate.ts` also uses `@​substrate/corpus`.
- The remaining modules use Node `fs`, `path`, and `crypto`, local redaction, environment-flag, repo-scope, planning, and service-adjacent types, and injected ports, clocks, timers, fetch functions, and SQL query functions rather than constructing all dependencies internally.

## Review notes

- When changing `packages/mcp-server/src/observe.ts`, check that new routes and tools are added to `KNOWN_ROUTES` or `KNOWN_TOOLS` only when a new metric series is intended, that fail-closed audit ordering is preserved, and that denied-batch corrections remain grouped by graph.
- When changing checkpoint or outbox code, check the single-flight, temp-file-plus-rename, size-limit, and unsaved-state transitions, including the case where a snapshot callback is empty.
- When changing `packages/mcp-server/src/orchestration.ts`, check epoch and lease-id comparisons in `LeaderFence`, duplicate-id handling in `DelegationQueue`, and that expired or failed tasks are moved to the dead-letter list rather than removed silently.
- When changing parity, phase, planning, presence, or preload code, check boundary values for limits, TTLs, timestamps, and truncated or empty inputs, and verify that parser failures surface as mismatches, misses, or explicit problem results where the current code does so.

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

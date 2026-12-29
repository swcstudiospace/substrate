<!-- openwiki:v1 {"module":"packages/mcp-server/src (39/50)","sourcesHash":"c7b098781ee0a5236a7c684df3cab758abd31057b403a20c9d69bcabd9298849","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts","packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts","packages/mcp-server/src/parity-run.ts","packages/mcp-server/src/phase-entry.ts","packages/mcp-server/src/phase-retrieval.ts","packages/mcp-server/src/plan-hint.ts","packages/mcp-server/src/planning-backlog.ts","packages/mcp-server/src/planning-coedit.ts","packages/mcp-server/src/planning-hash-store.ts","packages/mcp-server/src/preload.ts","packages/mcp-server/src/presence.ts","packages/mcp-server/src/programme-graph.ts"]} -->
# packages/mcp-server/src (39/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides the observability and audit adapter for the MCP server plus pure, testable helpers for delegation, parity checks, phase and planning retrieval, caching, presence, and programme membership.

## Interface

`packages/mcp-server/src/observe.ts` exports `SUBSTRATE_VERSION`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `createTraceExporter`, `createObservability`, `toolCallsIn`, `toolLabel`, `auditToolCalls`, `recordToolDispatch`, `measureToolDispatch`, `auditRefusal`, `traceparentOf`, `startRequestSpan`, `MAX_EVIDENCE_RECORDS`, `buildGraphEvidence`, and `chainState`; `createObservability` returns an `Observability` object with instruments, tracer, audit, SLO evaluators, `checkpoint`, `flush`, `start`, and `stop`. `packages/mcp-server/src/orchestration.ts` exports `agentNamespace`, `checkDelegationPermission`, `buildDelegation`, `recordDelegationAudit`, `LeaderFence`, and `DelegationQueue`. `packages/mcp-server/src/outbox-file.ts` exports `outboxBackoffMs` and `OutboxFile`. `packages/mcp-server/src/parity-gate.ts` exports `checkRecordMapping`, `manifestRecords`, `flattenedNameMatches`, `FROZEN_SAMPLE`, `PARITY_THRESHOLD`, `SAMPLE_TOP_K`, `citationMatches`, and `runSample`; `packages/mcp-server/src/parity-run.ts` exports `parsePartArgs`, `reasonCategory`, `runPartA`, `runPartB`, and `runParity`. Other pure helpers include `parsePhaseEntryInput`, `matchSimilarNode`, and `summarizeSimilar` in `packages/mcp-server/src/phase-entry.ts`; `parsePhaseFindInput`, `labelsOf`, `snippetOf`, `cardFrom`, and `rankAndCap` in `packages/mcp-server/src/phase-retrieval.ts`; `hintQuery`, `shapeHint`, and `planHintFor` in `packages/mcp-server/src/plan-hint.ts`; `PlanningBacklog` in `packages/mcp-server/src/planning-backlog.ts`; section parsing in `packages/mcp-server/src/planning-coedit.ts`; hash-store adapters in `packages/mcp-server/src/planning-hash-store.ts`; `RepoAccess`, `requireComplete`, and `startPreloader` in `packages/mcp-server/src/preload.ts`; `PresenceBoard` in `packages/mcp-server/src/presence.ts`; and `parseMember`, `foldMembers`, and `estateFrontier` in `packages/mcp-server/src/programme-graph.ts`.

## Contracts

`auditToolCalls` in `packages/mcp-server/src/observe.ts` sorts fail-closed calls before fail-open calls, returns denials by call id, and stops recording later calls as allowed once a denial exists; `auditRefusal` returns one JSON-RPC `-32000` error per request element. `toolLabel` maps unknown tools to `unrecognized`, and `normalizeRoute` maps unknown pathnames to `other` after applying the shown redaction-related transformation placeholder. `createObservability` restores a checkpoint synchronously, warns and starts fresh on unreadable or invalid checkpoint data, serializes checkpoints through `<​path>.part` plus rename, rejects serialized checkpoints over `MAX_CHECKPOINT_BYTES`, and single-flights checkpoint writes through `checkpointOnce` and `flushCheckpoint`. `recordClaimWithdrawal` appends a separate `denied` record and records `written: false` when the append fails. `LeaderFence.acquire`, `renew`, `assertFresh`, and `fencedWrite` in `packages/mcp-server/src/orchestration.ts` reject mismatched surface, session, lease id, or epoch; `DelegationQueue.dequeue` moves expired entries to the dead-letter list, and `enqueue` throws on duplicate ids. `OutboxFile.read` in `packages/mcp-server/src/outbox-file.ts` returns `null` for missing or unreadable files, skips malformed lines, keeps the last line per key, and sets `durable` false after a failed append or rewrite until a later write succeeds. `checkRecordMapping` in `packages/mcp-server/src/parity-gate.ts` returns failure for a truncated listing or empty record set. Input parsers enforce explicit bounds, including graph/node regexes and limits in `packages/mcp-server/src/phase-entry.ts`, query and limit bounds in `packages/mcp-server/src/phase-retrieval.ts`, and the 4000-character section cap in `packages/mcp-server/src/planning-coedit.ts`.

## Connections

`packages/mcp-server/src/observe.ts` imports from `@​substrate/audit`, `@​substrate/observability`, and `@​substrate/evidence`, plus Node `fs`, `fs/promises`, and `http`, and local modules including `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/service.ts`, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/orchestration.ts` depends on `packages/mcp-server/src/handoff.ts`, `packages/mcp-server/src/lease.ts`, and `packages/mcp-server/src/repo-allowlist.ts`. `packages/mcp-server/src/parity-gate.ts` depends on `@​substrate/corpus` and `packages/mcp-server/src/planes/lightrag.ts`; `packages/mcp-server/src/parity-run.ts` adds `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/planes/lightrag-bulk.ts`, and Node file reading. `packages/mcp-server/src/plan-hint.ts` depends only on the `NexusPort` type from `packages/mcp-server/src/anda/port.ts`, while `packages/mcp-server/src/planning-hash-store.ts` uses Node `crypto` and an injected SQL-like query function.

## Review notes

Check that `KNOWN_ROUTES` and `KNOWN_TOOLS` in `packages/mcp-server/src/observe.ts` stay aligned with routes and tools registered elsewhere, because both bound metric cardinality. Preserve the fail-closed-first ordering and per-graph correction records in `auditToolCalls` and `batchNotDispatched`. Verify checkpoint changes still single-flight writes, keep `.part` plus rename ordering, and update `checkpointAt` only after a successful rename. In `packages/mcp-server/src/phase-retrieval.ts`, check that `snippetOf` redacts before truncation and that `labelsOf` results are not treated as authorization. In `packages/mcp-server/src/planning-backlog.ts`, verify refusal and failure memories are keyed by content hash so edited pages are re-evaluated.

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

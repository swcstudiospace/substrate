<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/49)","sourcesHash":"0361c272277c8de97d8ea34ca7573fd3d44f401810ba7d60b7ebdbe0415a58f9","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides operator-run anchor and queue-watcher entry points, plus admission control, Agent Card, aggregate-lease, analytics, and anchor-verification helpers.

## Interface

`packages/mcp-server/src/actions-queue-watch-run.ts` is an executable that parses `--signal`, resolves the wake-file path from the argument, `ACTIONS_QUEUE_WAKE_FILE`, or `actions-queue.wake.json`, and starts `watchActionsQueue`. `packages/mcp-server/src/anchor-run.ts` is an executable that parses anchor CLI flags, builds Greptime, Solana RPC, optional NATS and EVM ports, and runs `runAnchorJob` followed by `runEvmAnchorJob` when configured. `packages/mcp-server/src/anchor-gap-plan-run.ts` exports `runAnchorGapPlan` and `formatAnchorGapPlan` and, when run as main, prints text or `--json` output.

`packages/mcp-server/src/admission.ts` exports `Admission.admit`, `admitBatch`, `routeClass`, `toolClass`, `limitFor`, `budgetKey`, `bucketStep`, `bucketTtlMs`, `retryAfterSeconds`, `isRefusal`, `budgetBody`, `budgetRefusal`, `longPollBody`, `LongPollSlots`, and the `ROUTE_CLASSES`, `TOOL_CLASSES`, `MONITOR_ROUTES`, `BUDGET_SCRIPT` tables. `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, and `isKnownCardSurface`; `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, and `AGENT_CARD_FIXTURES`. `packages/mcp-server/src/aggregate-lease.ts` exports `parseLeaseMode`, `clampTtl`, `isLive`, `foldLease`, `writerVerdict`, `leaseRefusalText`, and `violationPayload`.

`packages/mcp-server/src/analytics-settings.ts` exports `loadAnalyticsSettings` and `ANALYTICS_OFF`. `packages/mcp-server/src/anchor-divergence.ts` exports `createLedgerDivergence`, `DivergenceSweep`, `headReadsFor`, `rootOfLeaves`, and `rootOfMemo`. `packages/mcp-server/src/anchor-provenance.ts` exports `attachAnchorProvenance` and `anchorPortsOver`. `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts`. `packages/mcp-server/src/anchor-verify-deps.ts` exports `anchorVerifyBlocker`, `divergenceSources`, `resolveSignerSet`, `readReanchorNotes`, `followReanchor`, `newestBoundNote`, `isBoundNote`, `reanchorSessionId`, `verifyCheckpointRef`, `verifyEventRef`, and `anchorEvidenceFor`.

## Contracts

`Admission.admit` in `packages/mcp-server/src/admission.ts` returns a bypass verdict without calling the script in `off` mode, maps script refusal to `limited` in `enforce` mode and `shadow_limited` otherwise, and converts script errors or unparseable replies to `bypass` except for a breaker refusal on a `fail-closed` class in `enforce` mode. `bucketStep` starts a missing bucket full, caps refill at `burst`, clamps negative elapsed time to zero, and computes `ttlMs` as at least 1000 ms. `LongPollSlots.acquire` returns null at its maximum and its release function decrements at most once. `routeClass` returns null for monitor GETs, `GET /steering/wait`, and `/mcp`, returns `write` for `POST /steering/sessions`, and defaults unknown paths and tools to `read`.

`validateAgentCard` in `packages/mcp-server/src/agent-card.ts` requires non-empty string `id`, `name`, `description`, `url`, and `version`, an object `capabilities`, non-empty string arrays for the mode and interface fields, and a `skills` array whose entries have a non-empty `id`, a `SKILL_NAME_RE`-matching unique `name`, a non-empty `description`, and a tag list containing `teachable-moment`. `buildAgentCard` deduplicates folded skill names with numeric suffixes, caps descriptions at 1200 characters after `redact`, and emits an empty `skills` list when given no teachables.

`foldLease` in `packages/mcp-server/src/aggregate-lease.ts` ignores rows with unparseable timestamps, ignores a foreign acquire or renew against a live lease, lets a holder acquire renew its expiry without incrementing `epoch`, and clears the holder only on a holder release. `clampTtl` defaults to 300 and rejects non-integer or out-of-range values.

In `packages/mcp-server/src/anchor-divergence.ts`, `readWithin` resolves a head read to null on rejection or after `deadlineMs`; `statusOf` returns `agree` only when the wired heads are known and equal, and `createLedgerDivergence.check` returns `{ state: "off" }` before any read when disabled. In `packages/mcp-server/src/anchor-provenance.ts`, `attachAnchorProvenance` returns the input array unchanged when empty, leaves items without a 64-hex `eventHash` and safe non-negative `sequence` unchanged, caches one load per hour, and bounds each hour load by `deadlineMs`. `combineAnchorVerdicts` in `packages/mcp-server/src/anchor-quorum.ts` returns `mismatch` if either input is `mismatch`, else derives `anchored`, `pending`, `unverified`, or `unanchored` from the counts against `quorum`.

## Connections

These files import from `./config.ts`, `./index-store.ts`, `./loop-actions-queue-watch.ts`, `./cache.ts`, `./insights/route.ts`, `./types.ts`, `./redact.ts`, `./skills/propose.ts`, `./greptime.ts`, `./checkpoint-verify.ts`, `./evm-anchor.ts`, `./reanchor-plan.ts`, `./planes/plane-kit.ts`, `./fabric-outbox.ts`, `./env-flag.ts`, and `./metrics-history.ts`, and from the external packages `@​substrate/observability` and `@​substrate/ledger`. `packages/mcp-server/src/anchor-verify-deps.ts` also imports `./timescale-ledger.ts` only as a type.

## Review notes

Check that any route or tool addition is reflected in `ROUTE_CLASSES` or `TOOL_CLASSES` in `packages/mcp-server/src/admission.ts`, and that `BUDGET_SCRIPT` and `bucketStep` in the same file still compute the same refill, debit, retry, and TTL values. Check that changes to `validateAgentCard` stay consistent with the cases in `packages/mcp-server/src/agent-card.fixtures.ts`. Check that exit-code paths in the executable files still map usage and missing-config failures to exit 2 and job failures to exit 1 where the code does so.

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

- `packages/mcp-server/src/actions-queue-watch-run.ts`
- `packages/mcp-server/src/admission.ts`
- `packages/mcp-server/src/agent-card.fixtures.ts`
- `packages/mcp-server/src/agent-card.ts`
- `packages/mcp-server/src/aggregate-lease.ts`
- `packages/mcp-server/src/analytics-settings.ts`
- `packages/mcp-server/src/anchor-divergence.ts`
- `packages/mcp-server/src/anchor-gap-plan-run.ts`
- `packages/mcp-server/src/anchor-provenance.ts`
- `packages/mcp-server/src/anchor-quorum.ts`
- `packages/mcp-server/src/anchor-run.ts`
- `packages/mcp-server/src/anchor-verify-deps.ts`

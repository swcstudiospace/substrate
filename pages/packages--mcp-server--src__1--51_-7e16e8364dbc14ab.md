<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/51)","sourcesHash":"255c71428a759e83ede690b9234da6a35372d2505d303317e93cb543b81a2fab","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides operator-run anchor and queue-watcher entry points plus pure helpers for admission control, Agent Cards, aggregate leases, analytics switches, and ledger-anchor verification.

## Interface

- `packages/mcp-server/src/actions-queue-watch-run.ts` is an executable that parses `--signal`, resolves the wake file from that flag, `ACTIONS_QUEUE_WAKE_FILE`, or `actions-queue.wake.json`, then calls `loadConfig()`, `IndexStore.migrate()`, `store.actionsQueue()`, and `watchActionsQueue({queue, listenSql, signalPath})`; `SIGINT`/`SIGTERM` invoke `watch.close()` then `store.close()`.
- `packages/mcp-server/src/admission.ts` exports `Admission.admit`, `admitBatch`, `routeClass`, `toolClass`, `limitFor`, `bucketStep`, `bucketTtlMs`, `retryAfterSeconds`, `budgetKey`, `BUDGET_SCRIPT`, `LongPollSlots`, `longPollBody`, `budgetBody`, `budgetRefusal`, `isRefusal`, and tables `ROUTE_CLASSES`, `TOOL_CLASSES`, `MONITOR_ROUTES` plus constants `MCP_ROUTE`, `LONG_POLL_ROUTE`, `LONG_POLL_SLOTS_MAX`.
- `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, `isKnownCardSurface`, `AGENT_CARD_VERSION`, `CARD_SKILL_DESCRIPTION_MAX`, `TEACHABLE_SKILL_TAG`; `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, `AGENT_CARD_FIXTURES`.
- `packages/mcp-server/src/aggregate-lease.ts` exports `parseLeaseMode`, `clampTtl`, `isLive`, `foldLease`, `writerVerdict`, `leaseRefusalText`, `violationPayload`, `leaseSessionOf`, `NO_LEASE`, and TTL/action constants.
- `packages/mcp-server/src/analytics-settings.ts` exports `loadAnalyticsSettings` and `ANALYTICS_OFF`.
- `packages/mcp-server/src/anchor-divergence.ts` exports `createLedgerDivergence`, `DivergenceSweep`, `headReadsFor`, `rootOfLeaves`, `rootOfMemo`; `packages/mcp-server/src/anchor-provenance.ts` exports `attachAnchorProvenance`, `anchorPortsOver`; `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts`.
- `packages/mcp-server/src/anchor-gap-plan-run.ts` exports `runAnchorGapPlan`, `formatAnchorGapPlan`, `ANCHOR_GAP_USAGE`; `packages/mcp-server/src/anchor-run.ts` is an executable wiring `runAnchorJob`, optional `runEvmAnchorJob`, and optional `runSoonAnchorJob`.
- `packages/mcp-server/src/anchor-verify-deps.ts` exports `verifyCheckpointRef`, `verifyEventRef`, `anchorEvidenceFor`, `anchorVerifyBlocker`, `divergenceSources`, `resolveSignerSet`, `readReanchorNotes`, `followReanchor`, `newestBoundNote`, `isBoundNote`, `ReanchorReadIncomplete`.

## Contracts

- `Admission.admit` in `packages/mcp-server/src/admission.ts` catches script errors and malformed replies as `bypass`; `off` performs no script call, `shadow` maps a spent bucket to `shadow_limited`, `enforce` maps it to `limited`, and a breaker refusal becomes `refused` only for `fail-closed` classes in `enforce` mode. `LongPollSlots.acquire` returns `null` at capacity and its release decrements at most once. `bucketStep` treats null state as a full bucket, clamps refill to `burst`, clamps backwards elapsed time to zero, and computes TTL as at least 1000 ms.
- `validateAgentCard` in `packages/mcp-server/src/agent-card.ts` returns violation strings for non-object cards, empty required strings, non-object `capabilities`, empty mode/interface arrays, non-array `skills`, duplicate or non-matching skill names, empty descriptions, and missing `teachable-moment` tags; `buildAgentCard` deduplicates folded skill names with numeric suffixes and caps descriptions at `CARD_SKILL_DESCRIPTION_MAX`.
- `foldLease` in `packages/mcp-server/src/aggregate-lease.ts` ignores rows with unparsable timestamps, ignores foreign acquires against a live lease, applies renew only from the live holder, and applies release only from the holder; `clampTtl` accepts only integers from 10 to 3600, defaulting undefined to 300.
- In `packages/mcp-server/src/anchor-divergence.ts`, null heads are excluded from `divergenceKinds` and prevent `agree`; `readWithin` resolves timeout or thrown reads to `null`; `DivergenceSweep.tick` is single-flight and catches pass failures.
- In `packages/mcp-server/src/anchor-provenance.ts`, `attachAnchorProvenance` returns the input array unchanged when empty, copies only items with a 64-hex `eventHash` and non-negative safe-integer `sequence`, caches one hour read per hour, and maps unknown hours or devnet to `pending` and non-reproducing leaves or failed proof verification to `failed`.
- `runAnchorGapPlan` in `packages/mcp-server/src/anchor-gap-plan-run.ts` returns code 2 for bad arguments or null ledger, 3 for unreadable or incomplete coverage, 1 when hours remain, and 0 otherwise.

## Connections

- `packages/mcp-server/src/admission.ts` depends on `@​substrate/observability`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/insights/route.ts`, and `packages/mcp-server/src/types.ts`.
- Anchor modules depend on `@​substrate/ledger` for `merkleRootHex`, `merkleProofHex`, `parseMemo`, RPC types, and chain guards, and on `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/timescale-ledger.ts`, `packages/mcp-server/src/evm-anchor.ts`, `packages/mcp-server/src/checkpoint-verify.ts`, and `packages/mcp-server/src/planes/plane-kit.ts`.
- `packages/mcp-server/src/anchor-verify-deps.ts` builds `CheckpointVerifyDeps` consumed by `verifyCheckpoint` and `verifyEventAnchor` from `packages/mcp-server/src/checkpoint-verify.ts`.

## Review notes

- Check that `BUDGET_SCRIPT` and `bucketStep` in `packages/mcp-server/src/admission.ts` change together, and that new routes or tools are added to `ROUTE_CLASSES` or `TOOL_CLASSES`.
- Check that signer trust in `packages/mcp-server/src/anchor-divergence.ts` and `packages/mcp-server/src/anchor-verify-deps.ts` comes from configured or operator-surface sources, not from stored row fields.
- Check exit codes and argument parsing in `packages/mcp-server/src/actions-queue-watch-run.ts`, `packages/mcp-server/src/anchor-run.ts`, and `packages/mcp-server/src/anchor-gap-plan-run.ts` remain distinct for usage, missing config, unreadable ledger, and completed work.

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

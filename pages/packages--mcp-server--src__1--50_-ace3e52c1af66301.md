<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/50)","sourcesHash":"0361c272277c8de97d8ea34ca7573fd3d44f401810ba7d60b7ebdbe0415a58f9","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides admission throttling, Agent Card publication, aggregate writer leases, analytics switches, and ledger anchoring, verification, divergence detection, and provenance for the MCP server.

## Interface

- `packages/mcp-server/src/actions-queue-watch-run.ts` is an executable entry point accepting `--signal <​path>`, resolving the wake file from that flag, `ACTIONS_QUEUE_WAKE_FILE`, or `actions-queue.wake.json`, and handling SIGINT/SIGTERM.
- `packages/mcp-server/src/admission.ts` exports `Admission`, `admitBatch`, `bucketStep`, `bucketTtlMs`, `budgetKey`, `BUDGET_SCRIPT`, `routeClass`, `toolClass`, `limitFor`, `isRefusal`, `budgetBody`, `budgetRefusal`, `longPollBody`, `LongPollSlots`, and class/mode/policy tables.
- `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, and `isKnownCardSurface`; `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, and `AGENT_CARD_FIXTURES`.
- `packages/mcp-server/src/aggregate-lease.ts` exports `parseLeaseMode`, `clampTtl`, `foldLease`, `isLive`, `writerVerdict`, `leaseRefusalText`, `violationPayload`, `leaseSessionOf`, and lease action/TTL constants.
- `packages/mcp-server/src/analytics-settings.ts` exports `loadAnalyticsSettings`, `ANALYTICS_OFF`, and `AnalyticsSettings`.
- `packages/mcp-server/src/anchor-divergence.ts` exports `createLedgerDivergence`, `DivergenceSweep`, `headReadsFor`, `rootOfLeaves`, and `rootOfMemo`.
- `packages/mcp-server/src/anchor-gap-plan-run.ts` exports `runAnchorGapPlan` and `formatAnchorGapPlan`; `packages/mcp-server/src/anchor-run.ts` is an executable anchor-job entry point.
- `packages/mcp-server/src/anchor-provenance.ts` exports `attachAnchorProvenance` and `anchorPortsOver`; `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts`.
- `packages/mcp-server/src/anchor-verify-deps.ts` exports `verifyCheckpointRef`, `verifyEventRef`, `anchorEvidenceFor`, `anchorVerifyBlocker`, `divergenceSources`, `resolveSignerSet`, `readReanchorNotes`, `followReanchor`, `newestBoundNote`, `isBoundNote`, and `reanchorSessionId`.

## Contracts

- `Admission.admit` returns `bypass` in `off` mode without calling the script. Script exceptions and malformed replies also become `bypass`, except a breaker refusal with `breakerRetryAfterMs` becomes `refused` only for a `fail-closed` class in `enforce` mode. `shadow` reports `shadow_limited`; `enforce` reports `limited`. Recording-callback exceptions are swallowed.
- `admitBatch` aggregates cost by class, steps classes in `ADMISSION_CLASSES` order, returns the first refusal, and returns `null` when no member refuses or no tool calls exist.
- `LongPollSlots.acquire` returns `null` at capacity; each returned release decrements `held` at most once.
- `validateAgentCard` returns violation strings; non-object cards, missing/non-string scalar fields, invalid mode/interface arrays, non-array skills, duplicate skill names, invalid skill names, empty descriptions, or missing teachable tags produce violations.
- `foldLease` skips rows with unparseable timestamps; foreign acquires do not replace a live holder, renewals apply only to the live holder, and releases apply only to the holder. `writerVerdict` refuses only a different surface writing while a lease is live.
- Anchor divergence treats unreadable or timed-out heads as `null`; status is `diverged` when divergences exist, `agree` only under the coded equality conditions, otherwise `unknown`. Duplicate in-process emissions return `already-enqueued`; enqueue failure is not recorded as emitted.
- `attachAnchorProvenance` returns the original array for empty input, returns unknown-hash/sequence items unchanged, reads each hour once per call, and maps lookup failure or deadline expiry to `pending`.
- `runAnchorGapPlan` returns exit codes 0, 1, 2, or 3 in its result object for no plan, plan present, usage/configuration, and unreadable/incomplete coverage cases.

## Connections

- The executable runners depend on `config.ts`; `actions-queue-watch-run.ts` also uses `index-store.ts`, `loop-actions-queue-watch.ts`, and Bun `SQL`.
- `admission.ts` depends on `@​substrate/observability`, `cache.ts`, `insights/route.ts`, and `types.ts`.
- Anchor modules depend on `@​substrate/ledger`, `greptime.ts`, `evm-anchor.ts`, `checkpoint-verify.ts`, `reanchor-plan.ts`, `redact.ts`, and plane/breaker helpers shown in the imports.
- `anchor-verify-deps.ts` connects ledger reads, RPC transaction reads, signer rotation events, reanchor notes, and optional EVM verification into `checkpoint-verify.ts` dependencies.

## Review notes

- Check new routes/tools against `ROUTE_CLASSES` and `TOOL_CLASSES`, including monitor, `/mcp`, insight, and long-poll exclusions in `routeClass`.
- Check `BUDGET_SCRIPT` and `bucketStep` remain behaviourally aligned, and that breaker, shadow, enforce, and batch-ordering branches preserve their distinct verdicts.
- Check Agent Card changes against all fixture validity expectations, name normalisation collisions, redaction, and description truncation.
- Check signer trust, operator-surface filtering, pagination caps, reanchor binding, genesis/chain guards, quorum combination, and deadline handling in anchor verification paths.
- Check executable argument parsing, missing-configuration exits, signal shutdown, and dry-run branches do not introduce ledger or chain writes where the shown code paths do not perform them.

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

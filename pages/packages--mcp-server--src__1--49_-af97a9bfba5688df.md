<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/49)","sourcesHash":"5983ffb0648fbef83f85030bf05a578fa79a5e1a3b5c8b65ed31a69c6534dee4","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements admission budgeting, agent-card rendering, aggregate writer leases, analytics switches, and ledger-anchor jobs, divergence detection, and verification.

## Interface

- `packages/mcp-server/src/actions-queue-watch-run.ts` and `packages/mcp-server/src/anchor-run.ts` are executable entry points with no exports shown; `packages/mcp-server/src/anchor-gap-plan-run.ts` also exports `runAnchorGapPlan`, `formatAnchorGapPlan`, `AnchorGapRunResult`, and `ANCHOR_GAP_USAGE` for its CLI path.
- `packages/mcp-server/src/admission.ts` exports `Admission.admit`, `admitBatch`, `routeClass`, `toolClass`, `limitFor`, `bucketStep`, `bucketTtlMs`, `retryAfterSeconds`, `budgetKey`, `BUDGET_SCRIPT`, `LongPollSlots`, `longPollBody`, `budgetBody`, `budgetRefusal`, `isRefusal`, and the `ROUTE_CLASSES`, `TOOL_CLASSES`, `MONITOR_ROUTES` tables.
- `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, `isKnownCardSurface`, and card constants; `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, and `AGENT_CARD_FIXTURES`.
- `packages/mcp-server/src/aggregate-lease.ts` exports `parseLeaseMode`, `clampTtl`, `isLive`, `foldLease`, `writerVerdict`, `leaseRefusalText`, `violationPayload`, and `leaseSessionOf`.
- `packages/mcp-server/src/analytics-settings.ts` exports `loadAnalyticsSettings` and `ANALYTICS_OFF`.
- `packages/mcp-server/src/anchor-divergence.ts` exports `createLedgerDivergence`, `DivergenceSweep`, `headReadsFor`, `rootOfLeaves`, and `rootOfMemo`; `packages/mcp-server/src/anchor-provenance.ts` exports `attachAnchorProvenance` and `anchorPortsOver`; `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts`.
- `packages/mcp-server/src/anchor-verify-deps.ts` exports `verifyCheckpointRef`, `verifyEventRef`, `anchorEvidenceFor`, `anchorVerifyBlocker`, `divergenceSources`, `resolveSignerSet`, `readReanchorNotes`, `followReanchor`, `newestBoundNote`, `isBoundNote`, `reanchorSessionId`, and `ReanchorReadIncomplete`.

## Contracts

- `Admission.admit` uses `surface ?? ANONYMOUS_IDENTITY`; `off` returns `bypass` without calling the script, malformed or failed script outcomes return `bypass`, allowed/refused outcomes are derived from the parsed reply, and a throwing `record` callback is caught and ignored. In `enforce`, a spent bucket is `limited`; a breaker outcome is `refused` only when the class policy is `fail-closed`. `admitBatch` aggregates cost per class and returns the first refusal in `ADMISSION_CLASSES` order.
- `bucketStep` treats null state as a full bucket, caps refill at `burst`, clamps negative elapsed time to zero, and computes `retryAfterMs` with `Math.ceil`; `bucketTtlMs` is at least 1000 ms. `LongPollSlots.acquire` returns null at capacity and its release function decrements at most once.
- `validateAgentCard` returns violation strings and returns early after a non-array `skills`; `buildAgentCard` deduplicates skill names with numeric suffixes, redacts and truncates descriptions to `CARD_SKILL_DESCRIPTION_MAX`, and prefixes stale or expired entries.
- `foldLease` ignores rows with unparseable timestamps, lets acquire change state only when no other live holder exists, lets renew extend only the live holder, and lets release clear only the holder; `writerVerdict` refuses only a different surface from a live holder.
- `loadAnalyticsSettings` sets each flag only when the trimmed, lowercased env value equals `"on"`.
- In `packages/mcp-server/src/anchor-divergence.ts`, unreadable or timed-out heads become `null`; `divergenceKinds` compares only non-null heads, `statusOf` returns `agree` only when wired heads are known and equal, and `createLedgerDivergence.check` returns `{state: "off"}` before reads when disabled. Successful enqueues are remembered in a per-detector set; enqueue exceptions return `enqueue-failed` without adding the key.
- `attachAnchorProvenance` returns the input array unchanged when empty, leaves items without a 64-hex `eventHash` and safe non-negative `sequence` unchanged, caches one hour lookup per hour, and maps unknown devnet state to `pending` and non-reproducing leaves or devnet mismatch to `failed`.
- `runAnchorGapPlan` returns code 2 for invalid arguments or null ledger, code 3 when coverage reports `more` or the ledger read throws, code 1 when hours remain, and code 0 otherwise.

## Connections

- `packages/mcp-server/src/actions-queue-watch-run.ts` depends on `loadConfig` from `packages/mcp-server/src/config.ts`, `IndexStore` from `packages/mcp-server/src/index-store.ts`, `watchActionsQueue` from `packages/mcp-server/src/loop-actions-queue-watch.ts`, and `SQL` from `bun`.
- `packages/mcp-server/src/admission.ts` depends on `@​substrate/observability`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/insights/route.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/agent-card.ts` depends on `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/skills/propose.ts`, and `packages/mcp-server/src/types.ts`; anchor files depend on `@​substrate/ledger`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/evm-anchor.ts`, `packages/mcp-server/src/checkpoint-verify.ts`, and related local modules named in their imports.

## Review notes

- When routes, tools, or classes change, check `ROUTE_CLASSES`, `TOOL_CLASSES`, `routeClass`, and `toolClass` together, including the special cases for monitor GETs, `/mcp`, `LONG_POLL_ROUTE`, `POST /steering/sessions`, and the templated insight route.
- When bucket logic changes, check `BUDGET_SCRIPT` and `bucketStep` together and preserve the `off`, `shadow`, `enforce`, bypass, and fail-closed branches in `Admission.admit`.
- When lease actions or TTL bounds change, check `clampTtl`, `foldLease`, and `writerVerdict` together; when anchor verdicts change, check `combineAnchorVerdicts` against the statuses consumed in `packages/mcp-server/src/anchor-verify-deps.ts`.
- When signer-set, reanchor, or transaction-read code changes, check `anchorVerifyBlocker`, `readReanchorNotes`, `followReanchor`, and the shared per-signature read map in `prepare`, because incomplete reads change verdicts to `unverified`.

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

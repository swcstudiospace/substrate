<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/51)","sourcesHash":"3624ab46b8dd7829a0f443695f5bb52c479f17c4e51f92b4ad3f9b55ac6df596","sourceSha":"9a377cb2f58152251fccc527ba2662fc43de769e","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` implements admission budgeting, per-surface agent cards, aggregate writer leases, analytics switches, and Merkle-anchor checking with operator-run entry points.

## Interface

- `packages/mcp-server/src/admission.ts` exports `Admission.admit`, `admitBatch`, `routeClass`, `toolClass`, `limitFor`, `budgetKey`, `bucketStep`, `bucketTtlMs`, `retryAfterSeconds`, `isRefusal`, `budgetBody`, `budgetRefusal`, `longPollBody`, `LongPollSlots`, and the `ROUTE_CLASSES`, `TOOL_CLASSES`, `MONITOR_ROUTES`, `BUDGET_SCRIPT` tables. `admitBatch` steps classes in `ADMISSION_CLASSES` order via `Admission.admit`.
- `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, `isKnownCardSurface`, `AGENT_CARD_VERSION`, `CARD_SKILL_DESCRIPTION_MAX`, `TEACHABLE_SKILL_TAG`, and the `AgentCard`/`AgentSkill` types. `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, and `AGENT_CARD_FIXTURES`.
- `packages/mcp-server/src/aggregate-lease.ts` exports `parseLeaseMode`, `clampTtl`, `foldLease`, `isLive`, `writerVerdict`, `leaseRefusalText`, `violationPayload`, `leaseSessionOf`, `NO_LEASE`, and lease action/TTL constants.
- `packages/mcp-server/src/analytics-settings.ts` exports `loadAnalyticsSettings`, `ANALYTICS_OFF`, and `AnalyticsSettings`.
- `packages/mcp-server/src/anchor-divergence.ts` exports `createLedgerDivergence`, `DivergenceSweep`, `headReadsFor`, `rootOfLeaves`, and `rootOfMemo`. `packages/mcp-server/src/anchor-provenance.ts` exports `attachAnchorProvenance` and `anchorPortsOver`. `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts`. `packages/mcp-server/src/anchor-verify-deps.ts` exports `verifyCheckpointRef`, `verifyEventRef`, `anchorEvidenceFor`, `resolveSignerSet`, `followReanchor`, `readReanchorNotes`, `newestBoundNote`, `isBoundNote`, `anchorVerifyBlocker`, `divergenceSources`, and `ReanchorReadIncomplete`.
- Executables: `packages/mcp-server/src/actions-queue-watch-run.ts` calls `watchActionsQueue`; `packages/mcp-server/src/anchor-run.ts` calls `runAnchorJob` and optionally EVM/SOON jobs; `packages/mcp-server/src/anchor-gap-plan-run.ts` exports `runAnchorGapPlan`, `formatAnchorGapPlan`, and `ANCHOR_GAP_USAGE`.

## Contracts

- `Admission.admit` in `packages/mcp-server/src/admission.ts` uses `surface ?? ANONYMOUS_IDENTITY`, returns `bypass` in `off` mode and on unparsable script replies, maps failed buckets to `limited` only in `enforce` (otherwise `shadow_limited`), and maps breaker failures to `refused` only for `fail-closed` classes in `enforce`. `LongPollSlots.acquire` returns `null` at capacity and its release function is idempotent. `bucketStep` caps refill at `burst`, treats negative elapsed time as zero, and `bucketTtlMs` is at least 1000 ms.
- `validateAgentCard` in `packages/mcp-server/src/agent-card.ts` requires non-empty `id`/`name`/`description`/`url`/`version`, object `capabilities`, non-empty string arrays for modes/interfaces, and per-skill non-empty `id`/`description`, `SKILL_NAME_RE`-matching unique `name`, and `tags` containing `TEACHABLE_SKILL_TAG`. `buildAgentCard` uniquifies folded names with numeric suffixes and slices descriptions to `CARD_SKILL_DESCRIPTION_MAX` after `redact`.
- `clampTtl` in `packages/mcp-server/src/aggregate-lease.ts` accepts only integers from `LEASE_TTL_MIN_S` to `LEASE_TTL_MAX_S`, defaulting to `LEASE_TTL_DEFAULT_S`. `foldLease` skips rows with unparseable `ts`, ignores acquires from another live holder, renews only from the live holder, and releases only from the holder.
- `createLedgerDivergence` in `packages/mcp-server/src/anchor-divergence.ts` returns `{state:"off"}` before reads when disabled, treats `null` heads as unknown, reports `agree` only when wired heads are known and equal, and deduplicates emissions per process by dedupe key. `attachAnchorProvenance` in `packages/mcp-server/src/anchor-provenance.ts` returns `pending` for missing/unknown/untrusted-devnet cases and `failed` when stored leaves do not reproduce the row or proof verification fails.
- `combineAnchorVerdicts` in `packages/mcp-server/src/anchor-quorum.ts` returns `mismatch` if either input is `mismatch`, else `anchored` at quorum, else `pending`, `unverified`, or `unanchored` by reachable counts.
- Runner exit behaviour shown: `packages/mcp-server/src/actions-queue-watch-run.ts` exits 2 on unknown/missing `--signal` value or missing `SUBSTRATE_PG_URL`, and exits 0 after `SIGINT`/`SIGTERM` cleanup; `packages/mcp-server/src/anchor-gap-plan-run.ts` returns codes 0/1/2/3 for no-gap/plan/usage-or-missing-ledger/unreadable-or-oversized-gap; `packages/mcp-server/src/anchor-run.ts` exits 2 for missing config and closed-hour violations.

## Connections

- `packages/mcp-server/src/admission.ts` imports `ADMISSION_CLASSES` from `@​substrate/observability`, `CACHE_PREFIX`/`ScriptOutcome` from `packages/mcp-server/src/cache.ts`, routing helpers from `packages/mcp-server/src/insights/route.ts`, and surface types from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/agent-card.ts` depends on `packages/mcp-server/src/redact.ts`, `SKILL_NAME_RE` from `packages/mcp-server/src/skills/propose.ts`, and types from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/analytics-settings.ts` depends only on `packages/mcp-server/src/env-flag.ts`.
- Anchor files depend on `@​substrate/ledger` primitives, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/checkpoint-verify.ts`, `packages/mcp-server/src/evm-anchor.ts`, `packages/mcp-server/src/reanchor-plan.ts`, `packages/mcp-server/src/zk-proof.ts`, and `packages/mcp-server/src/timescale-ledger.ts`. Runners depend on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/index-store.ts`, `packages/mcp-server/src/service.ts`, and plane/breaker helpers.

## Review notes

- When changing `packages/mcp-server/src/admission.ts`, check `BUDGET_SCRIPT` against `bucketStep`, `ROUTE_CLASSES`/`TOOL_CLASSES` coverage against the route/tool names referenced in code comments, and refusal versus bypass behaviour for each mode and breaker policy.
- When changing `packages/mcp-server/src/agent-card.ts` or `packages/mcp-server/src/aggregate-lease.ts`, check builder output against `validateAgentCard` and fixture expectations, and fold behaviour for acquire/renew/release ordering and expiry.
- When changing anchor code, check deadline handling, trusted-signer gating, reanchor binding in `followReanchor`/`newestBoundNote`, signer-gap downgrading in `packages/mcp-server/src/anchor-verify-deps.ts`, and divergence status computation for unknown heads.
- When changing runners, check argument parsing, environment gating before any ledger/chain construction, signal cleanup, and exit-code mapping.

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

<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/51)","sourcesHash":"bb36de6cebdab6f67ebf850575bdadbc036cf88d79e69ceddaa047c5d6c8becc","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides operator entry points and pure or service helpers for admission throttling, agent cards, aggregate writer leases, analytics flags, and hourly ledger anchoring and verification.

## Interface

- `packages/mcp-server/src/actions-queue-watch-run.ts` and `packages/mcp-server/src/anchor-run.ts` are executable entry points; the former starts `watchActionsQueue` and waits for `SIGINT`/`SIGTERM`, the latter parses anchor flags and runs the Solana, EVM, and SOON anchor jobs in sequence. `packages/mcp-server/src/anchor-gap-plan-run.ts` exports `runAnchorGapPlan`, `formatAnchorGapPlan`, and `ANCHOR_GAP_USAGE`, and runs itself only under `import.meta.main`.
- `packages/mcp-server/src/admission.ts` exports `Admission.admit`, `admitBatch`, `routeClass`, `toolClass`, `limitFor`, `bucketStep`, `bucketTtlMs`, `retryAfterSeconds`, `budgetBody`, `budgetRefusal`, `isRefusal`, `LongPollSlots`, and the `ROUTE_CLASSES`, `TOOL_CLASSES`, `MONITOR_ROUTES`, and `BUDGET_SCRIPT` tables.
- `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, and `isKnownCardSurface`; `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, and `AGENT_CARD_FIXTURES` for validator tests.
- `packages/mcp-server/src/aggregate-lease.ts` exports `parseLeaseMode`, `clampTtl`, `isLive`, `foldLease`, `writerVerdict`, `leaseRefusalText`, and `violationPayload`. `packages/mcp-server/src/analytics-settings.ts` exports `loadAnalyticsSettings` and `ANALYTICS_OFF`.
- `packages/mcp-server/src/anchor-divergence.ts` exports `createLedgerDivergence`, `DivergenceSweep`, `headReadsFor`, `rootOfLeaves`, and `rootOfMemo`. `packages/mcp-server/src/anchor-provenance.ts` exports `attachAnchorProvenance` and `anchorPortsOver`; `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts`.
- `packages/mcp-server/src/anchor-verify-deps.ts` exports `verifyCheckpointRef`, `verifyEventRef`, `anchorEvidenceFor`, `anchorVerifyBlocker`, `divergenceSources`, `resolveSignerSet`, `readReanchorNotes`, `followReanchor`, `newestBoundNote`, and `isBoundNote`.

## Contracts

- `packages/mcp-server/src/admission.ts`: `Admission.admit` converts script errors and malformed replies into a `bypass` verdict, except that a breaker refusal on a `fail-closed` class in `enforce` mode becomes `refused`; `off` returns `bypass` without calling the script, and `shadow` maps a spent bucket to `shadow_limited` rather than `limited`. `routeClass` returns `null` for monitor `GET`s, `GET /steering/wait`, and `/mcp`; unknown routes and tools fall back to `DEFAULT_CLASS`. `LongPollSlots.acquire` returns `null` at capacity and its release is idempotent.
- `packages/mcp-server/src/agent-card.ts`: `validateAgentCard` returns violation strings and an empty list only when required string fields, mode arrays, `capabilities`, and each skill's `id`, `SKILL_NAME_RE`-matching unique `name`, non-empty `description`, and `teachable-moment` tag all pass. `buildAgentCard` deduplicates folded skill names with numeric suffixes and caps descriptions at `CARD_SKILL_DESCRIPTION_MAX`.
- `packages/mcp-server/src/aggregate-lease.ts`: `clampTtl` accepts only integers from `LEASE_TTL_MIN_S` to `LEASE_TTL_MAX_S`, defaulting to `LEASE_TTL_DEFAULT_S`. `foldLease` ignores rows with unparseable timestamps, ignores a foreign acquire against a live lease, and applies renew or release only from the holder.
- `packages/mcp-server/src/anchor-provenance.ts`: items without a 64-hex `eventHash` and non-negative safe-integer `sequence` are returned unchanged; each hour is loaded once per call under `deadlineMs`, and lookup failures map through `anchorFor` to `pending` or `failed` rather than throwing.
- `packages/mcp-server/src/anchor-divergence.ts`: head reads that throw or exceed `deadlineMs` resolve to `null`; `createLedgerDivergence.check` returns `{state: "off"}` before any read when disabled, and records a dedupe key as emitted only after `enqueue` resolves.
- `packages/mcp-server/src/anchor-verify-deps.ts`: `anchorVerifyBlocker` returns a reason before any read when the ledger or Solana configuration is unusable; `followReanchor` throws `ReanchorReadIncomplete` when the reanchor read is incomplete, and otherwise only swaps `tx_sig`, `signer`, `slot`, and `anchored_at` from the newest bound note.

## Connections

- `packages/mcp-server/src/actions-queue-watch-run.ts` depends on `loadConfig` from `packages/mcp-server/src/config.ts`, `IndexStore` from `packages/mcp-server/src/index-store.ts`, and `watchActionsQueue` from `packages/mcp-server/src/loop-actions-queue-watch.ts`, plus `SQL` from `bun`.
- `packages/mcp-server/src/admission.ts` depends on `@​substrate/observability`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/insights/route.ts`, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/agent-card.ts` depends on `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/skills/propose.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/anchor-run.ts`, `packages/mcp-server/src/anchor-gap-plan-run.ts`, `packages/mcp-server/src/anchor-divergence.ts`, `packages/mcp-server/src/anchor-provenance.ts`, and `packages/mcp-server/src/anchor-verify-deps.ts` depend on `@​substrate/ledger` primitives and on `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/evm-anchor.ts`, and `packages/mcp-server/src/checkpoint-verify.ts` in various combinations.

## Review notes

- Check any new REST path or MCP tool name against `ROUTE_CLASSES` and `TOOL_CLASSES` in `packages/mcp-server/src/admission.ts`, and check changes to `bucketStep` against `BUDGET_SCRIPT` in the same file.
- Check changes to `packages/mcp-server/src/agent-card.ts` against every row of `AGENT_CARD_FIXTURES`, especially duplicate-name and missing-field cases.
- Check lease changes in `packages/mcp-server/src/aggregate-lease.ts` for TTL bounds, expiry comparison in `isLive`, and epoch increments on takeover versus same-holder reacquire.
- Check anchor changes for deadline handling, trusted-signer gating, reanchor binding to root, count, and previous signature, and for the unwitnessed-EVM handling in `withQuorum` in `packages/mcp-server/src/anchor-verify-deps.ts`.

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

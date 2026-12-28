<!-- openwiki:v1 {"module":"packages/mcp-server/src (26/49)","sourcesHash":"f6ed0fe26d4cf5dfeb9db28c15622ae840057b3fc59b17a89b065abdf7c868fc","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/loop-admission.ts","packages/mcp-server/src/loop-anchor-batch.ts","packages/mcp-server/src/loop-anchor-economics.ts","packages/mcp-server/src/loop-anchor-submit.ts","packages/mcp-server/src/loop-anchor-verify.ts","packages/mcp-server/src/loop-board.ts","packages/mcp-server/src/loop-budget.ts","packages/mcp-server/src/loop-canary.ts","packages/mcp-server/src/loop-clock-write.ts","packages/mcp-server/src/loop-clock.ts","packages/mcp-server/src/loop-conformance-seed.ts"]} -->
# packages/mcp-server/src (26/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure GSPL loop policy, anchoring, board-query, budget, canary, and clock calculations, with a small number of injected or gated write paths.

## Interface

- `packages/mcp-server/src/loop-admission.ts` exports `hostPressure`, `loopAdmission`, `recordOnlyReason`, `laneLeaseFence`, `laneLeaseLedgerNote`, and `laneRollbackRefusal`, plus pressure thresholds and admission, lease-fence, and refusal types. `laneLeaseFence` is the caller of `leaseState` and `sameHolder` shown in the source; no external caller is shown.
- `packages/mcp-server/src/loop-anchor-batch.ts` exports `recommendBatchSize` and `anchorBatchPlan`, with `BATCH_GROW_LAG_MS` and `BATCH_SHRINK_LAG_MS`. `packages/mcp-server/src/loop-anchor-economics.ts` exports `anchorLag`, `anchorBacklogAlarm`, `anchorCost`, `hasAnchorGap`, `anchorGapAlert`, `anchorAutomation`, and `anchorEconomicsSection`, together with lag, backlog, and gap constants. `anchorBatchPlan` uses `ANCHOR_BACKLOG_LIMIT` from `packages/mcp-server/src/loop-anchor-economics.ts`.
- `packages/mcp-server/src/loop-anchor-submit.ts` exports `submitAnchorBatch`, `verifyAnchorHistory`, `LOOP_ANCHOR_FLAG`, and submission/history types. It invokes the caller-supplied `AnchorSubmitter` only when the gate passes. `packages/mcp-server/src/loop-anchor-verify.ts` exports `proveInBatch`, `proveOutBatch`, `shipCitation`, and `mapChainVerdict`; both proof functions delegate to its internal `prove`.
- `packages/mcp-server/src/loop-board.ts` exports `boardNode`, `boardStuckNodes`, `boardHotNodes`, `boardSlowestGates`, `boardAnchorBacklog`, `boardIngestLag`, `boardHtilQueue`, `boardHtilExpired`, `boardPendingSteering`, `boardExpiredDirectives`, `steeringSection`, `composeBriefSectionsInOrder`, `boardConformanceFailures`, and `boardCorpusRollups`, plus board limits and result types. `steeringSection` calls `boardPendingSteering` and `boardExpiredDirectives`.
- `packages/mcp-server/src/loop-budget.ts` exports `loopBudgetFromEnv`, `parseBudgetInput`, `foldBudgets`, `evaluateBudget`, `budgetSessionOf`, and `budgetHaltSignature`. `packages/mcp-server/src/loop-canary.ts` exports `canaryGate`, `canarySplit`, `evaluateLoopCanary`, `parseLoopCanaryFixture`, `formatLoopCanaryReport`, `main`, the default fixture, and canary constants/types. `evaluateLoopCanary` uses `isLoopCanaryStore`; `main` calls `parseLoopCanaryFixture`, `evaluateLoopCanary`, and `formatLoopCanaryReport`.
- `packages/mcp-server/src/loop-clock.ts` exports the `loop_transitions` DDL constants, `aggregateClock`, `percentileNearestRank`, `ingestLagAlarm`, and `computeSlaBurn`. `packages/mcp-server/src/loop-clock-write.ts` exports `clockInsertSql`, `loopClockEnabled`, and `insertClockEvent`, which calls the supplied store’s `query`. `packages/mcp-server/src/loop-conformance-seed.ts` exports corpus registration data, state mappings, mapping notes, and `substrateMappedTable`.

## Contracts

- In `packages/mcp-server/src/loop-admission.ts`, `hostPressure` returns `"high"` only for disk-free percentage strictly below 10 or load strictly above 8. In `loopAdmission`, `"off"` always allows; `"shadow"` always allows and sets `shadow: true`; under high pressure in enforce mode, `record` allows while `recall` and `anchor` return `"record-only"`, with both pause flags true. `laneLeaseFence` refuses `session_rollback` before lease checks, then checks free, expired, holder mismatch, and presented-lease mismatch in that order.
- In `packages/mcp-server/src/loop-anchor-batch.ts`, lag above 1,800,000 ms halves the floored pending count, lag below 300,000 ms doubles it, and the result is clamped between ordered bounds; non-finite `pending` uses the lower bound. `anchorBatchPlan` anchors at most `ANCHOR_BACKLOG_LIMIT` and returns counts summing to the input count after flooring and non-negative clamping.
- In `packages/mcp-server/src/loop-anchor-economics.ts`, backlog alarm uses strict `>` against SLO and batch limit; an empty backlog has age 0. `anchorAutomation` returns `"skip"` with no findings for missing state, disabled automation, unclosed hour, or already-landed hour, returns one finding for rate limiting, alarmed backlog, or prior failure when due, and catches exceptions as `"skip"` with no findings. `anchorEconomicsSection` returns `""` for nullish input or on exception.
- In `packages/mcp-server/src/loop-anchor-submit.ts`, flag-off or dry-run returns `{ dryRun: true }` without calling the submitter; submitter exceptions return `error` and `dryRun: false`, not a throw. `verifyAnchorHistory` lets chain values override table values, preserves table values for chain gaps, sorts hours, and returns an empty history on exception.
- In `packages/mcp-server/src/loop-anchor-verify.ts`, an absent leaf yields a null proof; a present leaf is checked with `verifyMerkleProofAgainstCommitment` against root and leaf count. Unknown chain verdicts fall through to `{ action: "backlog" }`.
- In `packages/mcp-server/src/loop-board.ts`, thresholds are strict where coded with `>`, limits are floored and clamped at zero, non-finite table values are skipped, and lists use descending measure with ascending identifier tie-breaks unless a function specifies another order. `boardCorpusRollups` always appends a totals item, even after slicing project items.
- In `packages/mcp-server/src/loop-budget.ts`, `evaluateBudget` marks the worst limit `warn` at used ratio at least 0.8 and `exceeded` at least 1, setting `halt_at: "next-seam"` only when exceeded. In `packages/mcp-server/src/loop-canary.ts`, `canaryGate` compares an FNV-1a bucket modulo 100 with percentage clamped to 0..100, treating non-finite percentage as 0. In `packages/mcp-server/src/loop-clock-write.ts`, flag-off returns without querying; store exceptions return the error name. In `packages/mcp-server/src/loop-clock.ts`, percentiles use nearest-rank and return null for empty sample sets.

## Connections

`packages/mcp-server/src/loop-admission.ts` depends on types and lease helpers from `packages/mcp-server/src/admission.ts` and `packages/mcp-server/src/lease.ts`. `packages/mcp-server/src/loop-anchor-verify.ts` depends on `@​substrate/ledger`; `packages/mcp-server/src/loop-board.ts` depends on `TERMINAL_STATES` from `packages/graph/src/frontier.ts` and the `LoopGraphNode` type; `packages/mcp-server/src/loop-clock.ts` depends on `LOOP_PHASES`; `packages/mcp-server/src/loop-clock-write.ts` depends on the `LoopTransition` type. `packages/mcp-server/src/loop-conformance-seed.ts` depends on the contract registry, conformance fixtures, and phase-state modules. `packages/mcp-server/src/loop-canary.ts` reads fixture files only in its module-main path through injected `readFixture`, implemented with `readFileSync` from `node:fs`.

## Review notes

Check boundary changes around strict versus inclusive comparisons in pressure, backlog, stuck-node, ingest-lag, HTIL burn, and budget ratios. Check ordering and tie-break changes in board, burn, canary-split, and history outputs, and limit clamping for negative, fractional, and non-finite inputs. When changing admission or fencing, verify mode handling, refusal precedence, and that rollback remains refused before lease evaluation. When changing submission or clock writes, verify the flag-off and dry-run paths do not invoke injected writers, and that exception paths preserve the coded return shapes.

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

- `packages/mcp-server/src/loop-admission.ts`
- `packages/mcp-server/src/loop-anchor-batch.ts`
- `packages/mcp-server/src/loop-anchor-economics.ts`
- `packages/mcp-server/src/loop-anchor-submit.ts`
- `packages/mcp-server/src/loop-anchor-verify.ts`
- `packages/mcp-server/src/loop-board.ts`
- `packages/mcp-server/src/loop-budget.ts`
- `packages/mcp-server/src/loop-canary.ts`
- `packages/mcp-server/src/loop-clock-write.ts`
- `packages/mcp-server/src/loop-clock.ts`
- `packages/mcp-server/src/loop-conformance-seed.ts`

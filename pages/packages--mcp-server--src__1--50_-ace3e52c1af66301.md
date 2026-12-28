<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/50)","sourcesHash":"d92395e5375e1123ac08f94d0030018a5c95859c17e4373e71006f8f83ad49ef","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements admission budgeting, per-surface agent cards, aggregate writer leases, analytics switches, and the ledger-anchor runners, verification, provenance, quorum, and divergence detection.

## Interface

- Executables with no exports shown: `packages/mcp-server/src/actions-queue-watch-run.ts` parses `--signal`, resolves the wake-file path from the flag, `ACTIONS_QUEUE_WAKE_FILE`, or `actions-queue.wake.json`, and calls `watchActionsQueue`; `packages/mcp-server/src/anchor-run.ts` parses anchor flags and calls `runAnchorJob`, optionally followed by `runEvmAnchorJob`.
- `packages/mcp-server/src/anchor-gap-plan-run.ts` exports `ANCHOR_GAP_USAGE`, `formatAnchorGapPlan`, and `runAnchorGapPlan(argv, deps)`, returning `{code, stdout, stderr}`; its `import.meta.main` block wires `loadConfig` and `GreptimeClient`.
- `packages/mcp-server/src/admission.ts` exports `Admission`, `admitBatch`, `routeClass`, `toolClass`, `limitFor`, `budgetKey`, `bucketStep`, `bucketTtlMs`, `retryAfterSeconds`, `isRefusal`, `budgetBody`, `budgetRefusal`, `longPollBody`, `LongPollSlots`, and the tables `ROUTE_CLASSES`, `MONITOR_ROUTES`, `TOOL_CLASSES` plus constants including `DEFAULT_CLASS`, `LONG_POLL_SLOTS_MAX`, and `MCP_ROUTE`.
- `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, and `isKnownCardSurface`; `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, and `AGENT_CARD_FIXTURES`.
- `packages/mcp-server/src/aggregate-lease.ts` exports `parseLeaseMode`, `clampTtl`, `isLive`, `foldLease`, `writerVerdict`, `leaseRefusalText`, `violationPayload`, `leaseSessionOf`, and lease action/TTL constants.
- `packages/mcp-server/src/analytics-settings.ts` exports `ANALYTICS_OFF` and `loadAnalyticsSettings(env)`.
- `packages/mcp-server/src/anchor-divergence.ts` exports `DivergenceSweep`, `createLedgerDivergence`, `headReadsFor`, `rootOfLeaves`, and `rootOfMemo`; `packages/mcp-server/src/anchor-provenance.ts` exports `anchorPortsOver` and `attachAnchorProvenance`; `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts`.
- `packages/mcp-server/src/anchor-verify-deps.ts` exports `anchorVerifyBlocker`, `divergenceSources`, `resolveSignerSet`, `readReanchorNotes`, `followReanchor`, `newestBoundNote`, `isBoundNote`, `reanchorSessionId`, `ReanchorReadIncomplete`, `verifyCheckpointRef`, `verifyEventRef`, and `anchorEvidenceFor`.

## Contracts

- `packages/mcp-server/src/admission.ts`: `Admission.admit` converts script errors and malformed replies to decision `bypass`; mode `off` bypasses without calling the script, `shadow` reports `shadow_limited` instead of `limited`, and a breaker refusal becomes `refused` only for a `fail-closed` class in `enforce` mode. `retryAfterSeconds` returns at least 1. `LongPollSlots.acquire` returns null at capacity and its release function decrements at most once. Unknown routes and tools fall back to `DEFAULT_CLASS` (`read`). `admitBatch` aggregates cost per class, steps classes in `ADMISSION_CLASSES` order, and returns the first refusal or null.
- `packages/mcp-server/src/agent-card.ts`: `validateAgentCard` returns violation strings and returns early with `["card must be an object"]` for non-objects; `buildAgentCard` deduplicates folded skill names with numeric suffixes, passes descriptions through `redact`, caps them at `CARD_SKILL_DESCRIPTION_MAX`, and prefixes a warning when `needs_reverification` or `expired` is set.
- `packages/mcp-server/src/aggregate-lease.ts`: `clampTtl` accepts only integers from `LEASE_TTL_MIN_S` to `LEASE_TTL_MAX_S`, defaulting when undefined. `foldLease` ignores rows with unparseable timestamps, ignores a foreign acquire over a live lease, and lets only the live holder renew or the holder release. `writerVerdict` refuses only a different surface while a lease is live.
- `packages/mcp-server/src/anchor-divergence.ts`: unreadable or timed-out heads become null; `statusOf` returns `agree` only when the wired heads are known and equal to the devnet head, and `diverged` when any known head differs. The per-process `emitted` set suppresses repeat enqueues for the same dedupe key.
- `packages/mcp-server/src/anchor-provenance.ts`: items without a 64-hex `eventHash` and non-negative safe-integer `sequence` are returned unchanged; each hour is read once per call under `deadlineMs`, and a proof is attached only after `verifyMerkleProofAgainstCommitment` succeeds, otherwise the anchor is `pending` or `failed`.
- `packages/mcp-server/src/anchor-quorum.ts`: any `mismatch` dominates; otherwise the combined verdict is `anchored`, `pending`, `unverified`, or `unanchored` by counting verdicts against `quorum`.
- `packages/mcp-server/src/anchor-verify-deps.ts`: `anchorVerifyBlocker` returns a reason before any read when the ledger is absent or Solana configuration is unusable; `followReanchor` swaps only `tx_sig`, `signer`, `slot`, and `anchored_at` from the newest bound operator note and throws `ReanchorReadIncomplete` when that read is incomplete.
- `packages/mcp-server/src/anchor-gap-plan-run.ts`: invalid arguments, a missing ledger, an oversized gap, and read failures map to exit codes 2, 2, 3, and 3; a non-empty plan maps to 1 and an empty plan to 0.

## Connections

- `packages/mcp-server/src/actions-queue-watch-run.ts` depends on `bun` `SQL`, `./config.ts`, `./index-store.ts`, and `./loop-actions-queue-watch.ts`.
- `packages/mcp-server/src/admission.ts` depends on `@​substrate/observability`, `./cache.ts`, `./insights/route.ts`, and `./types.ts`.
- `packages/mcp-server/src/agent-card.ts` depends on `./redact.ts`, `./skills/propose.ts`, and `./types.ts`; `packages/mcp-server/src/analytics-settings.ts` depends on `./env-flag.ts`.
- The anchor files depend on `@​substrate/ledger` and local modules including `./greptime.ts`, `./evm-anchor.ts`, `./checkpoint-verify.ts`, `./reanchor-plan.ts`, `./anchor.ts`, `./fabric-outbox.ts`, `./planes/plane-kit.ts`, `./timescale-ledger.ts`, `./metrics-history.ts`, `./redact.ts`, and `./service.ts`.

## Review notes

- Check that `BUDGET_SCRIPT` and `bucketStep` in `packages/mcp-server/src/admission.ts` change together, and that new routes or tools are added to `ROUTE_CLASSES` or `TOOL_CLASSES` rather than silently taking `DEFAULT_CLASS`.
- Check that devnet acceptance in `packages/mcp-server/src/anchor-divergence.ts`, `packages/mcp-server/src/anchor-provenance.ts`, and `packages/mcp-server/src/anchor-verify-deps.ts` still requires a signed payer in the trusted signer set and a memo matching period, root, and count.
- Check paging caps and `incomplete`/`gap` propagation in `readReanchorNotes` and `readSignerSet`, since incomplete reads change verdicts to `unverified`.
- Check exit-code and signal paths in the three runner files, including the idempotent `stopping` guard and store/watch close order in `packages/mcp-server/src/actions-queue-watch-run.ts`.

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

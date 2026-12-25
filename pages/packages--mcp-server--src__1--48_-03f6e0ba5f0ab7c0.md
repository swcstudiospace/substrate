<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/48)","sourcesHash":"63ad51ca92e3ce274b50a6f3b48a03ce8abbebbe2db31b12f0006b62d8f18d8a","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements admission throttling, per-surface Agent Cards, aggregate writer leases, analytics switches, and ledger-anchor verification, provenance, divergence detection, and operator runners.

## Interface

- `packages/mcp-server/src/actions-queue-watch-run.ts`: operator executable; parses `--signal`, resolves the wake-file path from `--signal`, `ACTIONS_QUEUE_WAKE_FILE`, or `actions-queue.wake.json`, calls `watchActionsQueue`, and handles `SIGINT`/`SIGTERM`.
- `packages/mcp-server/src/admission.ts`: exports `Admission.admit`, `admitBatch`, `routeClass`, `toolClass`, `limitFor`, `budgetKey`, `bucketStep`, `bucketTtlMs`, `retryAfterSeconds`, `isRefusal`, `budgetBody`, `budgetRefusal`, `longPollBody`, `LongPollSlots`, and the `ROUTE_CLASSES`, `TOOL_CLASSES`, `MONITOR_ROUTES` tables.
- `packages/mcp-server/src/agent-card.ts`: exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, and `isKnownCardSurface`. `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, and `AGENT_CARD_FIXTURES`.
- `packages/mcp-server/src/aggregate-lease.ts`: exports `parseLeaseMode`, `clampTtl`, `isLive`, `foldLease`, `writerVerdict`, `leaseRefusalText`, `violationPayload`, and lease action/TTL constants.
- `packages/mcp-server/src/analytics-settings.ts`: exports `loadAnalyticsSettings` and `ANALYTICS_OFF`.
- `packages/mcp-server/src/anchor-divergence.ts`: exports `createLedgerDivergence`, `DivergenceSweep`, `headReadsFor`, `rootOfLeaves`, and `rootOfMemo`.
- `packages/mcp-server/src/anchor-gap-plan-run.ts`: exports `runAnchorGapPlan` and `formatAnchorGapPlan`; runs as a CLI when `import.meta.main`.
- `packages/mcp-server/src/anchor-provenance.ts`: exports `attachAnchorProvenance` and `anchorPortsOver`.
- `packages/mcp-server/src/anchor-quorum.ts`: exports `combineAnchorVerdicts`.
- `packages/mcp-server/src/anchor-run.ts`: one-shot executable that parses anchor arguments, builds clients/ports, and calls `runAnchorJob` and optionally `runEvmAnchorJob`.
- `packages/mcp-server/src/anchor-verify-deps.ts`: exports `verifyCheckpointRef`, `verifyEventRef`, `anchorEvidenceFor`, `anchorVerifyBlocker`, `divergenceSources`, `resolveSignerSet`, `readReanchorNotes`, `followReanchor`, `newestBoundNote`, `isBoundNote`, and `reanchorSessionId`.

## Contracts

- `Admission.admit` returns `bypass` in `off` mode without calling the script; script exceptions and malformed replies also become `bypass`. In `enforce`, an exhausted bucket becomes `limited`; in `shadow`, it becomes `shadow_limited`. A breaker outcome becomes `refused` only when the class policy is `fail-closed` and mode is `enforce`.
- `bucketStep` treats missing state as a full bucket, clamps negative elapsed time to zero, caps refill at `burst`, debits only when `tokens >= cost`, and computes `ttlMs` as at least 1000 ms. `retryAfterSeconds` returns at least 1.
- `routeClass` returns `null` for GET monitor routes, GET `/steering/wait`, and `/mcp`; unknown REST paths and unknown tools fall back to `DEFAULT_CLASS` (`read`). `LongPollSlots.acquire` returns `null` at capacity and its release function decrements at most once.
- `validateAgentCard` returns violation strings rather than throwing for non-object cards; it requires non-empty string fields, object `capabilities`, non-empty string arrays for modes/interfaces, an array `skills`, unique `SKILL_NAME_RE` skill names, non-empty descriptions, and the `teachable-moment` tag.
- `clampTtl` accepts only integer TTLs from 10 to 3600, defaulting undefined to 300. `foldLease` skips rows with unparseable timestamps, ignores foreign acquires while a lease is live, applies renew only from the live holder, and applies release only from the holder.
- `loadAnalyticsSettings` enables a flag only for trimmed, case-insensitive `on`.
- Anchor checks treat unreadable or timed-out heads as `null`; `createLedgerDivergence.check` returns `{state: "off"}` when disabled, records an emission key only after enqueue succeeds, and `DivergenceSweep.tick` is single-flight and catches sweep errors.
- `runAnchorGapPlan` returns exit codes 0–3 in its result: 2 for usage/unset ledger, 3 for unreadable or incompletely listed coverage, 1 when hours remain, 0 when none remain.
- `attachAnchorProvenance` returns the input array unchanged when empty, leaves items without a valid 64-hex `eventHash` and safe non-negative `sequence` unchanged, reads each hour once per call, and maps deadline/read failures to `pending` through a `null` hour.
- `combineAnchorVerdicts` returns `mismatch` if either chain is `mismatch`; otherwise it returns `anchored`, `pending`, `unverified`, or `unanchored` from quorum counts.
- `anchorVerifyBlocker` returns a reason before verification when the ledger is null, Solana config has a problem, the signer set is malformed, or no pubkey/signer set exists.

## Connections

- Depends on `bun` `SQL`, `./config.ts`, `./index-store.ts`, and `./loop-actions-queue-watch.ts` in `packages/mcp-server/src/actions-queue-watch-run.ts`.
- `packages/mcp-server/src/admission.ts` imports `@​substrate/observability`, `./cache.ts`, `./insights/route.ts`, and `./types.ts`.
- `packages/mcp-server/src/agent-card.ts` imports `./redact.ts`, `./skills/propose.ts`, and `./types.ts`.
- Anchor files import `@​substrate/ledger`, `./greptime.ts`, `./timescale-ledger.ts`, `./evm-anchor.ts`, `./checkpoint-verify.ts`, `./reanchor-plan.ts`, `./fabric-outbox.ts`, `./planes/plane-kit.ts`, `./metrics-history.ts`, and `./service.ts` across `packages/mcp-server/src/anchor-divergence.ts`, `packages/mcp-server/src/anchor-provenance.ts`, `packages/mcp-server/src/anchor-run.ts`, and `packages/mcp-server/src/anchor-verify-deps.ts`.

## Review notes

- Check any change to `BUDGET_SCRIPT` in `packages/mcp-server/src/admission.ts` against `bucketStep`, including reply shape, refill cap, retry calculation, and TTL.
- Check additions to routes or tools, because missing entries fall back to `read` via `routeClass` and `toolClass`.
- Check identity handling in admission and leases: admission keys use the authenticated surface or `anonymous`, and lease folding compares holder surfaces from rows.
- Check anchor changes for `null` handling, deadline races, trusted-signer emptiness, reanchor binding (`root`, `event_count`, `previous_tx_sig`), and incomplete-read paths that change `pending`, `unverified`, `failed`, or `mismatch`.
- Check CLI changes in `packages/mcp-server/src/anchor-run.ts` and `packages/mcp-server/src/anchor-gap-plan-run.ts` for exit-code changes and for config checks that occur before client construction.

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

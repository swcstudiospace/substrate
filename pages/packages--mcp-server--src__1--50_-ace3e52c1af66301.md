<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/50)","sourcesHash":"3e4f5d7a4e7546cd64ca8c5a6a90a6c53ad1c075d5cb080fa9d998a12c5147a4","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides admission control, agent-card rendering, aggregate leases, analytics switches, and anchor provenance, divergence, planning, and verification support.

## Interface

- `packages/mcp-server/src/actions-queue-watch-run.ts` exports nothing; it parses `--signal`, resolves the signal path from the argument, `ACTIONS_QUEUE_WAKE_FILE`, or `actions-queue.wake.json`, calls `loadConfig()`, `IndexStore.migrate()`, `store.actionsQueue()`, and `watchActionsQueue()`, then waits indefinitely until `SIGINT` or `SIGTERM`.
- `packages/mcp-server/src/admission.ts` exports `Admission`, `admitBatch()`, `budgetBody()`, `budgetRefusal()`, `bucketStep()`, `bucketTtlMs()`, `retryAfterSeconds()`, `routeClass()`, `toolClass()`, `limitFor()`, `isRefusal()`, `LongPollSlots`, `budgetKey()`, `BUDGET_SCRIPT`, class/mode constants, and route and tool class tables.
- `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard()`, `validateAgentCard()`, `normalizeSkillName()`, and `isKnownCardSurface()`; `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, and `AGENT_CARD_FIXTURES`.
- `packages/mcp-server/src/aggregate-lease.ts` exports `foldLease()`, `writerVerdict()`, `leaseRefusalText()`, `violationPayload()`, `clampTtl()`, `isLive()`, `parseLeaseMode()`, and lease constants.
- `packages/mcp-server/src/analytics-settings.ts` exports `ANALYTICS_OFF` and `loadAnalyticsSettings()`.
- `packages/mcp-server/src/anchor-divergence.ts` exports `createLedgerDivergence()`, `DivergenceSweep`, `headReadsFor()`, `rootOfLeaves()`, and `rootOfMemo()`.
- `packages/mcp-server/src/anchor-gap-plan-run.ts` exports `runAnchorGapPlan()`, `formatAnchorGapPlan()`, and `ANCHOR_GAP_USAGE`; its guarded main block loads config and exits with the returned code.
- `packages/mcp-server/src/anchor-provenance.ts` exports `attachAnchorProvenance()` and `anchorPortsOver()`; `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts()`.
- `packages/mcp-server/src/anchor-run.ts` exports nothing; it parses anchor arguments, builds clients and jobs, runs chain A then optionally chain B, and exits with the combined code.
- `packages/mcp-server/src/anchor-verify-deps.ts` exports `verifyCheckpointRef()`, `verifyEventRef()`, `anchorEvidenceFor()`, `anchorVerifyBlocker()`, `divergenceSources()`, `followReanchor()`, `readReanchorNotes()`, `resolveSignerSet()`, and related helpers and constants.

## Contracts

- `Admission.admit()` returns `bypass` in `off` mode without calling the script; script exceptions and malformed replies also become `bypass`, except a breaker refusal for a `fail-closed` class in `enforce` mode becomes `refused`. Suppressed buckets become `limited` only in `enforce` mode, otherwise `shadow_limited`; recorder exceptions are swallowed.
- `routeClass()` returns `null` for monitor `GET`s, `GET /steering/wait`, and `/mcp`; unknown routes and tools fall back to `DEFAULT_CLASS`, which is `read`. `LongPollSlots.acquire()` returns `null` at capacity, and each release decrements at most once.
- `validateAgentCard()` returns violation strings rather than throwing for non-object cards; it checks named string fields, mode/interface arrays, and each skill's `id`, name pattern and uniqueness, non-empty description, and required tag.
- `foldLease()` ignores rows with unparseable timestamps; foreign acquires do not displace a live holder, renewals count only from the live holder, and releases count only from the holder. `writerVerdict()` refuses only a different surface while a lease is live.
- `createLedgerDivergence().check()` returns `{ state: "off" }` before reads when disabled; unreadable or late heads become `null`, and `statusOf()` returns `agree` only when the wired heads are known and equal.
- `attachAnchorProvenance()` returns the input array unchanged when empty, returns unknown items as given, and sets `pending` or `failed` instead of throwing when hour reads fail or miss the deadline.
- `combineAnchorVerdicts()` returns `mismatch` if either input is `mismatch`, before applying the quorum count.
- `runAnchorGapPlan()` returns code `2` for bad arguments or a missing ledger, `3` for unreadable or incomplete coverage, `1` when hours remain, and `0` otherwise.
- `anchorVerifyBlocker()` returns a reason before reads when the ledger is absent or Solana configuration is unusable; `followReanchor()` throws `ReanchorReadIncomplete` when the re-anchor read is incomplete.

## Connections

- `packages/mcp-server/src/actions-queue-watch-run.ts` depends on `bun` `SQL`, `./config.ts`, `./index-store.ts`, and `./loop-actions-queue-watch.ts`.
- `packages/mcp-server/src/admission.ts` depends on `@​substrate/observability`, `./cache.ts`, `./insights/route.ts`, and `./types.ts`.
- `packages/mcp-server/src/agent-card.ts` depends on `./redact.ts`, `./skills/propose.ts`, and `./types.ts`; the fixtures file depends only on its types.
- `packages/mcp-server/src/analytics-settings.ts` depends on `./env-flag.ts`.
- Anchor files depend on `@​substrate/ledger` and local modules including `./config.ts`, `./greptime.ts`, `./checkpoint-verify.ts`, `./evm-anchor.ts`, `./reanchor-plan.ts`, `./redact.ts`, `./service.ts`, and `./planes/nats.ts`.

## Review notes

- Check parity between `BUDGET_SCRIPT` and `bucketStep()` in `packages/mcp-server/src/admission.ts`, including reply parsing, TTL calculation, and refusal shapes.
- Check that new REST paths and MCP tools are added to `ROUTE_CLASSES` or `TOOL_CLASSES`, because unlisted names fall through to `read`.
- Check changes to `buildAgentCard()` against `validateAgentCard()` and the valid/invalid rows in `packages/mcp-server/src/agent-card.fixtures.ts`.
- Check lease changes against takeover, renewal, release, expiry, and epoch cases in `foldLease()` and `writerVerdict()`.
- Check anchor changes for unknown-head handling, deadline behaviour, trusted-signer checks, re-anchor binding, and the distinction between `pending`, `failed`, `unverified`, `mismatch`, and `anchored`.
- Check executable files for top-level side effects: `packages/mcp-server/src/actions-queue-watch-run.ts` and `packages/mcp-server/src/anchor-run.ts` run at import time, while `packages/mcp-server/src/anchor-gap-plan-run.ts` guards its main block with `import.meta.main`.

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

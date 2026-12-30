<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/52)","sourcesHash":"e9de8cce0adc90e0d20d3472a13a5e505242eb6a3da85aeb68ad6f98245d580f","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` implements admission budgeting, agent-card rendering, aggregate writer leases, analytics switches, and ledger-anchor detection, planning, verification, and execution for the MCP server.

## Interface

- `packages/mcp-server/src/actions-queue-watch-run.ts` exports nothing; it parses `--signal`, resolves the wake-file path, calls `loadConfig`, `IndexStore.migrate`, `store.actionsQueue`, and `watchActionsQueue`, then waits until SIGINT or SIGTERM invokes `watch.close` and `store.close`.
- `packages/mcp-server/src/admission.ts` exports `Admission`, `admitBatch`, `routeClass`, `toolClass`, `limitFor`, `budgetKey`, `BUDGET_SCRIPT`, `bucketStep`, `bucketTtlMs`, `retryAfterSeconds`, `LongPollSlots`, `longPollBody`, `budgetBody`, `budgetRefusal`, `isRefusal`, route/tool class tables, and related types and constants. Within the shown code, `admitBatch` calls `Admission.admit`; other callers are not shown.
- `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, `isKnownCardSurface`, `AGENT_CARD_VERSION`, `CARD_SKILL_DESCRIPTION_MAX`, `TEACHABLE_SKILL_TAG`, `AgentCard`, and `AgentSkill`. `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, `AGENT_CARD_FIXTURES`, and `AgentCardFixture`.
- `packages/mcp-server/src/aggregate-lease.ts` exports `parseLeaseMode`, `leaseSessionOf`, `clampTtl`, `isLive`, `foldLease`, `writerVerdict`, `leaseRefusalText`, `violationPayload`, lease action/TTL constants, and lease types.
- `packages/mcp-server/src/analytics-settings.ts` exports `ANALYTICS_OFF`, `loadAnalyticsSettings`, and `AnalyticsSettings`.
- `packages/mcp-server/src/anchor-divergence.ts` exports `DivergenceSweep`, `createLedgerDivergence`, `headReadsFor`, `rootOfLeaves`, `rootOfMemo`, divergence constants, and head/divergence types.
- `packages/mcp-server/src/anchor-gap-plan-run.ts` exports `ANCHOR_GAP_USAGE`, `formatAnchorGapPlan`, `runAnchorGapPlan`, and `AnchorGapRunResult`; its `import.meta.main` block calls `runAnchorGapPlan`.
- `packages/mcp-server/src/anchor-provenance.ts` exports `anchorPortsOver`, `attachAnchorProvenance`, `ANCHOR_LOOKUP_DEADLINE_MS`, and provenance/item/port types.
- `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts` and `AnchorQuorum`.
- `packages/mcp-server/src/anchor-run.ts` exports nothing; at top level it parses anchor arguments, builds clients, runs the anchor job, then conditionally runs EVM and SOON jobs.
- `packages/mcp-server/src/anchor-verify-deps.ts` exports `anchorVerifyBlocker`, `divergenceSources`, `resolveSignerSet`, `readReanchorNotes`, `followReanchor`, `newestBoundNote`, `isBoundNote`, `reanchorSessionId`, `verifyCheckpointRef`, `verifyEventRef`, `anchorEvidenceFor`, `ReanchorReadIncomplete`, and port/result types.

## Contracts

- In `packages/mcp-server/src/admission.ts`, `routeClass` returns null for monitor GETs, `GET /steering/wait`, and `/mcp`; unknown routes and tools fall back to `DEFAULT_CLASS` of `read`. `Admission.admit` returns `bypass` in `off` mode and on missing or malformed script replies, `shadow_limited` instead of `limited` outside `enforce`, and `refused` only for a breaker refusal on a `fail-closed` class in `enforce`. Script exceptions are converted to failed outcomes; `record` callback exceptions are swallowed. `LongPollSlots.acquire` returns null at capacity and its release function decrements at most once.
- In `packages/mcp-server/src/agent-card.ts`, `validateAgentCard` returns violation strings rather than throwing for non-object cards, missing fields, malformed mode/interface arrays, duplicate skill names, invalid skill names, empty skill descriptions, or missing teachable tags. `buildAgentCard` deduplicates folded skill names with numeric suffixes and truncates descriptions after prefixing stale/expired warnings.
- In `packages/mcp-server/src/aggregate-lease.ts`, `clampTtl` accepts only undefined or integer TTLs between the exported minimum and maximum. `foldLease` ignores rows with unparseable timestamps, ignores acquisition by another surface during a live lease, renews only for the live holder, and releases only for the holder. `writerVerdict` refuses only a different surface while a lease is live.
- In `packages/mcp-server/src/anchor-divergence.ts`, unreadable heads are represented as null; `statusOf` returns `agree` only when the wired heads are known and equal, and `createLedgerDivergence.check` returns `off` before reads when disabled. Per-process emitted dedupe keys suppress repeat enqueue attempts; failed enqueues are not recorded as emitted. `DivergenceSweep.tick` is single-flight and catches sweep errors.
- In `packages/mcp-server/src/anchor-gap-plan-run.ts`, `runAnchorGapPlan` returns exit codes 2 for invalid arguments or missing ledger, 3 for unreadable or incomplete coverage, 1 when hours remain, and 0 when none remain.
- In `packages/mcp-server/src/anchor-provenance.ts`, `attachAnchorProvenance` returns the input array unchanged when empty, leaves items without a valid hash/sequence unchanged, caches one hour lookup per hour, applies `deadlineMs`, and maps unknown/devnet-unknown hours to `pending` and non-reproducing or mismatched hours to `failed`.
- In `packages/mcp-server/src/anchor-quorum.ts`, any `mismatch` dominates; otherwise anchored count, then reachable pending count, then unverified count are compared with the quorum.
- In `packages/mcp-server/src/anchor-verify-deps.ts`, `anchorVerifyBlocker` is evaluated before verification reads. `followReanchor` swaps `tx_sig` only for the newest operator note bound by root, event count, and previous signature; incomplete reanchor reads throw `ReanchorReadIncomplete` inside `prepare` usage. `verifyCheckpointRef` and `verifyEventRef` return `unverified` results when preparation returns a blocker string.

## Connections

- `packages/mcp-server/src/actions-queue-watch-run.ts` depends on `bun` `SQL`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/index-store.ts`, and `packages/mcp-server/src/loop-actions-queue-watch.ts`.
- `packages/mcp-server/src/admission.ts` depends on `@​substrate/observability`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/insights/route.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/agent-card.ts` depends on `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/skills/propose.ts`, and `packages/mcp-server/src/types.ts`; `packages/mcp-server/src/agent-card.fixtures.ts` depends only on its types.
- `packages/mcp-server/src/analytics-settings.ts` depends on `packages/mcp-server/src/env-flag.ts`.
- `packages/mcp-server/src/anchor-divergence.ts`, `packages/mcp-server/src/anchor-provenance.ts`, `packages/mcp-server/src/anchor-run.ts`, and `packages/mcp-server/src/anchor-verify-deps.ts` depend on `@​substrate/ledger` functions and types, plus internal modules including `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/evm-anchor.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/checkpoint-verify.ts`, `packages/mcp-server/src/reanchor-plan.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/planes/nats.ts`, `packages/mcp-server/src/planes/plane-kit.ts`, and `packages/mcp-server/src/service.ts`.
- `packages/mcp-server/src/anchor-gap-plan-run.ts` depends on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/reanchor-plan.ts`, and `packages/mcp-server/src/redact.ts`.

## Review notes

- Check that any new REST path or MCP tool is added deliberately to `ROUTE_CLASSES` or `TOOL_CLASSES` in `packages/mcp-server/src/admission.ts`, because omitted names default to `read`; also check special cases in `routeClass` before relying on the tables.
- Compare `BUDGET_SCRIPT` with `bucketStep` in `packages/mcp-server/src/admission.ts` after any change; several expressions in the provided source are replaced by `[redacted]`, so exact parity of those lines cannot be judged from this excerpt.
- Check changes to `packages/mcp-server/src/anchor-verify-deps.ts` for operator-surface filtering, signer-set paging gaps, reanchor binding, shared transaction reads, and quorum handling for unwitnessed EVM results.
- Check changes to executable files for argument validation, missing-config exits, signal handling, and dry-run branches that skip chain jobs.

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

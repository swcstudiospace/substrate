<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/48)","sourcesHash":"5983ffb0648fbef83f85030bf05a578fa79a5e1a3b5c8b65ed31a69c6534dee4","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides admission control, agent-card rendering, aggregate leases, and ledger-anchor verification and operations for the MCP server.

## Interface

- `packages/mcp-server/src/actions-queue-watch-run.ts` and `packages/mcp-server/src/anchor-run.ts` are executable entry points; the former parses only `--signal`, the latter delegates argument parsing to `parseAnchorArgs` in code not shown here.
- `packages/mcp-server/src/admission.ts` exports `Admission.admit`, `admitBatch`, `routeClass`, `toolClass`, `limitFor`, `budgetKey`, `bucketStep`, `bucketTtlMs`, `retryAfterSeconds`, `LongPollSlots`, `isRefusal`, `budgetBody`, `budgetRefusal`, and the `ROUTE_CLASSES`, `TOOL_CLASSES`, `MONITOR_ROUTES` tables.
- `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, `isKnownCardSurface`; `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, `AGENT_CARD_FIXTURES`.
- `packages/mcp-server/src/aggregate-lease.ts` exports `parseLeaseMode`, `clampTtl`, `isLive`, `foldLease`, `writerVerdict`, `leaseRefusalText`, `violationPayload`, `leaseSessionOf`.
- `packages/mcp-server/src/analytics-settings.ts` exports `loadAnalyticsSettings` and `ANALYTICS_OFF`.
- `packages/mcp-server/src/anchor-divergence.ts` exports `DivergenceSweep`, `createLedgerDivergence`, `headReadsFor`, `rootOfLeaves`, `rootOfMemo`; `packages/mcp-server/src/anchor-gap-plan-run.ts` exports `runAnchorGapPlan`, `formatAnchorGapPlan`; `packages/mcp-server/src/anchor-provenance.ts` exports `attachAnchorProvenance`, `anchorPortsOver`; `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts`.
- `packages/mcp-server/src/anchor-verify-deps.ts` exports `verifyCheckpointRef`, `verifyEventRef`, `anchorEvidenceFor`, `resolveSignerSet`, `anchorVerifyBlocker`, `divergenceSources`, `readReanchorNotes`, `followReanchor`, `newestBoundNote`, `isBoundNote`, `reanchorSessionId`.

## Contracts

- `Admission.admit` in `packages/mcp-server/src/admission.ts` returns `bypass` when mode is `off`, when the script outcome is not `ok`, or when `parseReply` rejects the reply; it converts script exceptions to `{ok:false}` outcomes and swallows `record` callback exceptions. In `enforce` mode a spent bucket yields `limited`; a breaker outcome with `breakerRetryAfterMs` yields `refused` only for `fail-closed` classes. `bucketStep` caps refill at `burst`, treats negative elapsed time as zero, and computes `retryAfterMs` as a ceiling; `LongPollSlots.acquire` returns `null` at capacity and its release function is idempotent.
- `validateAgentCard` in `packages/mcp-server/src/agent-card.ts` returns violation strings for non-object cards, empty required strings, non-object `capabilities`, empty mode/interface arrays, non-array `skills`, and per-skill empty `id`, `SKILL_NAME_RE`-failing or duplicate `name`, empty `description`, or missing `TEACHABLE_SKILL_TAG`. `buildAgentCard` deduplicates folded skill names with numeric suffixes.
- `foldLease` in `packages/mcp-server/src/aggregate-lease.ts` ignores acquires by another surface while a lease is live, renews only from the live holder, releases only from the holder, and clamps folded `ttl_s` to 10–3600 with default 300; `clampTtl` rejects non-integers outside that range. `loadAnalyticsSettings` sets each flag only when the trimmed lowercased env value equals `on`.
- `createLedgerDivergence.check` in `packages/mcp-server/src/anchor-divergence.ts` returns `{state:"off"}` without reads when disabled, races each head read against `deadlineMs`, treats `null` heads as incomparable in `divergenceKinds`, and deduplicates emissions per process by `dedupeKey`. `statusOf` returns `agree` only when greptime, timescale, and any evm head all equal the devnet head.
- `runAnchorGapPlan` in `packages/mcp-server/src/anchor-gap-plan-run.ts` returns codes 2 for bad arguments or null ledger, 3 for read failure or incomplete coverage, 1 when hours remain, otherwise 0. `attachAnchorProvenance` in `packages/mcp-server/src/anchor-provenance.ts` returns the input array unchanged when empty, caches one load per hour, applies `deadlineMs`, and yields `pending` for unknown hours or missing events and `failed` for non-reproducing roots, devnet mismatch, or failed proof verification. `combineAnchorVerdicts` in `packages/mcp-server/src/anchor-quorum.ts` returns `mismatch` if either input is `mismatch`.
- `anchorVerifyBlocker` in `packages/mcp-server/src/anchor-verify-deps.ts` checks ledger and Solana configuration before any read; `followReanchor` throws `ReanchorReadIncomplete` when the reanchor read is incomplete and otherwise swaps only `tx_sig`, `signer`, `slot`, `anchored_at` from the newest bound note.

## Connections

- `packages/mcp-server/src/admission.ts` depends on `@​substrate/observability`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/insights/route.ts`, `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/agent-card.ts` depends on `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/skills/propose.ts`, `packages/mcp-server/src/types.ts`.
- Anchor files depend on `@​substrate/ledger`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/checkpoint-verify.ts`, `packages/mcp-server/src/evm-anchor.ts`, `packages/mcp-server/src/reanchor-plan.ts`, `packages/mcp-server/src/timescale-ledger.ts`, `packages/mcp-server/src/planes/plane-kit.ts`, `packages/mcp-server/src/fabric-outbox.ts`, `packages/mcp-server/src/metrics-history.ts`.
- Executables depend on `packages/mcp-server/src/config.ts`; `packages/mcp-server/src/actions-queue-watch-run.ts` also uses `bun` `SQL`, `packages/mcp-server/src/index-store.ts`, `packages/mcp-server/src/loop-actions-queue-watch.ts`; `packages/mcp-server/src/anchor-run.ts` also uses `packages/mcp-server/src/anchor.ts`, `packages/mcp-server/src/service.ts`, `packages/mcp-server/src/planes/nats.ts`.

## Review notes

- Check `BUDGET_SCRIPT` and `bucketStep` in `packages/mcp-server/src/admission.ts` change together, including TTL, flooring, and cost-above-burst behaviour.
- Check new routes or tools update `ROUTE_CLASSES` or `TOOL_CLASSES`, since unknown names fall back to `DEFAULT_CLASS` (`read`).
- Check signer, reanchor, and EVM paths in `packages/mcp-server/src/anchor-verify-deps.ts` keep incomplete reads as `unverified` rather than `anchored` or `mismatch`, and keep untrusted signers from producing heads in `packages/mcp-server/src/anchor-divergence.ts` and `packages/mcp-server/src/anchor-provenance.ts`.
- Check exit codes and argument handling in both executable files, and that `packages/mcp-server/src/anchor-gap-plan-run.ts` still performs no writes through its injected ledger port as typed.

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

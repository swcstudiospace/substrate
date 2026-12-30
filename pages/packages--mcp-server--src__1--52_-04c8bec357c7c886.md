<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/52)","sourcesHash":"cce577e88a6b110c686588de7e5a0babfb9820860cd7c16ce6cadd7cd4a448c2","sourceSha":"c305f9b68c684e0969fbba9104642c2f983c22b2","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides admission control, agent cards, aggregate leases, analytics switches, and ledger-anchor verification, plus operator-run anchor and queue-watcher entry points.

## Interface

- `packages/mcp-server/src/admission.ts` exports `Admission`, `admitBatch`, `routeClass`, `toolClass`, `limitFor`, `bucketStep`, `bucketTtlMs`, `retryAfterSeconds`, `isRefusal`, `budgetBody`, `budgetRefusal`, `longPollBody`, `LongPollSlots`, `BUDGET_SCRIPT`, and the `ROUTE_CLASSES`, `TOOL_CLASSES`, `MONITOR_ROUTES` tables with related constants and types. `admitBatch` calls `Admission.admit`; no other caller is shown in the given source.
- `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, `isKnownCardSurface`, `AgentCard`, `AgentSkill`, and constants. `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, `AGENT_CARD_FIXTURES`, and `AgentCardFixture`.
- `packages/mcp-server/src/aggregate-lease.ts` exports `parseLeaseMode`, `clampTtl`, `isLive`, `foldLease`, `writerVerdict`, `leaseRefusalText`, `violationPayload`, `leaseSessionOf`, lease constants, and types.
- `packages/mcp-server/src/analytics-settings.ts` exports `loadAnalyticsSettings`, `ANALYTICS_OFF`, and `AnalyticsSettings`.
- `packages/mcp-server/src/anchor-divergence.ts` exports `createLedgerDivergence`, `DivergenceSweep`, `headReadsFor`, `rootOfLeaves`, `rootOfMemo`, constants, and head/divergence types.
- `packages/mcp-server/src/anchor-provenance.ts` exports `attachAnchorProvenance`, `anchorPortsOver`, `ANCHOR_LOOKUP_DEADLINE_MS`, and provenance/port types.
- `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts` and `AnchorQuorum`.
- `packages/mcp-server/src/anchor-verify-deps.ts` exports `verifyCheckpointRef`, `verifyEventRef`, `anchorEvidenceFor`, `resolveSignerSet`, `anchorVerifyBlocker`, `divergenceSources`, `readReanchorNotes`, `followReanchor`, `newestBoundNote`, `isBoundNote`, `reanchorSessionId`, `ReanchorReadIncomplete`, and port/result types.
- `packages/mcp-server/src/anchor-gap-plan-run.ts` exports `runAnchorGapPlan`, `formatAnchorGapPlan`, `ANCHOR_GAP_USAGE`, and `AnchorGapRunResult`; its `import.meta.main` block runs it. `packages/mcp-server/src/actions-queue-watch-run.ts` and `packages/mcp-server/src/anchor-run.ts` are executable entry points with no exports shown.

## Contracts

- `Admission.admit` returns `bypass` without calling the script in `off` mode; in `enforce` mode a spent bucket becomes `limited`, in `shadow` mode `shadow_limited`; a breaker refusal becomes `refused` only for a `fail-closed` class in `enforce` mode. Script exceptions and malformed replies become `bypass`. `parseReply` requires an array of at least three finite values. `record` callback exceptions are caught. `LongPollSlots.acquire` returns `null` at capacity and its release function decrements at most once.
- `bucketStep` starts a missing bucket at `burst`, caps refill at `burst`, treats negative elapsed time as zero, debits only when tokens cover `cost`, and otherwise computes `retryAfterMs`. `bucketTtlMs` is at least 1000 ms.
- `validateAgentCard` returns violation strings; it requires non-empty string `id`, `name`, `description`, `url`, `version`, an object `capabilities`, non-empty string arrays for modes/interfaces, and a `skills` array whose entries have non-empty `id`, a name matching `SKILL_NAME_RE`, non-empty `description`, the teachable tag, and no duplicate names. `buildAgentCard` deduplicates folded skill names with numeric suffixes and truncates names/descriptions.
- `clampTtl` accepts only integers from 10 to 3600, defaulting an absent value to 300. `foldLease` ignores rows with unparseable timestamps, ignores acquire by another surface while a lease is live, applies renew only from the live holder, and applies release only from the holder.
- `createLedgerDivergence.check` returns `{state:"off"}` before reads when disabled. Each head read is raced against `deadlineMs`; failures and timeouts yield `null`. `statusOf` returns `agree` only when the compared heads are known and equal, `diverged` when any divergence exists, otherwise `unknown`. Successfully enqueued dedupe keys are remembered per detector instance; enqueue failures are not remembered.
- `attachAnchorProvenance` returns the input array unchanged when empty, leaves items without a 64-hex `eventHash` and non-negative safe-integer `sequence` unchanged, reads each hour once per call, bounds that read by `deadlineMs`, and yields `pending`, `failed`, or a verified proof object according to row, leaf reproduction, devnet state, leaf membership, and proof verification.
- `combineAnchorVerdicts` returns `mismatch` if either input is `mismatch`, else `anchored` when the anchored count reaches quorum, else `pending`, `unverified`, or `unanchored` by the reachable counts.
- `anchorVerifyBlocker` returns a reason before reads when the ledger is null, Solana has a problem, the signer set is malformed, or no pubkey/signer set exists. `followReanchor` throws `ReanchorReadIncomplete` when the reanchor read is incomplete, returns the stored row on read failure, and otherwise substitutes only `tx_sig`, `signer`, `slot`, and `anchored_at` from the newest bound note and its transaction read.
- `runAnchorGapPlan` returns code 2 for bad arguments or a null ledger, 3 when coverage is incomplete or reading throws, 1 when hours remain, and 0 otherwise. `packages/mcp-server/src/actions-queue-watch-run.ts` exits 2 on unknown arguments, an empty `--signal` value, or missing `SUBSTRATE_PG_URL`; SIGINT/SIGTERM close the watch and store then exit 0. `packages/mcp-server/src/anchor-run.ts` exits 2 on parse/config/guard failures shown, 1 when the main job throws, and ORs chain-B/SOON refusal results into the exit code.

## Connections

- Admission depends on `@​substrate/observability`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/insights/route.ts`, and `packages/mcp-server/src/types.ts`.
- Agent-card code depends on `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/skills/propose.ts`, and `packages/mcp-server/src/types.ts`; fixtures depend only on the `AgentCard` type.
- Analytics depends on `packages/mcp-server/src/env-flag.ts`.
- Anchor modules depend on `@​substrate/ledger`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/evm-anchor.ts`, `packages/mcp-server/src/checkpoint-verify.ts`, `packages/mcp-server/src/timescale-ledger.ts`, `packages/mcp-server/src/planes/plane-kit.ts`, and related local modules shown in the imports.
- The runnable entry points depend on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/index-store.ts`, `packages/mcp-server/src/loop-actions-queue-watch.ts`, `packages/mcp-server/src/anchor.ts`, `packages/mcp-server/src/service.ts`, `packages/mcp-server/src/planes/nats.ts`, `packages/mcp-server/src/soon-anchor.ts`, and `bun` SQL/process APIs.

## Review notes

- Check `BUDGET_SCRIPT` and `bucketStep` together: both implement refill, debit, retry, and TTL behaviour, and any change to one needs the corresponding change in the other.
- Check additions to `ROUTE_CLASSES` and `TOOL_CLASSES` against `routeClass`, `toolClass`, `DEFAULT_CLASS`, monitor/long-poll/`/mcp` exclusions, and `admitBatch` ordering over `ADMISSION_CLASSES`.
- Check identity handling in `Admission.admit`, `limitFor`, `writerVerdict`, `foldLease`, and anchor verification: bucket, lease, and signer decisions use the authenticated surface or configured signer sets supplied by the code paths shown, not caller-supplied names in payloads.
- Check timeout, deadline, page-limit, and read-limit paths in anchor divergence, provenance, signer-set, and reanchor code, because they convert failures into `null`, `pending`, `unverified`, `incomplete`, or thrown `ReanchorReadIncomplete` outcomes.
- Check exit-code and output changes in the three entry points, including signal-path precedence in `packages/mcp-server/src/actions-queue-watch-run.ts` and `--json`/usage handling in `packages/mcp-server/src/anchor-gap-plan-run.ts`.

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

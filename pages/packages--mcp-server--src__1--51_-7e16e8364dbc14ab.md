<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/51)","sourcesHash":"73b67674d11a520bab2e3b57a2cbabd20cda2d39c2e9a1b5b4ab7285a72ec9d3","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides admission budgeting, Agent Card rendering, aggregate writer leases, analytics switches, and ledger-anchor verification, divergence detection, provenance, and operator runners.

## Interface

- `packages/mcp-server/src/actions-queue-watch-run.ts`: executable entry point; parses `--signal`, resolves the wake-file path from argument, `ACTIONS_QUEUE_WAKE_FILE`, or `actions-queue.wake.json`, then starts `watchActionsQueue`.
- `packages/mcp-server/src/admission.ts`: exports `Admission.admit`, `admitBatch`, `routeClass`, `toolClass`, `limitFor`, `bucketStep`, `bucketTtlMs`, `retryAfterSeconds`, `budgetKey`, `BUDGET_SCRIPT`, `LongPollSlots`, `longPollBody`, `isRefusal`, `budgetBody`, `budgetRefusal`, and tables `ROUTE_CLASSES`, `TOOL_CLASSES`, `MONITOR_ROUTES` plus mode, breaker-policy, and long-poll constants.
- `packages/mcp-server/src/agent-card.ts`: exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, `isKnownCardSurface`, `AGENT_CARD_VERSION`, `CARD_SKILL_DESCRIPTION_MAX`, and `TEACHABLE_SKILL_TAG`. `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, and `AGENT_CARD_FIXTURES`.
- `packages/mcp-server/src/aggregate-lease.ts`: exports `parseLeaseMode`, `clampTtl`, `isLive`, `foldLease`, `writerVerdict`, `leaseRefusalText`, `violationPayload`, `leaseSessionOf`, `NO_LEASE`, and lease action, prefix, TTL, and read-limit constants.
- `packages/mcp-server/src/analytics-settings.ts`: exports `loadAnalyticsSettings` and `ANALYTICS_OFF`.
- `packages/mcp-server/src/anchor-divergence.ts`: exports `DivergenceSweep`, `createLedgerDivergence`, `headReadsFor`, `rootOfLeaves`, `rootOfMemo`, and sweep, subject, and deadline constants.
- `packages/mcp-server/src/anchor-gap-plan-run.ts`: exports `runAnchorGapPlan`, `formatAnchorGapPlan`, and `ANCHOR_GAP_USAGE`; as main it prints the result and exits with its code.
- `packages/mcp-server/src/anchor-provenance.ts`: exports `attachAnchorProvenance`, `anchorPortsOver`, and `ANCHOR_LOOKUP_DEADLINE_MS`.
- `packages/mcp-server/src/anchor-quorum.ts`: exports `combineAnchorVerdicts`.
- `packages/mcp-server/src/anchor-run.ts`: executable entry point with no exports shown; runs the anchor job and optional EVM and SOON jobs.
- `packages/mcp-server/src/anchor-verify-deps.ts`: exports `verifyCheckpointRef`, `verifyEventRef`, `anchorEvidenceFor`, `resolveSignerSet`, `anchorVerifyBlocker`, `divergenceSources`, `followReanchor`, `readReanchorNotes`, `newestBoundNote`, `isBoundNote`, `reanchorSessionId`, `ReanchorReadIncomplete`, and lookup and pagination constants.

## Contracts

`Admission.admit` returns `bypass` in `off` mode without calling the script; malformed or failed script outcomes also become `bypass`, except a breaker outcome with `breakerRetryAfterMs` on a `fail-closed` class in `enforce` mode becomes `refused`. A spent bucket becomes `limited` only in `enforce`, otherwise `shadow_limited`; `isRefusal` matches only `limited` and `refused`. Recording errors are swallowed. `LongPollSlots.acquire` returns null at capacity and its release decrements at most once.

`validateAgentCard` returns violation strings and returns only `["card must be an object"]` for non-objects; `buildAgentCard` deduplicates normalized skill names with numeric suffixes, caps descriptions at `CARD_SKILL_DESCRIPTION_MAX`, and emits empty `skills` when there are no teachables.

`foldLease` skips rows with unparseable timestamps; a live lease blocks acquisition by another surface, renewal only extends the live holder, and release only clears the holder. `clampTtl` defaults to 300 and rejects non-integers or values outside 10–3600.

In `packages/mcp-server/src/anchor-divergence.ts`, null heads are excluded from divergence comparison; `agree` requires devnet, Greptime, and Timescale heads equal and any EVM head equal to devnet. Emitted dedupe keys are remembered per detector instance only after a successful enqueue call; enqueue failure leaves the key unrecorded. `DivergenceSweep.tick` is single-flight and catches sweep errors.

`runAnchorGapPlan` returns code 2 for bad arguments or a null ledger, 3 for unreadable or incomplete coverage, 1 when hours need anchoring, and 0 otherwise. `attachAnchorProvenance` returns the input array unchanged when empty, copies known items with `provenance.anchor`, leaves unknown items as given, caches one load per hour, and maps missing hours to `pending` and non-reproducing or mismatched hours to `failed`. `combineAnchorVerdicts` returns `mismatch` if either input is `mismatch`, else applies the quorum to `anchored`, `pending`, and `unverified` counts.

## Connections

These files import from `./config.ts`, `./index-store.ts`, `./loop-actions-queue-watch.ts`, `./cache.ts`, `./insights/route.ts`, `./types.ts`, `./redact.ts`, `./skills/propose.ts`, `./env-flag.ts`, `./greptime.ts`, `./reanchor-plan.ts`, `./checkpoint-verify.ts`, `./evm-anchor.ts`, `./planes/plane-kit.ts`, `./fabric-outbox.ts`, `./metrics-history.ts`, `./timescale-ledger.ts`, `./anchor.ts`, `./service.ts`, `./planes/nats.ts`, `./soon-anchor.ts`, and `./zk-proof.ts`, plus `@​substrate/observability`, `@​substrate/ledger`, and `bun`'s `SQL`.

## Review notes

Check that `BUDGET_SCRIPT` and `bucketStep` remain semantically aligned, that new routes and tools are added to the classification tables with the intended class, and that unknown names still fall back to `read`. Check Agent Card changes against `SKILL_NAME_RE`, duplicate-name handling, description redaction and capping, and the fixture expectations. For anchor changes, check trusted-signer and operator-surface filtering, reanchor binding to root, count, and previous signature, deadline handling, incomplete-read behaviour, and that exit codes and signal-file precedence in the runners are unchanged unless intended.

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

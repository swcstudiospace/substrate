<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/50)","sourcesHash":"25ded341f25673194e0cb86d11ed918c84ac89b78d03b0f940bb4edd839a77bf","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements admission throttling, Agent Cards, aggregate writer leases, analytics switches, and ledger-anchor detection, planning, provenance, and verification.

## Interface

- `packages/mcp-server/src/actions-queue-watch-run.ts` is an executable entry point: it parses `--signal <​path>`, resolves the wake-file path from that flag, `ACTIONS_QUEUE_WAKE_FILE`, or `actions-queue.wake.json`, and remains alive until `SIGINT` or `SIGTERM`.
- `packages/mcp-server/src/admission.ts` exports `Admission`, `AdmissionSettings`, `BucketLimit`, `BUDGET_SCRIPT`, `bucketStep`, `bucketTtlMs`, `budgetKey`, `routeClass`, `toolClass`, `limitFor`, `admitBatch`, `isRefusal`, `budgetBody`, `budgetRefusal`, `longPollBody`, `LongPollSlots`, `ROUTE_CLASSES`, `TOOL_CLASSES`, `MONITOR_ROUTES`, `DEFAULT_CLASS`, and related constants.
- `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, `isKnownCardSurface`, `AgentCard`, `AgentSkill`, `AGENT_CARD_VERSION`, `CARD_SKILL_DESCRIPTION_MAX`, and `TEACHABLE_SKILL_TAG`; `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, `AGENT_CARD_FIXTURES`, and `AgentCardFixture`.
- `packages/mcp-server/src/aggregate-lease.ts` exports `parseLeaseMode`, `leaseSessionOf`, `clampTtl`, `isLive`, `foldLease`, `writerVerdict`, `leaseRefusalText`, `violationPayload`, `LeaseState`, `LeaseRow`, `WriterVerdict`, and lease action/TTL constants.
- `packages/mcp-server/src/analytics-settings.ts` exports `loadAnalyticsSettings`, `AnalyticsSettings`, and `ANALYTICS_OFF`.
- `packages/mcp-server/src/anchor-divergence.ts` exports `createLedgerDivergence`, `DivergenceSweep`, `headReadsFor`, `rootOfLeaves`, `rootOfMemo`, and divergence types/constants; `packages/mcp-server/src/anchor-provenance.ts` exports `attachAnchorProvenance`, `anchorPortsOver`, and provenance types/constants; `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts` and `AnchorQuorum`.
- `packages/mcp-server/src/anchor-gap-plan-run.ts` exports `runAnchorGapPlan`, `formatAnchorGapPlan`, `AnchorGapRunResult`, and `ANCHOR_GAP_USAGE`, and runs when `import.meta.main`; `packages/mcp-server/src/anchor-run.ts` is an executable entry point with no exports shown.
- `packages/mcp-server/src/anchor-verify-deps.ts` exports `verifyCheckpointRef`, `verifyEventRef`, `anchorEvidenceFor`, `anchorVerifyBlocker`, `divergenceSources`, `resolveSignerSet`, `readReanchorNotes`, `followReanchor`, `newestBoundNote`, `isBoundNote`, `reanchorSessionId`, `ReanchorReadIncomplete`, and related types/constants.

## Contracts

- `Admission.admit` in `packages/mcp-server/src/admission.ts` returns decision `bypass` without calling the script in `off` mode; malformed script replies and script failures also produce `bypass`, except a breaker refusal with `breakerRetryAfterMs` on a `fail-closed` class in `enforce` mode produces `refused`. `shadow` maps a spent bucket to `shadow_limited`; `enforce` maps it to `limited`. `bucketStep` starts a missing bucket full, caps refill at `burst`, clamps backwards-clock elapsed time to zero, and computes `ttlMs` as at least 1000 ms. `routeClass` returns null for monitor GETs, `GET /steering/wait`, and `/mcp`; unknown routes and tools fall back to `DEFAULT_CLASS` (`read`). `LongPollSlots.acquire` returns null at capacity and its release function decrements at most once.
- `validateAgentCard` in `packages/mcp-server/src/agent-card.ts` returns violation strings rather than throwing for non-object input; it requires non-empty string scalar fields, object `capabilities`, non-empty string arrays for mode/interface fields, and per-skill `id`, name matching `SKILL_NAME_RE`, non-empty `description`, unique names, and tags containing `teachable-moment`. `buildAgentCard` deduplicates folded skill names with numeric suffixes and truncates descriptions to `CARD_SKILL_DESCRIPTION_MAX`.
- `foldLease` in `packages/mcp-server/src/aggregate-lease.ts` ignores rows with unparseable timestamps; a live lease held by another surface blocks acquire, only the live holder can renew, and only the holder can release. `clampTtl` accepts only integers from `LEASE_TTL_MIN_S` to `LEASE_TTL_MAX_S`, defaulting undefined input to `LEASE_TTL_DEFAULT_S`.
- `loadAnalyticsSettings` in `packages/mcp-server/src/analytics-settings.ts` sets each field only from its corresponding environment value via `envFlag`.
- `createLedgerDivergence.check` in `packages/mcp-server/src/anchor-divergence.ts` returns `{ state: "off" }` before any read when disabled; each head read is raced against `deadlineMs`, with throws or timeouts becoming null. Null heads are excluded from divergence comparisons; `statusOf` returns `agree` only when all present heads are known and equal to the devnet head. `DivergenceSweep.tick` is single-flight and catches sweep errors; `start` is idempotent and `stop` clears the interval.
- `runAnchorGapPlan` in `packages/mcp-server/src/anchor-gap-plan-run.ts` returns code 2 for invalid arguments or null ledger, code 3 when coverage reports `more` or the ledger read throws, code 1 when the plan has hours, and code 0 otherwise.
- `attachAnchorProvenance` in `packages/mcp-server/src/anchor-provenance.ts` returns the input array unchanged when empty, returns items without a valid 64-hex `eventHash` and safe non-negative `sequence` unchanged, reads each hour once per call, and bounds each hour lookup by `deadlineMs`. It yields `pending` for missing/unknown hour data, `failed` when stored leaves do not reproduce the row or devnet verification mismatches, and a proof only after `verifyMerkleProofAgainstCommitment` succeeds.
- `combineAnchorVerdicts` in `packages/mcp-server/src/anchor-quorum.ts` returns `mismatch` if either input is `mismatch`; otherwise it returns `anchored`, `pending`, `unverified`, or `unanchored` by counting statuses against `quorum`.
- `anchorVerifyBlocker` in `packages/mcp-server/src/anchor-verify-deps.ts` returns a reason before any read when the ledger is null, Solana has a config problem, the signer set is malformed, or no pubkey/signer set exists. `followReanchor` keeps the stored row on read failure, throws `ReanchorReadIncomplete` on an incomplete note read, and replaces only `tx_sig`, `signer`, `slot`, and `anchored_at` for the newest bound note.

## Connections

- `packages/mcp-server/src/actions-queue-watch-run.ts` depends on `bun:SQL`, `./config.ts`, `./index-store.ts`, and `./loop-actions-queue-watch.ts`; `packages/mcp-server/src/anchor-run.ts` and `packages/mcp-server/src/anchor-gap-plan-run.ts` depend on `./config.ts`, `./greptime.ts`, and `@​substrate/ledger`.
- `packages/mcp-server/src/admission.ts` depends on `@​substrate/observability`, `./cache.ts`, `./insights/route.ts`, and `./types.ts`; `packages/mcp-server/src/agent-card.ts` depends on `./redact.ts`, `./skills/propose.ts`, and `./types.ts`; `packages/mcp-server/src/analytics-settings.ts` depends on `./env-flag.ts`.
- `packages/mcp-server/src/anchor-divergence.ts`, `packages/mcp-server/src/anchor-provenance.ts`, and `packages/mcp-server/src/anchor-verify-deps.ts` depend on `@​substrate/ledger` Merkle/memo helpers and on `./greptime.ts` types; `packages/mcp-server/src/anchor-verify-deps.ts` additionally depends on `./anchor.ts`, `./anchor-quorum.ts`, `./evm-anchor.ts`, `./checkpoint-verify.ts`, `./reanchor-plan.ts`, `./redact.ts`, and `./timescale-ledger.ts` types.

## Review notes

- Check that `BUDGET_SCRIPT` and `bucketStep` in `packages/mcp-server/src/admission.ts` still compute refill, debit, retry, floor, and TTL identically, and that any new route or tool name is added to `ROUTE_CLASSES` or `TOOL_CLASSES` with the intended class.
- Check identity handling in `Admission.admit`: surface-null callers must keep using `ANONYMOUS_IDENTITY`, and override lookup must stay skipped for `off` mode and null surfaces.
- Check `buildAgentCard` name-folding and truncation in `packages/mcp-server/src/agent-card.ts` against every row in `packages/mcp-server/src/agent-card.fixtures.ts`, especially duplicate names and empty skills.
- Check lease epoch and expiry transitions in `packages/mcp-server/src/aggregate-lease.ts` for acquire, renew, release, expired-lease takeover, and same-surface re-acquire.
- Check null-head, deadline, dedupe-key, and per-process emitted-set behaviour in `packages/mcp-server/src/anchor-divergence.ts`, and the `pending`/`failed` boundary in `packages/mcp-server/src/anchor-provenance.ts` when devnet data is absent versus mismatched.
- Check signer-set paging, reanchor binding, incomplete-read handling, and shared transaction reads in `packages/mcp-server/src/anchor-verify-deps.ts`; a change there can alter `anchored`, `unverified`, and `mismatch` outcomes without changing the pure verifier.
- Check exit-code paths in `packages/mcp-server/src/anchor-run.ts` and `packages/mcp-server/src/anchor-gap-plan-run.ts`, including config-missing, dry-run, and chain-B refusal branches shown in those files.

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

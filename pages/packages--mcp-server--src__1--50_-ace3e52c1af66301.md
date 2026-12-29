<!-- openwiki:v1 {"module":"packages/mcp-server/src (1/50)","sourcesHash":"95f7efc6f65f0b7feef3c5cb668236e34baa0ff3f7bf343d4c930ef5c8724017","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/actions-queue-watch-run.ts","packages/mcp-server/src/admission.ts","packages/mcp-server/src/agent-card.fixtures.ts","packages/mcp-server/src/agent-card.ts","packages/mcp-server/src/aggregate-lease.ts","packages/mcp-server/src/analytics-settings.ts","packages/mcp-server/src/anchor-divergence.ts","packages/mcp-server/src/anchor-gap-plan-run.ts","packages/mcp-server/src/anchor-provenance.ts","packages/mcp-server/src/anchor-quorum.ts","packages/mcp-server/src/anchor-run.ts","packages/mcp-server/src/anchor-verify-deps.ts"]} -->
# packages/mcp-server/src (1/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements request admission, agent-card rendering, aggregate writer leases, and ledger-anchor divergence, provenance, planning, and verification for the MCP server.

## Interface

- `packages/mcp-server/src/actions-queue-watch-run.ts` and `packages/mcp-server/src/anchor-run.ts` are executable entry points with no exports shown; the former parses `--signal`, the latter delegates argument parsing to `parseAnchorArgs`.
- `packages/mcp-server/src/admission.ts` exports `Admission`, `admitBatch`, `routeClass`, `toolClass`, `limitFor`, `LongPollSlots`, `budgetKey`, `bucketStep`, `bucketTtlMs`, `retryAfterSeconds`, `isRefusal`, `budgetBody`, `budgetRefusal`, `longPollBody`, `BUDGET_SCRIPT`, and the tables and constants `ROUTE_CLASSES`, `TOOL_CLASSES`, `MONITOR_ROUTES`, `ADMISSION_MODES`, `ADMISSION_BREAKER_POLICIES`, `DEFAULT_CLASS`, `MCP_ROUTE`, `LONG_POLL_CLASS`, `LONG_POLL_ROUTE`, `LONG_POLL_SLOTS_MAX`, and `LONG_POLL_RETRY_AFTER_S`.
- `packages/mcp-server/src/agent-card.ts` exports `buildAgentCard`, `validateAgentCard`, `normalizeSkillName`, `isKnownCardSurface`, `AGENT_CARD_VERSION`, `CARD_SKILL_DESCRIPTION_MAX`, and `TEACHABLE_SKILL_TAG`; `packages/mcp-server/src/agent-card.fixtures.ts` exports `VALID_CARD`, `STUB_SHAPE_CARD`, and `AGENT_CARD_FIXTURES`.
- `packages/mcp-server/src/aggregate-lease.ts` exports `parseLeaseMode`, `clampTtl`, `isLive`, `foldLease`, `writerVerdict`, `leaseRefusalText`, `violationPayload`, `leaseSessionOf`, `NO_LEASE`, and lease action, prefix, TTL, and read-limit constants.
- `packages/mcp-server/src/analytics-settings.ts` exports `loadAnalyticsSettings` and `ANALYTICS_OFF`.
- `packages/mcp-server/src/anchor-divergence.ts` exports `createLedgerDivergence`, `DivergenceSweep`, `headReadsFor`, `rootOfLeaves`, `rootOfMemo`, `DIVERGENCE_SWEEP_HOURS`, `DIVERGENCE_SWEEP_INTERVAL_MS`, `LEDGER_DIVERGENCE_SUBJECT`, and `DIVERGENCE_READ_DEADLINE_MS`.
- `packages/mcp-server/src/anchor-gap-plan-run.ts` exports `runAnchorGapPlan`, `formatAnchorGapPlan`, and `ANCHOR_GAP_USAGE`.
- `packages/mcp-server/src/anchor-provenance.ts` exports `attachAnchorProvenance`, `anchorPortsOver`, and `ANCHOR_LOOKUP_DEADLINE_MS`; `packages/mcp-server/src/anchor-quorum.ts` exports `combineAnchorVerdicts`.
- `packages/mcp-server/src/anchor-verify-deps.ts` exports `verifyCheckpointRef`, `verifyEventRef`, `anchorEvidenceFor`, `resolveSignerSet`, `anchorVerifyBlocker`, `divergenceSources`, `readReanchorNotes`, `followReanchor`, `newestBoundNote`, `isBoundNote`, `reanchorSessionId`, `ReanchorReadIncomplete`, and lookup, rotation, operator, and reporting limits.

## Contracts

- `Admission.admit` in `packages/mcp-server/src/admission.ts` returns `bypass` in `off` mode without calling the script; script exceptions, unsuccessful `ScriptOutcome` values, and malformed replies also become `bypass`, except that a breaker refusal becomes `refused` only for a `fail-closed` class in `enforce` mode. `shadow` maps a spent bucket to `shadow_limited`; `enforce` maps it to `limited`. Recorder exceptions are caught.
- `routeClass` returns `null` for monitor `GET`s, `GET /steering/wait`, and `/mcp`; unknown paths and tools fall back to `DEFAULT_CLASS` (`read`). `LongPollSlots.acquire` returns `null` at capacity, and its release function decrements at most once.
- `validateAgentCard` in `packages/mcp-server/src/agent-card.ts` requires non-empty string `id`, `name`, `description`, `url`, and `version`, an object `capabilities`, non-empty string arrays for both mode fields and `supportedInterfaces`, and an array `skills`; each skill requires a non-empty `id` and `description`, a name matching `SKILL_NAME_RE`, no duplicate names, and tags including `TEACHABLE_SKILL_TAG`.
- `foldLease` in `packages/mcp-server/src/aggregate-lease.ts` ignores rows with unparseable timestamps; a live lease blocks acquisition by another surface, renewal only extends the live holder, release only clears the holder, and `epoch` increments when a surface takes a lease it did not already hold live. `clampTtl` accepts only integers from 10 to 3600, defaulting undefined input to 300.
- `createLedgerDivergence.check` in `packages/mcp-server/src/anchor-divergence.ts` returns `{ state: "off" }` before reads when disabled; each head read is raced against `deadlineMs` and coerced to `null` on failure or timeout. `statusOf` returns `agree` only when the wired heads are known and equal, and `diverged` when any divergence kind is produced.
- `attachAnchorProvenance` in `packages/mcp-server/src/anchor-provenance.ts` leaves items without a 64-hex `eventHash` and a non-negative safe-integer `sequence` unchanged, caches one load per hour per call, and maps unknown hours, unknown devnet state, or missing events to `pending` and non-reproducing leaves, devnet mismatch, or failed proof verification to `failed`.
- `combineAnchorVerdicts` in `packages/mcp-server/src/anchor-quorum.ts` returns `mismatch` if either input is `mismatch`; otherwise it returns `anchored`, `pending`, `unverified`, or `unanchored` according to how many inputs reach the quorum in each state.
- `runAnchorGapPlan` in `packages/mcp-server/src/anchor-gap-plan-run.ts` returns code 2 for invalid arguments or a null ledger, 3 for a read failure or an incomplete coverage listing, 1 when the plan has hours, and 0 otherwise.
- `anchorVerifyBlocker` in `packages/mcp-server/src/anchor-verify-deps.ts` is evaluated before ledger or RPC reads in `prepare`; `followReanchor` throws `ReanchorReadIncomplete` when the reanchor read is incomplete, and otherwise substitutes only `tx_sig`, `signer`, `slot`, and `anchored_at` from the newest bound note.

## Connections

- `packages/mcp-server/src/admission.ts` depends on `@​substrate/observability` for admission types, and on `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/insights/route.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/agent-card.ts` depends on `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/skills/propose.ts`, and `packages/mcp-server/src/types.ts`; `packages/mcp-server/src/analytics-settings.ts` depends only on `packages/mcp-server/src/env-flag.ts`.
- Anchor files depend on `@​substrate/ledger` for Merkle, memo, RPC, and signer-set functions, and on `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/checkpoint-verify.ts`, `packages/mcp-server/src/evm-anchor.ts`, `packages/mcp-server/src/reanchor-plan.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/timescale-ledger.ts`, `packages/mcp-server/src/planes/plane-kit.ts`, and `packages/mcp-server/src/fabric-outbox.ts`.
- `packages/mcp-server/src/actions-queue-watch-run.ts` wires `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/index-store.ts`, and `packages/mcp-server/src/loop-actions-queue-watch.ts` using `SQL` from `bun`; `packages/mcp-server/src/anchor-run.ts` wires `packages/mcp-server/src/anchor.ts`, `packages/mcp-server/src/evm-anchor.ts`, `packages/mcp-server/src/service.ts`, and `packages/mcp-server/src/planes/nats.ts`.

## Review notes

- When routes or tools are added, check `ROUTE_CLASSES`, `TOOL_CLASSES`, and the special cases in `routeClass` in `packages/mcp-server/src/admission.ts`, since unlisted names silently receive `read`; check `POST /steering/sessions` and the templated insights route explicitly.
- When bucket logic changes, check `BUDGET_SCRIPT` and `bucketStep` together in `packages/mcp-server/src/admission.ts`, including `bucketTtlMs`, retry calculation, malformed-reply handling in `parseReply`, and the breaker branch in `Admission.admit`.
- When lease payload fields change, check `foldLease`, `writerVerdict`, and `violationPayload` in `packages/mcp-server/src/aggregate-lease.ts` together, since the fold reads `action` and `ttl_s` directly from `payload`.
- When anchor reads change, check the deadline wrappers, trusted-signer checks, and incomplete-read paths in `packages/mcp-server/src/anchor-divergence.ts`, `packages/mcp-server/src/anchor-provenance.ts`, and `packages/mcp-server/src/anchor-verify-deps.ts`, especially `readReanchorNotes` paging, `followReanchor`, and `settleSignerGap`.
- When entry-point flags or exit codes change, check argument parsing and shutdown handling in `packages/mcp-server/src/actions-queue-watch-run.ts`, `packages/mcp-server/src/anchor-run.ts`, and `packages/mcp-server/src/anchor-gap-plan-run.ts`.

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

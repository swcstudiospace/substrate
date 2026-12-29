<!-- openwiki:v1 {"module":"packages/mcp-server/src/anda (1/2)","sourcesHash":"58e21942b8168bcf2491d128586da333354de88fa96a7a43a53d65c7343e1aba","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/anda/anchor-mirror.ts","packages/mcp-server/src/anda/decision-events.ts","packages/mcp-server/src/anda/formation.ts","packages/mcp-server/src/anda/fsm.ts","packages/mcp-server/src/anda/governance.ts","packages/mcp-server/src/anda/graph-cognition.ts","packages/mcp-server/src/anda/ledger-decision.ts","packages/mcp-server/src/anda/ledger-submit.ts","packages/mcp-server/src/anda/port.ts","packages/mcp-server/src/anda/recall-compose.ts","packages/mcp-server/src/anda/recall-summary.ts","packages/mcp-server/src/anda/reliability.ts"]} -->
# packages/mcp-server/src/anda (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module integrates substrate surfaces with the Anda Cognitive Nexus for memory formation, recall, settlement, governance, and devnet decision ledgering.

## Interface

- `packages/mcp-server/src/anda/port.ts` exports `NexusPort`, `NexusResult`, closed `NEXUS_REASONS` and `SETTLEMENT_SCOPES`, observation/recall/revise/forget/attention types, `SHARED_SPACE`, and `spaceForSurface(surface)`. Other files in this set import these types and `spaceForSurface`; external implementers are not shown.
- `packages/mcp-server/src/anda/formation.ts` exports `createFormationOutbox`, `FormationOutbox`, `formationKey`, `decideSleepScope`, `runSleepBridge`, `settlementEvent`, and `renderBriefSection`. `packages/mcp-server/src/anda/anchor-mirror.ts` exports `anchorFormationMemory`, producing a `FormationMemory` for the outbox.
- `packages/mcp-server/src/anda/fsm.ts` exports `NEXUS_STATES`, `NEXUS_EVENTS`, `NEXUS_TRANSITIONS`, `transitionNexus`, `isServing`, `OPERATION_STATES`, `OPERATION_EVENTS`, `OPERATION_TRANSITIONS`, `transitionOperation`, `retryDelayMs`, and `fsmTransitionJournalPath`. `ledger-decision.ts` and `recall-compose.ts` call `transitionOperation`.
- `packages/mcp-server/src/anda/ledger-decision.ts` exports `decisionKey` and `decideAndLedger(input, deps)`. `packages/mcp-server/src/anda/ledger-submit.ts` exports `parseSubmitMode`, `makeDecisionSubmitter`, mode constants, and error classes for injection as `LedgerDeps.submit`. `packages/mcp-server/src/anda/decision-events.ts` exports `decisionEnvelope`, subject constants, and `DECISION_FAILURE_REASONS`.
- `packages/mcp-server/src/anda/governance.ts` exports `planSupersession`, `applySupersessionPlan`, `capsuleLeaf`, `capsuleHourRoot`, `capsuleAnchorRecord`, `skillCandidates`, `teachableObserveInput`, and `commitmentObserveInput`. `packages/mcp-server/src/anda/graph-cognition.ts` exports `docJoinKey`, `docObserveInputs`, `graphEventObserve`, `attentionDirectives`, `steeringObserveInput`, `recallQueryForDirective`, and `summarizeDirectiveOutcomes`.
- `packages/mcp-server/src/anda/recall-compose.ts` exports `composeRecall`, `recallCacheKey`, `normalizeText`, and staleness/deadline constants. `packages/mcp-server/src/anda/reliability.ts` exports `createProbeCache`, `probeFirst`, `reconcilePairs`, `scoreParity`, and `chaosVerdict`. `packages/mcp-server/src/anda/recall-summary.ts` exports `summarizeRecallRuns` and `summarizeDecisions`.

## Contracts

- `spaceForSurface` returns `sub-<​surface>` only for strings matching `/^[a-z0-9][a-z0-9-]{0,63}$/`; other values return `null`, and dependent mappers return `null` or `[]` rather than substituting another space.
- `FormationOutbox.enqueue` validates shape, id/text lengths, and surface; returns `invalid`, `refused-gate` when `accepted` is false, `replayed` for identical id/text/surface, `key-conflict` for differing text or surface, and `full` at 256 queued entries. `drain` processes a FIFO snapshot, removes entries only after `observe` returns `ok: true`, increments attempts otherwise, and dead-letters at 5 attempts. The exported `FormationOutbox` interface shows `drain(port, {max})`; the implementation also accepts an optional `gate`.
- `decideSleepScope` returns `full` at 168 formed or at 24 hours with `hasFormed`, `quick` at 42, `daydream` at 21, otherwise `null`; non-finite or negative inputs return `null`. `renderBriefSection` caps lines and characters, drops non-string or blank hits, and returns `[]` when no hit survives its token budget.
- `transitionNexus` and `transitionOperation` return `{state, accepted: false}` unchanged for unlisted state/event pairs. Operation terminal states accept no events.
- `decideAndLedger` runs `assertDevnetRpcUrl` before dependency calls, validates score/threshold in `0..1` and payload length `1..4000`, returns `replayed` from `seen`, records below-threshold decisions with null memo/txRef, and distinguishes `ledgered`, `ledger-failed`, `ledger-unknown`, and `error`. Concurrent calls with the same computed key share one in-flight promise. `decisionEnvelope` returns `null` for `below-threshold` and `replayed`, verifies ledgered outcomes by memo, error, payer signature, and signer, and maps other outcomes to closed failure reasons.
- `capsuleLeaf`, `capsuleHourRoot`, and `capsuleAnchorRecord` throw `TypeError` or `RangeError` on specified invalid arguments; most other planners skip invalid rows or return `null`/`[]`. `planSupersession` emits only dry-run forgets; `applySupersessionPlan` uses `dryRun: false` only with `confirmForget: true`.
- `composeRecall` returns `error` with no source calls for a blank query, merges duplicates by normalized text in `anda`, `index`, `hindsight`, `lightrag` order, applies stale score factor `0.5`, and serves stale cache only on total failure. `probeFirst` returns `known: null` for failures rather than `false`.

## Connections

- Domain files depend on `packages/mcp-server/src/anda/port.ts` for `NexusPort` calls including `observe`, `recall`, `maintain`, `revise`, `forget`, and `probe`.
- `ledger-decision.ts`, `governance.ts`, `ledger-submit.ts`, and `decision-events.ts` depend on `@​substrate/ledger` for `assertDevnetRpcUrl`, `domainDigestHex`, Merkle/hour helpers, Solana argv builders, and `TransactionMemo`.
- `fsm.ts` uses `node:fs`; `governance.ts`, `graph-cognition.ts`, and `recall-compose.ts` use `node:crypto`. `recall-summary.ts` imports row types from `packages/mcp-server/src/greptime.ts`.

## Review notes

- Check `transitionNexus` closely: on an accepted transition to a different state it calls `appendFileSync(fsmTransitionJournalPath(), ...)` and swallows write errors, so state-machine changes also change filesystem behaviour and environment-path handling.
- Preserve closed vocabularies, source order, deterministic sorting, caps, and idempotency-key inputs; several results are switched on by callers.
- When changing ledger paths, verify the devnet gate remains first, unknown submit outcomes are not treated as ordinary failures, and `record` failures after submit retain `txRef` where the code does so.
- When changing recall, test fresh/stale cache boundaries, per-plane deadlines, skipped stores, stale-lag precedence, and the special handling that keeps `not-configured` from always degrading state.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/anda-attention.ts`
- `packages/mcp-server/src/anda-docs.ts`
- `packages/mcp-server/src/anda-playbook.ts`
- `packages/mcp-server/src/anda-sleep.ts`
- `packages/mcp-server/src/anda-write-journal.ts`
- `packages/mcp-server/src/brief.ts`
- `packages/mcp-server/src/canary-golden-ports.ts`
- `packages/mcp-server/src/canary-golden-set.ts`
- `packages/mcp-server/src/canary-golden.ts`
- `packages/mcp-server/src/canary-parity.ts`
- `packages/mcp-server/src/cognition-runtime.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/forget.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/claims.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/mirror.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/testkit.ts`
- `packages/mcp-server/src/dataplane/features/recall/decisions.ts`
- `packages/mcp-server/src/dataplane/features/recall/nexus.ts`
- `packages/mcp-server/src/dataplane/features/recall/shared.ts`
- `packages/mcp-server/src/dataplane/server/recall-ports.ts`

## Files

- `packages/mcp-server/src/anda/anchor-mirror.ts`
- `packages/mcp-server/src/anda/decision-events.ts`
- `packages/mcp-server/src/anda/formation.ts`
- `packages/mcp-server/src/anda/fsm.ts`
- `packages/mcp-server/src/anda/governance.ts`
- `packages/mcp-server/src/anda/graph-cognition.ts`
- `packages/mcp-server/src/anda/ledger-decision.ts`
- `packages/mcp-server/src/anda/ledger-submit.ts`
- `packages/mcp-server/src/anda/port.ts`
- `packages/mcp-server/src/anda/recall-compose.ts`
- `packages/mcp-server/src/anda/recall-summary.ts`
- `packages/mcp-server/src/anda/reliability.ts`

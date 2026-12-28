<!-- openwiki:v1 {"module":"packages/mcp-server/src/anda (1/2)","sourcesHash":"2b4ee5589148ecf87fd680d19af077769bd2298f9f83c08434ce17e9e36e80c4","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/anda/anchor-mirror.ts","packages/mcp-server/src/anda/decision-events.ts","packages/mcp-server/src/anda/formation.ts","packages/mcp-server/src/anda/fsm.ts","packages/mcp-server/src/anda/governance.ts","packages/mcp-server/src/anda/graph-cognition.ts","packages/mcp-server/src/anda/ledger-decision.ts","packages/mcp-server/src/anda/ledger-submit.ts","packages/mcp-server/src/anda/port.ts","packages/mcp-server/src/anda/recall-compose.ts","packages/mcp-server/src/anda/recall-summary.ts","packages/mcp-server/src/anda/reliability.ts"]} -->
# packages/mcp-server/src/anda (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the Anda Cognitive Nexus integration: domain port, formation queue, recall composition, decision ledgering, governance planners, and reliability scoring.

## Interface

- `packages/mcp-server/src/anda/port.ts` exports `NexusPort`, `NexusResult`, `NEXUS_REASONS`, `SETTLEMENT_SCOPES`, `ATTENTION_KINDS`, `SHARED_SPACE`, and `spaceForSurface(surface)`, which returns `` `sub-${surface}` `` for `/^[a-z0-9][a-z0-9-]{0,63}$/` or `null`.
- `packages/mcp-server/src/anda/formation.ts` exports `createFormationOutbox`, `FORMATION_CAPACITY`, `FORMATION_MAX_ATTEMPTS`, `decideSleepScope`, `runSleepBridge`, `settlementEvent`, and `renderBriefSection`. `FormationOutbox.drain` calls `port.observe`; `runSleepBridge` calls `port.maintain`.
- `packages/mcp-server/src/anda/anchor-mirror.ts` exports `anchorFormationMemory(event)`, returning a `FormationMemory` or `null`; no caller is shown in the given files.
- `packages/mcp-server/src/anda/fsm.ts` exports `NEXUS_STATES`, `NEXUS_EVENTS`, `NEXUS_TRANSITIONS`, `transitionNexus`, `isServing`, `OPERATION_STATES`, `OPERATION_EVENTS`, `OPERATION_TRANSITIONS`, `transitionOperation`, `retryDelayMs`, `ANDA_FSM_TRANSITION_FALLBACK_PATH`, and `fsmTransitionJournalPath`. `ledger-decision.ts` and `recall-compose.ts` call `transitionOperation`.
- `packages/mcp-server/src/anda/ledger-decision.ts` exports `DECISION_STATES`, `decisionKey`, and `decideAndLedger(input, deps)` using injected `LedgerDeps.seen/submit/record/now`. `packages/mcp-server/src/anda/ledger-submit.ts` exports `parseSubmitMode`, `makeDecisionSubmitter`, `DECISION_MEMO_RE`, `SUBMIT_MODES`, and error classes `SubmitTimeoutError`, `SubmitUnknownError`, `SubmitConfigError`. `packages/mcp-server/src/anda/decision-events.ts` exports `DECISION_LEDGERED_SUBJECT`, `DECISION_FAILED_SUBJECT`, `DECISION_FAILURE_REASONS`, and `decisionEnvelope(outcome, readBack)`.
- `packages/mcp-server/src/anda/governance.ts` exports `planSupersession`, `applySupersessionPlan`, `capsuleLeaf`, `capsuleHourRoot`, `capsuleAnchorRecord`, `skillCandidates`, `teachableObserveInput`, and `commitmentObserveInput`; `applySupersessionPlan` calls `port.revise` and `port.forget`.
- `packages/mcp-server/src/anda/graph-cognition.ts` exports `docJoinKey`, `docObserveInputs`, `graphEventObserve`, `attentionDirectives`, `STEERING_STATES`, `steeringObserveInput`, `recallQueryForDirective`, and `summarizeDirectiveOutcomes`.
- `packages/mcp-server/src/anda/recall-compose.ts` exports `composeRecall`, `recallCacheKey`, `normalizeText`, `RECALL_STALE_LAG_MS`, `RECALL_STALE_SCORE_FACTOR`, and `RECALL_DEFAULT_PLANE_DEADLINES_MS`. `packages/mcp-server/src/anda/recall-summary.ts` exports `summarizeRecallRuns` and `summarizeDecisions`. `packages/mcp-server/src/anda/reliability.ts` exports `createProbeCache`, `probeFirst`, `RECONCILE_PAIRS`, `RECONCILE_STATES`, `reconcilePairs`, `PARITY_STORES`, `scoreParity`, `CHAOS_VERDICTS`, and `chaosVerdict`.

## Contracts

- `FormationOutbox.enqueue` returns `invalid` for malformed memories, `refused-gate` when `accepted` is false, `key-conflict` for same id with different text or surface, `replayed` for identical re-enqueue, and `full` at 256 queued entries. `drain` removes entries on `observe` success, increments `attempts` on failure, dead-letters at 5 attempts, and returns counts without throwing in the shown code paths.
- `decideAndLedger` checks `assertDevnetRpcUrl` first, then validates score/threshold in `0..1` and payload length `1..4000`. A prior `seen` hit returns `replayed` without `submit`; below threshold records with `txRef: null`; unknown submit errors settle `ledger-unknown`; simultaneous same-key calls share one entry in `inFlight`.
- `capsuleLeaf`, `capsuleHourRoot`, and `capsuleAnchorRecord` throw `TypeError` for invalid space/digest/bytes/time arguments; `capsuleHourRoot` throws `RangeError` over 100,000 leaves. `makeDecisionSubmitter` throws at construction for non-devnet URLs, invalid `timeoutMs`, or missing signer values in `enforce` mode.
- `transitionNexus` appends one JSON line per actual state change via `appendFileSync`, catching journal errors; both FSM reducers return `{state, accepted: false}` and leave state unchanged for unlisted transitions.

## Connections

- Most files depend on `spaceForSurface` and types from `packages/mcp-server/src/anda/port.ts`; `anchor-mirror.ts` depends on `FormationMemory` from `packages/mcp-server/src/anda/formation.ts`; `decision-events.ts` depends on `DecisionOutcome` from `packages/mcp-server/src/anda/ledger-decision.ts` and `TransactionMemo` from `@​substrate/ledger`.
- External code dependencies shown: `@​substrate/ledger`, `node:crypto`, `node:fs`, and row types from `packages/mcp-server/src/greptime.ts` in `recall-summary.ts`.

## Review notes

- Check any change to closed vocabularies, caps, id formats, and `spaceForSurface` null handling together across all callers, since planners return `null` or `[]` instead of using a fallback space.
- Check `transitionNexus` file I/O, `recall-compose.ts` deadline/stale/cache branches, and `ledger-decision.ts` in-flight sharing when changing shared state handling.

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
- `packages/mcp-server/src/episode-consolidation.ts`
- `packages/mcp-server/src/fabric/types.ts`
- `packages/mcp-server/src/golden-recall-eval.ts`
- `packages/mcp-server/src/greptime-recall.ts`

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

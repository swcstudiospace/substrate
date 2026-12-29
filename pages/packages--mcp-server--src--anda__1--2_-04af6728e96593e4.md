<!-- openwiki:v1 {"module":"packages/mcp-server/src/anda (1/2)","sourcesHash":"21e202e4de47067a9941fcd3fe4ec10654a76be6793a94c5905c8872d150f4e7","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/anda/anchor-mirror.ts","packages/mcp-server/src/anda/decision-events.ts","packages/mcp-server/src/anda/formation.ts","packages/mcp-server/src/anda/fsm.ts","packages/mcp-server/src/anda/governance.ts","packages/mcp-server/src/anda/graph-cognition.ts","packages/mcp-server/src/anda/ledger-decision.ts","packages/mcp-server/src/anda/ledger-submit.ts","packages/mcp-server/src/anda/port.ts","packages/mcp-server/src/anda/recall-compose.ts","packages/mcp-server/src/anda/recall-summary.ts","packages/mcp-server/src/anda/reliability.ts"]} -->
# packages/mcp-server/src/anda (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the Anda Cognitive Nexus integration, including memory formation, recall composition, decision ledgering, governance planning, and reliability reporting.

## Interface

- `packages/mcp-server/src/anda/port.ts` exports `NexusPort`, `NexusResult`, `ObserveInput`, `RecallOutput`, related input/output types, `NEXUS_REASONS`, `SHARED_SPACE`, and `spaceForSurface(surface)`, which returns `` `sub-${surface}` `` for matching surface names and `null` otherwise. It is consumed throughout the other files shown.
- `packages/mcp-server/src/anda/formation.ts` exports `createFormationOutbox()` returning `FormationOutbox` with `enqueue`, `drain`, `deadLetters`, `pending`, and `size`, plus `decideSleepScope`, `runSleepBridge`, `settlementEvent`, and `renderBriefSection`. `packages/mcp-server/src/anda/anchor-mirror.ts` exports `anchorFormationMemory(event)`, which builds a `FormationMemory` for `enqueue`.
- `packages/mcp-server/src/anda/fsm.ts` exports `NEXUS_STATES`, `NEXUS_EVENTS`, `NEXUS_TRANSITIONS`, `transitionNexus`, `isServing`, `OPERATION_STATES`, `OPERATION_EVENTS`, `OPERATION_TRANSITIONS`, `transitionOperation`, `retryDelayMs`, `ANDA_FSM_TRANSITION_FALLBACK_PATH`, and `fsmTransitionJournalPath`.
- `packages/mcp-server/src/anda/ledger-decision.ts` exports `decisionKey` and `decideAndLedger(input, deps)`. `packages/mcp-server/src/anda/decision-events.ts` exports subject constants, `DECISION_FAILURE_REASONS`, and `decisionEnvelope(outcome, readBack)`. `packages/mcp-server/src/anda/ledger-submit.ts` exports `parseSubmitMode`, `makeDecisionSubmitter`, `DECISION_MEMO_RE`, and error classes `SubmitTimeoutError`, `SubmitUnknownError`, and `SubmitConfigError`.
- `packages/mcp-server/src/anda/governance.ts` exports `planSupersession`, `applySupersessionPlan`, `capsuleLeaf`, `capsuleHourRoot`, `capsuleAnchorRecord`, `skillCandidates`, `teachableObserveInput`, and `commitmentObserveInput`. `packages/mcp-server/src/anda/graph-cognition.ts` exports `docJoinKey`, `docObserveInputs`, `graphEventObserve`, `attentionDirectives`, `STEERING_STATES`, `steeringObserveInput`, `recallQueryForDirective`, and `summarizeDirectiveOutcomes`.
- `packages/mcp-server/src/anda/recall-compose.ts` exports `composeRecall`, `recallCacheKey`, `normalizeText`, and recall-related constants and types. `packages/mcp-server/src/anda/recall-summary.ts` exports `summarizeRecallRuns` and `summarizeDecisions`. `packages/mcp-server/src/anda/reliability.ts` exports `createProbeCache`, `probeFirst`, `reconcilePairs`, `scoreParity`, and `chaosVerdict`.

## Contracts

- In `packages/mcp-server/src/anda/formation.ts`, `enqueue` returns `invalid` for malformed memories, `refused-gate` when `accepted` is false, `key-conflict` for a reused id with different text or surface, `replayed` for an identical reuse, and `full` at 256 queued entries. `drain` sends only the initial FIFO snapshot, removes entries on `answer.ok === true`, increments `attempts` otherwise, and moves entries to dead letters at 5 attempts.
- In `packages/mcp-server/src/anda/ledger-decision.ts`, `decideAndLedger` first calls `assertDevnetRpcUrl`, then validates score, threshold, and payload length, checks `seen` before submitting, and shares one in-flight promise per idempotency key. A throwing `seen` returns `error`; an unknown submit error returns `ledger-unknown`; a `record` failure after a successful submit returns `ledgered` with `reason: "link_persist_failed"`.
- In `packages/mcp-server/src/anda/decision-events.ts`, `decisionEnvelope` returns `null` for `below-threshold` and `replayed` outcomes and for specified internal `error` reasons. For `ledgered`, it compares memo text, `err === null`, `payerSigned`, and payer against `readBack.signer`; mismatches produce `read-back-mismatch`, and lookup or read failures produce `read-back-unreadable`.
- In `packages/mcp-server/src/anda/ledger-submit.ts`, construction calls `assertDevnetRpcUrl`; `off` and `shadow` return functions that throw without invoking the runner. In `enforce`, construction requires non-null `keypairPath` and `pubkey`, the signer check is memoized per submitter, memo input must match `DECISION_MEMO_RE`, and deadline expiry rejects with `SubmitUnknownError`.
- In `packages/mcp-server/src/anda/governance.ts` and `packages/mcp-server/src/anda/graph-cognition.ts`, most mappers return `null` or `[]` for invalid input or when `spaceForSurface` returns `null`. Capsule builders are different: `capsuleLeaf`, `capsuleHourRoot`, and `capsuleAnchorRecord` throw `TypeError` or `RangeError` on invalid arguments or excessive leaf counts.
- In `packages/mcp-server/src/anda/recall-compose.ts`, `composeRecall` merges hits by SHA-256 of normalized text in fixed source order, multiplies stale-plane scores by `0.5`, sorts by score then concept, text, and source, and serves stale cache only when total failure occurs with a stale entry present. In `packages/mcp-server/src/anda/reliability.ts`, `probeFirst` caches only definitive `ok` probe answers; a failed or malformed probe returns `{ known: null, source: "unknown" }`.

## Connections

- `packages/mcp-server/src/anda/anchor-mirror.ts` depends on the `FormationMemory` type from `packages/mcp-server/src/anda/formation.ts`.
- `packages/mcp-server/src/anda/formation.ts`, `packages/mcp-server/src/anda/governance.ts`, `packages/mcp-server/src/anda/graph-cognition.ts`, `packages/mcp-server/src/anda/recall-compose.ts`, and `packages/mcp-server/src/anda/reliability.ts` depend on types and `spaceForSurface` from `packages/mcp-server/src/anda/port.ts`; the first three also construct `ObserveInput` values for `NexusPort`.
- `packages/mcp-server/src/anda/ledger-decision.ts` and `packages/mcp-server/src/anda/recall-compose.ts` use `transitionOperation` from `packages/mcp-server/src/anda/fsm.ts`. `packages/mcp-server/src/anda/decision-events.ts` depends on `DecisionOutcome` from `packages/mcp-server/src/anda/ledger-decision.ts` and `TransactionMemo` from `@​substrate/ledger`.
- `packages/mcp-server/src/anda/ledger-decision.ts`, `packages/mcp-server/src/anda/ledger-submit.ts`, and `packages/mcp-server/src/anda/governance.ts` use functions from `@​substrate/ledger`. `packages/mcp-server/src/anda/fsm.ts` imports `appendFileSync` from `node:fs`; `packages/mcp-server/src/anda/governance.ts`, `packages/mcp-server/src/anda/graph-cognition.ts`, and `packages/mcp-server/src/anda/recall-compose.ts` import `createHash` from `node:crypto`.
- `packages/mcp-server/src/anda/recall-summary.ts` depends on row types from `packages/mcp-server/src/greptime.ts`.

## Review notes

- Check `packages/mcp-server/src/anda/fsm.ts` closely: despite the surrounding vocabulary, `transitionNexus` calls `appendFileSync(fsmTransitionJournalPath(), ...)` when the state changes, catches and discards journal errors, and reads `SUBSTRATE_ANDA_FSM_TRANSITION_PATH` via `fsmTransitionJournalPath`.
- In `packages/mcp-server/src/anda/formation.ts`, the implementation's `drain` accepts an optional `gate` callback, but the exported `FormationOutbox` interface shown declares only `{ max: number }`. Verify callers and type compatibility when changing either side.
- In `packages/mcp-server/src/anda/ledger-decision.ts`, changing reason strings affects `packages/mcp-server/src/anda/decision-events.ts`, which branches on `seen_failed`, `link_persist_failed`, `decision-failed`, and `missing-observe-receipt`. In `packages/mcp-server/src/anda/ledger-submit.ts`, changing the memo format requires updating both `DECISION_MEMO_RE` and the memo constructed as `` `anda:v1:${payloadDigest}` ``.
- In `packages/mcp-server/src/anda/recall-compose.ts`, verify deadline, stale-lag, and cache-age edge cases together, since `planeResults`, `degradedReasons`, `state`, and cache write-back are computed from the same settled-source results.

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

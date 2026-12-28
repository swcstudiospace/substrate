<!-- openwiki:v1 {"module":"packages/mcp-server/src (28/50)","sourcesHash":"5a28c1c642b595a6228dbe4588c5c95735860c29ca2a96a2966616d5d4f262ae","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/loop-conformance.ts","packages/mcp-server/src/loop-contract-registry.ts","packages/mcp-server/src/loop-contract-seed.ts","packages/mcp-server/src/loop-corpus.ts","packages/mcp-server/src/loop-dependencies.ts","packages/mcp-server/src/loop-dr.ts","packages/mcp-server/src/loop-event-order-wire.ts","packages/mcp-server/src/loop-event-order.ts","packages/mcp-server/src/loop-event.ts","packages/mcp-server/src/loop-fanout-wire.ts","packages/mcp-server/src/loop-fanout.ts"]} -->
# packages/mcp-server/src (28/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements the GSPL loop contract registry, FSM conformance evaluation, cross-project graph corpus, cross-loop dependencies, transition-event parsing, ordering and fanout, and disaster-rehearsal predicates.

## Interface

- `packages/mcp-server/src/loop-contract-registry.ts`: exports `LOOP_CONTRACT_ID`, `CONTRACT_ARTEFACT_KINDS`, `ContractRegistryError`, `ContractRegistry` (`registerContractVersion`, `pinTableVersion`, `registerCorpus`, `corpus`/`corpora`, `putGuard`, `putMapping`, `listVersions`, `getPin`, `snapshot`), `InMemoryContractRegistryDriver`, `PostgresContractRegistryDriver`, `contractArtefactDigest`, `publisherDigest`, `canonicalContractJson`, and row/input/record types. `ContractRegistry` calls the injected `ContractRegistryDriver` and optional emitter.
- `packages/mcp-server/src/loop-conformance.ts`: exports `CONFORMANCE_SUBMIT_ACTION`, `CONFORMANCE_VERDICT_ACTION`, `ConformanceError`, `parseFsmTable`, `parseCorpus`, `evaluateTable`, `InMemoryConformanceDriver`, `PostgresConformanceDriver`, `LoopConformance` (`submitTable`, `submission`/`submissions`, `evaluate`, `verdicts`, `verdictCountsBySubmitter`), and submission/verdict/filter types. `LoopConformance` calls the driver, an optional `CorpusLoader`, and an optional emitter.
- `packages/mcp-server/src/loop-contract-seed.ts`: exports `SUBSTRATE_PROJECT`, `SUBSTRATE_TABLES`, `phaseStatesArtefact`, `guardCatalogueArtefact`, `transitionEnvelopeArtefact`, `guardSpec`, `seedLoopContractV1`, which calls `ContractRegistry` methods.
- `packages/mcp-server/src/loop-corpus.ts`: exports `MAX_TEMPLATE_DISTANCE`, `CORPUS_SCAN_CAP`, `CORPUS_ROLLUP_SCAN_CAP`, `UNATTRIBUTED_PROJECT`, `projectOf`, `levelWaves`, `waveSignature`, `signatureWidths`, `widthDistance`, `summariseGraph`, `LoopCorpus` (`window`, `graphs`, `similar`, `history`), `PostgresCorpusDriver`, `InMemoryCorpusDriver`, `rollupInputFor`, `scanRollupInputs`.
- `packages/mcp-server/src/loop-dependencies.ts`: exports `DEPENDENCY_ACTION`, `DEPENDENCY_SESSION`, `DEPENDENCY_WINDOW`, `dependencyModeFromEnv`, `dependencyKey`, `parseDependency`, `foldDependencies`, `wouldCycle`, `evaluateDependencies`, `targetsOf`, and dependency/status types. No caller is shown in the given source.
- `packages/mcp-server/src/loop-dr.ts`: exports `DR_REHEARSAL_STEPS`, `drRehearsalPlan`, `computeRto`, `computeRpo`, `restoreVerify`, `knownRowVerify`, `hindsightRebuildCheck`, `canonicalCheckpointText`, `canonicalDigest`, `ledgerContinuityVerify`.
- `packages/mcp-server/src/loop-event.ts`: exports `CORRELATION_ID_PATTERN`, `LOOP_TRANSITION_ACTION`, `LOOP_TRANSITION_SCHEMA_VERSION`, `LOOP_PHASES`, `LOOP_TRANSITION_REFUSAL_CODES`, `LoopTransitionSchema`, `parseLoopTransition`, and result/refusal types.
- `packages/mcp-server/src/loop-event-order.ts`: exports `DEFAULT_WINDOW_SIZE`, `createEventOrderer`, and orderer/result/options types. `packages/mcp-server/src/loop-event-order-wire.ts` exports `LOOP_EVENTORDER_ENV`, `isLoopEventOrderEnabled`, `orderEventsGated`, which calls `createEventOrderer`.
- `packages/mcp-server/src/loop-fanout.ts`: exports `fanoutTransition` and writer/report types. `packages/mcp-server/src/loop-fanout-wire.ts` exports `isLoopFanoutEnabled`, `loopFanoutStubWriters`, `emitWithLoopFanout`, which calls the caller-supplied `emit` then `fanoutTransition` and `parseLoopTransition`.

## Contracts

- Registry and conformance facades throw typed errors (`ContractRegistryError.rule`, `ConformanceError.rule`); callers can branch on `bad_request`, `digest_mismatch`, `not_found`, `redaction_refused`, `io`, plus registry-only `unknown_contract` and `major_not_admitted`. Postgres drivers wrap query failures as `io` with `cause`.
- `ContractRegistry.registerContractVersion` returns an existing version unchanged, refuses a non-forward version, requires `admission.admitted_by` for a new major, and records `auto:minor` otherwise. `pinTableVersion`, `registerCorpus`, `submitTable`, and `evaluate` recompute digests (`contractArtefactDigest`, `publisherDigest`) and refuse mismatch before storing. Existing guard, corpus, or mapping entries with different digest/spec/target are refused; identical re-registration returns the stored row. Table pins are the exception: `upsertPin` replaces the pin.
- `parseFsmTable` and `parseCorpus` throw `bad_request` for non-object bodies, empty names, non-integer versions, empty lifecycles/targets, malformed transitions/walks, non-64-lowercase-hex digests, and legal walks without `finalState` or illegal walks without `rejectionAtStep`. Transition `recorded` defaults to `true`; `requiresAnswerId` is retained only when `true`.
- `evaluateTable` indexes transitions by `` `${from} ${event}` ``, so a later duplicate key overwrites an earlier one. `recorded: false` steps do not move state; a step without `to` uses a single-target transition; `requiresAnswerId` transitions fail without `answerId`; illegal walks pass only when the step at `rejectionAtStep` does not apply (or is `recorded: false`), and fail if a prefix step fails or the walk ends early.
- Drivers copy rows on insert and read (`structuredClone` for nested bodies/specs/failures where shown). Inserts use `ON CONFLICT DO NOTHING` in Postgres or an existing-key check in memory and report `false` when nothing was inserted. `countVerdictsBySubmitter` in both conformance drivers counts each submission once by latest verdict (`evaluated_at`, then `verdict_id`) and skips missing/empty `submitted_by`.
- `levelWaves` ignores `loopback` edges, flips `blocks` edges, treats other kinds as `from` waits on `to`, ignores unknown/self edges, and bounds relaxation to node-count passes. `widthDistance` returns `null` for different wave counts; `similar` includes only distance `<​= MAX_TEMPLATE_DISTANCE`. `history` always returns `nodeKinds: {}` and `node_kinds_recorded: false` in the given code.
- `parseDependency` validates graph/node patterns and returns `{ok:false, problem}` instead of throwing. `foldDependencies` skips non-`DEPENDENCY_ACTION` and malformed rows, deletes on `removed: true`, and keeps the first standing declaration for a key. `wouldCycle` returns `true` for self-dependency or a loop-level path back to `graph_id`. `evaluateDependencies` reports `met` only for `completed` targets (or a finished loop with at least one `completed`); `held` is true if any evaluated dependency is not `met`.
- `drRehearsalPlan` throws when `rtoTargetMs` is below the summed step budgets or `rpoTarget <​ 0`. `computeRto` throws on any failed sample or total over target; `computeRpo` throws on negative distance or distance over target. `restoreVerify` reports both missing/mismatched manifest tables and extra restored tables.
- `parseLoopTransition` returns `{type:"refused"}` rather than throwing for non-object input, invalid `source`, wrong `action`, unknown major `schema_version`, or Zod failures. Undeclared source defaults to `inferred`; explicit argument overrides `raw.source`.
- `createEventOrderer` throws `RangeError` for non-integer/negative `windowSize`, `startSeq`, or event `seq`. Already-applied or already-buffered seqs are no-ops; seqs more than `windowSize` ahead are dead-lettered and not retained; `flush` dead-letters remaining buffered seqs sorted and does not advance `nextExpected`.
- `orderEventsGated` returns input order unchanged when the flag is off, and on any orderer throw returns the input with `deadLettered: []` and only the error class name in `error`. `fanoutTransition` calls each writer once in order, awaits it, and records failures by error class name only; `emitWithLoopFanout` always returns the primary `emit` result and logs fanout failures by name when a `log` callback is supplied.

## Connections

- `packages/mcp-server/src/loop-conformance.ts` imports Bun `SQL`, `canonicalContractJson`/`contractArtefactDigest`/`publisherDigest`/`ContractCorpusRow` from `packages/mcp-server/src/loop-contract-registry.ts`, and `scanWorkbook` from `packages/mcp-server/src/loop-workbook-registry.ts`.
- `packages/mcp-server/src/loop-contract-registry.ts` imports Bun `SQL`, `sha256Digest` from `packages/mcp-server/src/blob-store.ts`, and `scanWorkbook` from `packages/mcp-server/src/loop-workbook-registry.ts`.
- `packages/mcp-server/src/loop-contract-seed.ts` imports constants from `packages/mcp-server/src/loop-event.ts`, `packages/mcp-server/src/loop-guard-registry.ts`, and `packages/mcp-server/src/loop-phase-states.ts`, plus registry helpers from `packages/mcp-server/src/loop-contract-registry.ts`.
- `packages/mcp-server/src/loop-corpus.ts` imports `frontier` from `packages/graph/src/frontier.ts`, types from `packages/mcp-server/src/loop-board.ts` and `packages/mcp-server/src/types.ts`, and `projectWithDrift`/`toFrontierGraph` from `packages/mcp-server/src/loop-graph-query.ts`; its Postgres driver queries `graph_index`, `graph_nodes`, and `graph_edges` via the injected Bun `SQL` handle.
- `packages/mcp-server/src/loop-dr.ts` imports only `createHash` from `node:crypto`. `packages/mcp-server/src/loop-event.ts` imports `zod` and `IDEMPOTENCY_KEY_PATTERN` from `packages/mcp-server/src/event.ts`. The order wire imports `envFlag` and `createEventOrderer`; the fanout wire imports `loop-event.ts` and `loop-fanout.ts`. `packages/mcp-server/src/loop-dependencies.ts` and `packages/mcp-server/src/loop-fanout.ts` have no imports in the given source.

## Review notes

- Check digest-rule changes separately: `publisherDigest` (compact `JSON.stringify` minus `digest`, insertion order) and `canonicalContractJson`/`contractArtefactDigest` (sorted keys) are used for different artefacts in `loop-contract-registry.ts` and `loop-conformance.ts`; swapping them changes acceptance.
- Check that redaction scanning (`scanWorkbook` via `assertCleanText`) still runs before driver inserts in registry/conformance writes, and that emitter payloads built in code still contain only the fields explicitly listed there.
- Check Postgres/in-memory parity for ordering, latest-verdict counting, project-filtered verdict listing, and defensive JSONB parsing (`parseJsonb`/`jsonbRecord` returning empty/`{}` on parse failure) in both registry and conformance drivers.
- Check evaluator edge cases when changing `loop-conformance.ts`: duplicate `(from,event)` keys, multi-target transitions without step `to`, `recorded: false` at an illegal walk's rejection step, and prefix failure before `rejectionAtStep`.
- Check `levelWaves` edge-kind handling and the bounded-relaxation loop, `scanRollupInputs` counting of `refused` vs `skipped`, and `history` duration derivation (first-to-last `wall_ts` per node, only when `lastAt > firstAt`) when changing `loop-corpus.ts`.
- Check fail-open boundaries: `orderEventsGated` and `emitWithLoopFanout` must still return the original result/order on disabled flag, non-transition events, and caught errors, with only error class names exposed.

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

- `packages/mcp-server/src/loop-conformance.ts`
- `packages/mcp-server/src/loop-contract-registry.ts`
- `packages/mcp-server/src/loop-contract-seed.ts`
- `packages/mcp-server/src/loop-corpus.ts`
- `packages/mcp-server/src/loop-dependencies.ts`
- `packages/mcp-server/src/loop-dr.ts`
- `packages/mcp-server/src/loop-event-order-wire.ts`
- `packages/mcp-server/src/loop-event-order.ts`
- `packages/mcp-server/src/loop-event.ts`
- `packages/mcp-server/src/loop-fanout-wire.ts`
- `packages/mcp-server/src/loop-fanout.ts`

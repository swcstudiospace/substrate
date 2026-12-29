<!-- openwiki:v1 {"module":"packages/mcp-server/src (29/51)","sourcesHash":"5a28c1c642b595a6228dbe4588c5c95735860c29ca2a96a2966616d5d4f262ae","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/loop-conformance.ts","packages/mcp-server/src/loop-contract-registry.ts","packages/mcp-server/src/loop-contract-seed.ts","packages/mcp-server/src/loop-corpus.ts","packages/mcp-server/src/loop-dependencies.ts","packages/mcp-server/src/loop-dr.ts","packages/mcp-server/src/loop-event-order-wire.ts","packages/mcp-server/src/loop-event-order.ts","packages/mcp-server/src/loop-event.ts","packages/mcp-server/src/loop-fanout-wire.ts","packages/mcp-server/src/loop-fanout.ts"]} -->
# packages/mcp-server/src (29/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements the GSPL loop-contract registry, conformance evaluation, cross-project graph corpus, and supporting loop-event ordering, fanout, dependency, and rehearsal predicates.

## Interface

- `packages/mcp-server/src/loop-contract-registry.ts` exports `ContractRegistry`, `InMemoryContractRegistryDriver`, `PostgresContractRegistryDriver`, `canonicalContractJson`, `contractArtefactDigest`, `publisherDigest`, `LOOP_CONTRACT_ID`, `LOOP_CONTRACT_REGISTER_ACTION`, `CONTRACT_ARTEFACT_KINDS`, row/input types, and `ContractRegistryError`. `packages/mcp-server/src/loop-contract-seed.ts` calls it via `seedLoopContractV1`, `phaseStatesArtefact`, `guardCatalogueArtefact`, `transitionEnvelopeArtefact`, and `guardSpec`.
- `packages/mcp-server/src/loop-conformance.ts` exports `LoopConformance`, `parseFsmTable`, `parseCorpus`, `evaluateTable`, `InMemoryConformanceDriver`, `PostgresConformanceDriver`, `CONFORMANCE_SUBMIT_ACTION`, `CONFORMANCE_VERDICT_ACTION`, row/filter types, and `ConformanceError`. No caller is shown in the given source.
- `packages/mcp-server/src/loop-corpus.ts` exports `LoopCorpus`, `PostgresCorpusDriver`, `InMemoryCorpusDriver`, `levelWaves`, `waveSignature`, `signatureWidths`, `widthDistance`, `summariseGraph`, `projectOf`, `rollupInputFor`, `scanRollupInputs`, `MAX_TEMPLATE_DISTANCE`, `CORPUS_SCAN_CAP`, `CORPUS_ROLLUP_SCAN_CAP`, and `UNATTRIBUTED_PROJECT`.
- `packages/mcp-server/src/loop-dependencies.ts` exports `parseDependency`, `foldDependencies`, `wouldCycle`, `evaluateDependencies`, `targetsOf`, `dependencyModeFromEnv`, `dependencyKey`, `DEPENDENCY_ACTION`, `DEPENDENCY_SESSION`, and `DEPENDENCY_WINDOW`.
- `packages/mcp-server/src/loop-dr.ts` exports `DR_REHEARSAL_STEPS`, `drRehearsalPlan`, `computeRto`, `computeRpo`, `restoreVerify`, `knownRowVerify`, `hindsightRebuildCheck`, `canonicalCheckpointText`, `canonicalDigest`, and `ledgerContinuityVerify`.
- `packages/mcp-server/src/loop-event.ts` exports `parseLoopTransition`, `LoopTransitionSchema`, `LOOP_TRANSITION_ACTION`, `LOOP_TRANSITION_SCHEMA_VERSION`, `LOOP_PHASES`, `CORRELATION_ID_PATTERN`, and refusal codes. `packages/mcp-server/src/loop-fanout-wire.ts` calls it in `asTransition`.
- `packages/mcp-server/src/loop-event-order.ts` exports `createEventOrderer` and `DEFAULT_WINDOW_SIZE`; `packages/mcp-server/src/loop-event-order-wire.ts` exports `orderEventsGated`, `isLoopEventOrderEnabled`, and `LOOP_EVENTORDER_ENV`, and calls `createEventOrderer`.
- `packages/mcp-server/src/loop-fanout.ts` exports `fanoutTransition`; `packages/mcp-server/src/loop-fanout-wire.ts` exports `emitWithLoopFanout`, `isLoopFanoutEnabled`, and `loopFanoutStubWriters`, and calls `fanoutTransition`.

## Contracts

- Typed refusals branch on `rule`/`code`, not prose: `ConformanceError` in `packages/mcp-server/src/loop-conformance.ts`, `ContractRegistryError` in `packages/mcp-server/src/loop-contract-registry.ts`, and `{type:"refused"}` from `parseLoopTransition` in `packages/mcp-server/src/loop-event.ts`, which returns instead of throwing for malformed input and unknown schema majors.
- Digests are enforced before storage: `publisherDigest` (insertion-order `JSON.stringify` minus `digest`) differs from `canonicalContractJson` (deep key-sorted); mismatches raise `digest_mismatch` in both registry and conformance intake, as does a pin whose `contractArtefactDigest` differs from its declared digest.
- Writes scan text with `scanWorkbook` and raise `redaction_refused` naming only rule names. Successful writes optionally emit records whose payloads contain ids, names, and digests.
- Registry versions only move forward; a new major without `admission.admitted_by` raises `major_not_admitted`, minors record `auto:minor`. Re-registering identical versions, guards, mappings, and corpora returns the existing row; changing a guard spec, mapping target, or corpus digest under the same major/version is refused. Table pins are the exception: `upsertPin` replaces.
- Conformance submission id is derived from project, table name, and digest; an existing id returns without re-emitting. `evaluateTable` is pure over the parsed table and corpus: `recorded:false` steps do not move state, a step without `to` requires a single-target transition, `requiresAnswerId` requires `answerId`, and an illegal walk passes only when its `rejectionAtStep` does not apply (or is `recorded:false`).
- Drivers clone rows on insert and read; inserts use `ON CONFLICT DO NOTHING` and return whether a row was inserted. Postgres drivers wrap failures as `io` errors and parse string jsonb defensively, defaulting malformed values to empty objects/arrays.
- `packages/mcp-server/src/loop-event-order.ts` throws `RangeError` for non-integer or negative window, start, or event seq values; already-applied or already-buffered seqs are no-ops, seqs beyond the window are dead-lettered, and `flush` dead-letters remaining buffered seqs sorted. `packages/mcp-server/src/loop-event-order-wire.ts` and `packages/mcp-server/src/loop-fanout-wire.ts` are fail-open: disabled flags return input/result untouched, and thrown errors return the original data with only the error class name.
- `packages/mcp-server/src/loop-fanout.ts` calls each writer once in order, awaits each, and always resolves; per-writer failures appear in `failed`/`results` with the error `name` only.
- `packages/mcp-server/src/loop-dependencies.ts` validates ids against regexes, folds the latest non-removed declaration per key, skips malformed rows, detects loop-level cycles in `wouldCycle`, and reports `met`/`unmet`/`dead`/`unknown` in `evaluateDependencies`; only `met` clears `held`.
- `packages/mcp-server/src/loop-dr.ts` throws plain `Error` when the RTO target is below the summed step slices, RPO is negative, any RTO step failed, or totals exceed targets; `computeRpo` also throws when the restored head is ahead of the backup head.

## Connections

- Both Postgres drivers and `packages/mcp-server/src/loop-corpus.ts` depend on Bun `SQL`; `packages/mcp-server/src/loop-contract-registry.ts` also uses `sha256Digest` from `packages/mcp-server/src/blob-store.ts`, while `packages/mcp-server/src/loop-dr.ts` uses `node:crypto`.
- `packages/mcp-server/src/loop-contract-registry.ts` and `packages/mcp-server/src/loop-conformance.ts` depend on `scanWorkbook` from `packages/mcp-server/src/loop-workbook-registry.ts`; conformance also imports registry digest helpers and `ContractCorpusRow`.
- `packages/mcp-server/src/loop-contract-seed.ts` depends on `packages/mcp-server/src/loop-event.ts`, `packages/mcp-server/src/loop-guard-registry.ts`, and `packages/mcp-server/src/loop-phase-states.ts` for live artefact content.
- `packages/mcp-server/src/loop-corpus.ts` depends on `frontier` from `packages/graph/src/frontier.ts`, `projectWithDrift`/`toFrontierGraph` from `packages/mcp-server/src/loop-graph-query.ts`, types from `packages/mcp-server/src/types.ts` and `packages/mcp-server/src/loop-board.ts`, and `LoopTransitionEvent` from `packages/mcp-server/src/loop-event.ts`.
- `packages/mcp-server/src/loop-event.ts` depends on `zod` and `IDEMPOTENCY_KEY_PATTERN` from `packages/mcp-server/src/event.ts`; `packages/mcp-server/src/loop-event-order-wire.ts` depends on `envFlag` from `packages/mcp-server/src/env-flag.ts`.

## Review notes

- Check any change to `publisherDigest` versus `canonicalContractJson` usage, digest-field exclusion, and the 64-hex validation; substituting one rule for the other changes verification outcomes.
- Check idempotency keys and emitter suppression on re-submit/re-register paths, and that pins remain the only replace-on-write artefact.
- Check evaluator edge cases: duplicate `(from,event)` transitions overwrite in the map, multi-target steps without `to`, `recorded` defaults, and illegal walks ending before the rejection step.
- Check ordering and caps: corpus and verdict sorting, `CORPUS_SCAN_CAP`/`CORPUS_ROLLUP_SCAN_CAP` reporting via `cap_reached`, latest-verdict selection ties in `countVerdictsBySubmitter`, and bounded relaxation in `levelWaves`.
- Check that fail-open wrappers and fanout still surface only error class names, never messages, and that flag parsing stays consistent between `packages/mcp-server/src/loop-event-order-wire.ts` (via `envFlag`) and `packages/mcp-server/src/loop-fanout-wire.ts` (local value table).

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

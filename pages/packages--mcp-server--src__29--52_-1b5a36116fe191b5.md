<!-- openwiki:v1 {"module":"packages/mcp-server/src (29/52)","sourcesHash":"5a28c1c642b595a6228dbe4588c5c95735860c29ca2a96a2966616d5d4f262ae","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/loop-conformance.ts","packages/mcp-server/src/loop-contract-registry.ts","packages/mcp-server/src/loop-contract-seed.ts","packages/mcp-server/src/loop-corpus.ts","packages/mcp-server/src/loop-dependencies.ts","packages/mcp-server/src/loop-dr.ts","packages/mcp-server/src/loop-event-order-wire.ts","packages/mcp-server/src/loop-event-order.ts","packages/mcp-server/src/loop-event.ts","packages/mcp-server/src/loop-fanout-wire.ts","packages/mcp-server/src/loop-fanout.ts"]} -->
# packages/mcp-server/src (29/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements the GSPL loop contract registry, FSM conformance evaluation, cross-project graph corpus reads, and loop transition parsing, ordering, and fanout.

## Interface

- `packages/mcp-server/src/loop-contract-registry.ts`: exports `LOOP_CONTRACT_ID`, `LOOP_CONTRACT_REGISTER_ACTION`, `CONTRACT_ARTEFACT_KINDS`, `ContractRegistryError`, row and driver types, `InMemoryContractRegistryDriver`, `PostgresContractRegistryDriver`, `contractArtefactDigest`, `publisherDigest`, `canonicalContractJson`, and `ContractRegistry` with `registerContractVersion`, `pinTableVersion`, `registerCorpus`, `corpus`, `corpora`, `putGuard`, `putMapping`, `listVersions`, `getPin`, and `snapshot`.
- `packages/mcp-server/src/loop-conformance.ts`: exports `CONFORMANCE_SUBMIT_ACTION`, `CONFORMANCE_VERDICT_ACTION`, `ConformanceError`, `parseFsmTable`, `parseCorpus`, `evaluateTable`, submission and verdict row types, `InMemoryConformanceDriver`, `PostgresConformanceDriver`, and `LoopConformance` with `submitTable`, `submission`, `submissions`, `evaluate`, `verdicts`, and `verdictCountsBySubmitter`.
- `packages/mcp-server/src/loop-contract-seed.ts`: exports `SUBSTRATE_PROJECT`, `SUBSTRATE_TABLES`, `phaseStatesArtefact`, `guardCatalogueArtefact`, `transitionEnvelopeArtefact`, `guardSpec`, and `seedLoopContractV1`, which calls the supplied `ContractRegistry`.
- `packages/mcp-server/src/loop-corpus.ts`: exports `MAX_TEMPLATE_DISTANCE`, `CORPUS_SCAN_CAP`, `CORPUS_ROLLUP_SCAN_CAP`, `UNATTRIBUTED_PROJECT`, `projectOf`, `levelWaves`, `waveSignature`, `signatureWidths`, `widthDistance`, `summariseGraph`, `LoopCorpus` with `window`, `graphs`, `similar`, and `history`, `PostgresCorpusDriver`, `InMemoryCorpusDriver`, `rollupInputFor`, and `scanRollupInputs`.
- `packages/mcp-server/src/loop-dependencies.ts`: exports `DEPENDENCY_ACTION`, `DEPENDENCY_SESSION`, `DEPENDENCY_WINDOW`, `dependencyModeFromEnv`, `dependencyKey`, `parseDependency`, `foldDependencies`, `wouldCycle`, `evaluateDependencies`, and `targetsOf`.
- `packages/mcp-server/src/loop-dr.ts`: exports `DR_REHEARSAL_STEPS`, `drRehearsalPlan`, `computeRto`, `computeRpo`, `restoreVerify`, `knownRowVerify`, `hindsightRebuildCheck`, `canonicalCheckpointText`, `canonicalDigest`, and `ledgerContinuityVerify`.
- `packages/mcp-server/src/loop-event.ts`: exports `CORRELATION_ID_PATTERN`, `LOOP_TRANSITION_ACTION`, `LOOP_TRANSITION_SCHEMA_VERSION`, `LOOP_PHASES`, `LOOP_TRANSITION_REFUSAL_CODES`, `LoopTransitionSchema`, and `parseLoopTransition`.
- `packages/mcp-server/src/loop-event-order.ts` and `packages/mcp-server/src/loop-event-order-wire.ts`: export `DEFAULT_WINDOW_SIZE`, `createEventOrderer`, `LOOP_EVENTORDER_ENV`, `isLoopEventOrderEnabled`, and `orderEventsGated`.
- `packages/mcp-server/src/loop-fanout.ts` and `packages/mcp-server/src/loop-fanout-wire.ts`: export `fanoutTransition`, `isLoopFanoutEnabled`, `loopFanoutStubWriters`, and `emitWithLoopFanout`.

## Contracts

- `ContractRegistry` and `LoopConformance` throw typed errors with a `rule` field; SQL drivers wrap query failures as `io`. Validation failures are `bad_request` before storage.
- `publisherDigest` hashes `JSON.stringify` of the artefact without its `digest` field, preserving key order; `canonicalContractJson` sorts object keys recursively. Pins, corpora, tables, and guards compare the recomputed digest before inserting and throw `digest_mismatch` on mismatch.
- Contract versions must move forward; a new major requires `admission.admitted_by`, while a minor records `auto:minor`. Existing guards, mappings, and corpora with different digests or targets under the same major are refused.
- Registry and conformance writes run text through `scanWorkbook`; a non-`ok` scan throws `redaction_refused` naming scan rules.
- `parseFsmTable` requires non-empty lifecycles, at least one target per transition, and a 64-character lowercase hex digest, defaulting `recorded` to `true`. `parseCorpus` requires `finalState` for legal walks and `rejectionAtStep` for illegal walks.
- `evaluateTable` treats a `recorded: false` step as no movement, requires `answerId` when the transition sets `requiresAnswerId`, requires an explicit `to` for multi-target transitions, and passes an illegal walk only when its rejection step does not apply.
- `parseLoopTransition` returns `{type: "refused"}` for non-objects, invalid fields, a mismatched `action`, or an unknown schema major; absent source declaration yields `inferred`.
- `createEventOrderer` throws `RangeError` for non-integer or negative window, start, or sequence values; already-applied or buffered sequences are no-ops; sequences beyond the window are dead-lettered; `flush` dead-letters all buffered sequences.
- `orderEventsGated` and `emitWithLoopFanout` pass input through when their environment flag is off. `fanoutTransition` catches each writer separately and records only the error class name.
- `foldDependencies` ignores rows whose `action` is not `DEPENDENCY_ACTION` or whose payload fails `parseDependency`; `evaluateDependencies` reports `held` when any evaluated status is not `met`.
- `drRehearsalPlan` throws when `rtoTargetMs` is below the summed step budgets or `rpoTarget` is negative; `computeRto` throws on failed steps or total over target; `computeRpo` throws on negative distance or distance over target.

## Connections

- Registry and conformance drivers use Bun `SQL` against `contract_*` and `conformance_*` tables; corpus drivers read `graph_index`, `graph_nodes`, and `graph_edges`.
- `packages/mcp-server/src/loop-contract-registry.ts` uses `sha256Digest` from `packages/mcp-server/src/blob-store.ts` and `scanWorkbook` from `packages/mcp-server/src/loop-workbook-registry.ts`; `packages/mcp-server/src/loop-conformance.ts` imports digest helpers and `ContractCorpusRow` from the registry.
- `packages/mcp-server/src/loop-contract-seed.ts` builds artefacts from `packages/mcp-server/src/loop-event.ts`, `packages/mcp-server/src/loop-guard-registry.ts`, and `packages/mcp-server/src/loop-phase-states.ts`.
- `packages/mcp-server/src/loop-corpus.ts` uses `frontier` from `packages/graph/src/frontier.ts`, `projectWithDrift` and `toFrontierGraph` from `packages/mcp-server/src/loop-graph-query.ts`, and graph types from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/loop-event-order-wire.ts` uses `envFlag` from `packages/mcp-server/src/env-flag.ts`; `packages/mcp-server/src/loop-fanout-wire.ts` parses transitions with `packages/mcp-server/src/loop-event.ts`. `packages/mcp-server/src/loop-dr.ts` uses `createHash` from `node:crypto`.

## Review notes

- Check that `publisherDigest` and `canonicalContractJson` are not interchanged, and that digest inputs exclude or include exactly the fields the code specifies.
- Check driver changes preserve clone-on-read and clone-on-write, conflict-returns-`false` inserts, and ordering by timestamp then id.
- Check `LoopConformance.submitTable` derives its id from project, table name, and digest, and that `evaluate` creates a new verdict id including `evaluated_at`.
- Check corpus changes preserve `loopback` exclusion, `blocks` direction reversal, the scan caps, and `cap_reached` reporting.
- Check flag parsing changes against both gated wires, since they use different value handling.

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

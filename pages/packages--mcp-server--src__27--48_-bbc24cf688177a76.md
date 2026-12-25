<!-- openwiki:v1 {"module":"packages/mcp-server/src (27/48)","sourcesHash":"704e02b958da914d81e4fdea45e712f4e8f08b056d68677773f7d620d391a6ec","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/loop-conformance.ts","packages/mcp-server/src/loop-contract-registry.ts","packages/mcp-server/src/loop-contract-seed.ts","packages/mcp-server/src/loop-corpus.ts","packages/mcp-server/src/loop-dependencies.ts","packages/mcp-server/src/loop-dr.ts","packages/mcp-server/src/loop-event-order-wire.ts","packages/mcp-server/src/loop-event-order.ts","packages/mcp-server/src/loop-event.ts","packages/mcp-server/src/loop-fanout-wire.ts","packages/mcp-server/src/loop-fanout.ts"]} -->
# packages/mcp-server/src (27/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides loop-contract registration, hosted FSM conformance evaluation, cross-project graph corpus reads, and the event ordering, fanout, dependency, and disaster-rehearsal helpers around them.

## Interface

- `packages/mcp-server/src/loop-contract-registry.ts` exports `LOOP_CONTRACT_ID`, `CONTRACT_ARTEFACT_KINDS`, `ContractRegistryError`, `contractArtefactDigest`, `publisherDigest`, `canonicalContractJson`, `ContractRegistry`, and `InMemoryContractRegistryDriver`/`PostgresContractRegistryDriver`; `ContractRegistry` offers version registration, table pins, `registerCorpus`/`corpus`/`corpora`, guards, mappings, `getPin`, `listVersions`, and `snapshot`.
- `packages/mcp-server/src/loop-conformance.ts` exports `CONFORMANCE_SUBMIT_ACTION`, `CONFORMANCE_VERDICT_ACTION`, `ConformanceError`, `parseFsmTable`, `parseCorpus`, `evaluateTable`, `LoopConformance` (`submitTable`, `submission(s)`, `evaluate`, `verdicts`, `verdictCountsBySubmitter`), and in-memory/Postgres `ConformanceDriver` implementations; it calls registry digest helpers and `scanWorkbook`.
- `packages/mcp-server/src/loop-contract-seed.ts` exports `SUBSTRATE_PROJECT`, `SUBSTRATE_TABLES`, artefact builders `phaseStatesArtefact`/`guardCatalogueArtefact`/`transitionEnvelopeArtefact`, `guardSpec`, and `seedLoopContractV1(registry, admittedBy)`, which calls registry write methods in sequence.
- `packages/mcp-server/src/loop-corpus.ts` exports `MAX_TEMPLATE_DISTANCE`, `CORPUS_SCAN_CAP`, `UNATTRIBUTED_PROJECT`, `projectOf`, `levelWaves`, `waveSignature`, `signatureWidths`, `widthDistance`, `summariseGraph`, `LoopCorpus` (`window`, `graphs`, `similar`, `history`), `PostgresCorpusDriver`/`InMemoryCorpusDriver`, `rollupInputFor`, and `scanRollupInputs`.
- `packages/mcp-server/src/loop-dependencies.ts` exports constants `DEPENDENCY_ACTION`/`DEPENDENCY_SESSION`/`DEPENDENCY_WINDOW`, `dependencyModeFromEnv`, `dependencyKey`, `parseDependency`, `foldDependencies`, `wouldCycle`, `evaluateDependencies`, and `targetsOf`.
- `packages/mcp-server/src/loop-dr.ts` exports `DR_REHEARSAL_STEPS`, `drRehearsalPlan`, `computeRto`, `computeRpo`, `restoreVerify`, `knownRowVerify`, `hindsightRebuildCheck`, `canonicalCheckpointText`, `canonicalDigest`, and `ledgerContinuityVerify`.
- `packages/mcp-server/src/loop-event.ts` exports `CORRELATION_ID_PATTERN`, `LOOP_TRANSITION_ACTION`, `LOOP_TRANSITION_SCHEMA_VERSION`, `LOOP_PHASES`, `LoopTransitionSchema`, and `parseLoopTransition`; `packages/mcp-server/src/loop-event-order.ts` exports `DEFAULT_WINDOW_SIZE` and `createEventOrderer`; `packages/mcp-server/src/loop-event-order-wire.ts` exports `LOOP_EVENTORDER_ENV`, `isLoopEventOrderEnabled`, and `orderEventsGated`.
- `packages/mcp-server/src/loop-fanout.ts` exports `fanoutTransition`; `packages/mcp-server/src/loop-fanout-wire.ts` exports `isLoopFanoutEnabled`, `loopFanoutStubWriters`, and `emitWithLoopFanout`, which calls the injected primary `emit` then `fanoutTransition`.

## Contracts

- Registry and conformance refusals are typed errors: callers can branch on `rule` (`bad_request`, `digest_mismatch`, `not_found`, `redaction_refused`, `io`, plus registry `unknown_contract`/`major_not_admitted`). Writes validate non-empty names and integer versions, check digests before storing, and run `assertCleanText` over artefact text.
- `ContractRegistry.registerContractVersion` returns an existing version unchanged, refuses non-forward versions, auto-records minors as `auto:minor`, and requires `admission.admitted_by` for a new major. Pins, guards, mappings, and corpora refuse changed content under an existing key/major with `digest_mismatch` or `bad_request`; re-registering identical content returns the existing row without a second emit.
- `publisherDigest` hashes compact `JSON.stringify` of the body minus `digest` in published key order; `canonicalContractJson` sorts keys recursively. They are not interchangeable in the code.
- `LoopConformance.submitTable` requires the artefact `contract` to equal the submitted `contract_id`, recomputes `publisherDigest` against the declared 64-hex digest, scans table JSON and notes, derives `submission_id` from project/name/digest, and returns an existing submission without emitting. `evaluate` throws `not_found` for a missing submission, unwired corpus loader, or missing corpus; each evaluation inserts a new verdict row whose id includes `evaluated_at`.
- `evaluateTable` builds a `from + event` map (later duplicates overwrite earlier ones), treats `recorded: false` steps as no-ops, requires a recorded transition and `answerId` when `requiresAnswerId` is set, defaults to a single target only, and passes an illegal walk only when its `rejectionAtStep` does not apply.
- `parseLoopTransition` returns `{type:"refused"}` rather than throwing for non-objects, bad `source`, wrong `action`, unknown schema major, or zod failures; an explicit source argument overrides `raw.source`, and absent source yields `inferred`.
- `createEventOrderer` throws `RangeError` for non-integer/negative window, start, or `seq`; already-applied or buffered seqs are no-ops, seqs beyond `windowSize` are dead-lettered, and `flush` dead-letters remaining buffered seqs. `orderEventsGated` passes input through unchanged when disabled or on any orderer throw, reporting only the error class name.
- `fanoutTransition` calls each writer once in order, catches per-writer errors, and reports error class names only. `emitWithLoopFanout` always returns the primary emit result and swallows fanout failures after optional logging.
- `loop-dependencies.ts` parsing enforces regex-shaped graph/node ids; `foldDependencies` skips non-`loop.dependency.declare` and malformed rows, deletes on `removed:true`, and otherwise keeps the first standing entry per key. `evaluateDependencies` reports `held` when any applicable dependency is not `met`.
- `loop-corpus.ts` levelling ignores `loopback` and self/unknown edges, flips `blocks`, treats other kinds as `from` waits on `to`, and uses bounded relaxation capped at node-count passes. `widthDistance` returns `null` for different wave counts.
- `loop-dr.ts` `drRehearsalPlan` throws when `rtoTargetMs` is below the summed step slices or `rpoTarget` is negative; `computeRto`/`computeRpo` throw on failed steps, budget excess, or a restored head ahead of backup.

## Connections

- Both registry and conformance Postgres drivers take a borrowed Bun `SQL` handle (`fromUrl` constructs one) and wrap query failures as `io` errors; in-memory drivers clone rows on insert and read, including `structuredClone` of JSON bodies.
- `loop-contract-registry.ts` depends on `sha256Digest` from `blob-store.ts` and `scanWorkbook` from `loop-workbook-registry.ts`; conformance also imports `canonicalContractJson`, `contractArtefactDigest`, `publisherDigest`, and `ContractCorpusRow` from the registry.
- `loop-corpus.ts` depends on `frontier` from `../../graph/src/frontier.ts`, `projectWithDrift`/`toFrontierGraph` from `loop-graph-query.ts`, and types from `loop-board.ts`, `loop-event.ts`, and `types.ts`; drivers read `graph_index`, `graph_nodes`, and `graph_edges`.
- Emitters and the conformance `CorpusLoader` are injected function types; absent emitters skip reporting and an absent corpus loader makes `evaluate` refuse.
- Seed, corpus, and event modules read live constants from `loop-event.ts`, `loop-phase-states.ts`, and `loop-guard-registry.ts`.

## Review notes

- Check driver parity when changing storage: Postgres ordering, `ON CONFLICT DO NOTHING`, JSONB string parsing, and latest-verdict tie-breaking (`evaluated_at`, then `verdict_id`) must match the in-memory drivers.
- Check that every new write path still validates shape, recomputes the correct digest rule, and scans text before insert; idempotent returns must not emit duplicate records.
- Check emitter payloads remain limited to ids, names, digests, counts, and outcomes, and that failure messages never embed stored artefact values.
- For evaluator changes, test duplicate transitions, `recorded:false` steps/prefixes, multi-target steps without `to`, illegal walks ending before the rejection step, and `requiresAnswerId`.
- For corpus changes, verify `blocks` direction, `loopback` exclusion, unattributed-project filtering (`repo is null`), scan caps, and duration computation from first/last `wall_ts`.
- For ordering/fanout wires, verify flag parsing for trimmed/case variants, fail-open passthrough identity, dead-letter sorting, and that writer failures neither propagate nor skip remaining writers.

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

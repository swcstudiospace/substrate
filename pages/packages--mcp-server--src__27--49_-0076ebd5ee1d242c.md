<!-- openwiki:v1 {"module":"packages/mcp-server/src (27/49)","sourcesHash":"be75ec63d2c5efe970938f5ff04406960c5a9de57e80f0b9cd1101930a1f4a2b","sourceSha":"60f1e523059a58a4dfc532912cdf553f097e2bd0","sources":["packages/mcp-server/src/loop-conformance.fixtures.ts","packages/mcp-server/src/loop-conformance.ts","packages/mcp-server/src/loop-contract-registry.ts","packages/mcp-server/src/loop-contract-seed.ts"]} -->
# packages/mcp-server/src (27/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module registers versioned loop-contract artefacts and evaluates submitted finite-state machine tables against a shared conformance corpus.

## Interface

- `packages/mcp-server/src/loop-conformance.fixtures.ts` exports only constants: `UT_CONFORMANCE_CORPUS_DIGEST`, `UT_LOOP_CONTRACT_DIGEST`, `UT_GUARD_CATALOGUE_DIGEST`, `UT_CONFORMANCE_CORPUS`, `UT_LOOP_CONTRACT`, and `UT_GUARD_CATALOGUE`. No caller of these constants appears in the provided sources.
- `packages/mcp-server/src/loop-contract-registry.ts` exports `ContractRegistry`, `InMemoryContractRegistryDriver`, `PostgresContractRegistryDriver`, `canonicalContractJson`, `contractArtefactDigest`, `publisherDigest`, row and input types, and `ContractRegistryError`. `ContractRegistry` provides `registerContractVersion`, `pinTableVersion`, `registerCorpus`, `corpus`, `corpora`, `putGuard`, `putMapping`, `listVersions`, `getPin`, and `snapshot`.
- `packages/mcp-server/src/loop-conformance.ts` exports `LoopConformance`, `InMemoryConformanceDriver`, `PostgresConformanceDriver`, `parseFsmTable`, `parseCorpus`, `evaluateTable`, related row and filter types, and `ConformanceError`. `LoopConformance` provides `submitTable`, `submission`, `submissions`, `evaluate`, `verdicts`, and `verdictCountsBySubmitter`.
- `packages/mcp-server/src/loop-contract-seed.ts` exports `seedLoopContractV1`, artefact builders `phaseStatesArtefact`, `guardCatalogueArtefact`, and `transitionEnvelopeArtefact`, plus `guardSpec`, `SUBSTRATE_PROJECT`, and `SUBSTRATE_TABLES`. `seedLoopContractV1` calls `ContractRegistry.registerContractVersion`, `pinTableVersion`, and `putGuard`.

## Contracts

- Both facades validate names and version fields and throw typed errors: `ContractRegistryError` or `ConformanceError` with a `rule` value. Postgres driver failures are wrapped as `rule: "io"`.
- `publisherDigest` hashes compact `JSON.stringify` output after removing `digest`, preserving key order. `canonicalContractJson` recursively sorts object keys before hashing through `contractArtefactDigest`. The two rules produce different inputs to the hash.
- `ContractRegistry.registerContractVersion` returns an existing identical version without emitting again, rejects versions that do not move forward, requires `admission.admitted_by` for a new major, and records minors as `auto:minor`.
- `pinTableVersion`, `registerCorpus`, `putGuard`, and `putMapping` reject differing content under an existing identity. Table pins are the exception: `upsertPin` replaces the current pin for a project and table.
- `LoopConformance.submitTable` checks that the artefact contract matches `contract_id`, recomputes `publisherDigest`, derives `submission_id` from project, table name, and digest, and returns an existing submission without emitting again.
- Writes in both facades pass stored text through `scanWorkbook`; a non-`ok` scan throws `redaction_refused` before insertion.
- `evaluateTable` indexes transitions by `` `${from} ${event}` ``, so a later duplicate key replaces an earlier one. A `recorded: false` step leaves state unchanged, a missing `to` is accepted only for a single-target transition, `requiresAnswerId` requires `answerId`, and an illegal walk passes only when its `rejectionAtStep` does not apply.

## Connections

- `packages/mcp-server/src/loop-contract-registry.ts` imports `SQL` from `bun`, `sha256Digest` from `blob-store.ts`, and `scanWorkbook` from `loop-workbook-registry.ts`.
- `packages/mcp-server/src/loop-conformance.ts` imports `SQL` from `bun`, registry digest helpers and `ContractCorpusRow` from `loop-contract-registry.ts`, and `scanWorkbook` from `loop-workbook-registry.ts`.
- `packages/mcp-server/src/loop-contract-seed.ts` imports phase and transition data from `loop-event.ts` and `loop-phase-states.ts`, and guard names from `loop-guard-registry.ts`.

## Review notes

- Check any change to key ordering or digest input in `publisherDigest` against the fixture digests in `packages/mcp-server/src/loop-conformance.fixtures.ts`, and check that `canonicalContractJson` is not substituted for it.
- Check duplicate transition keys, multi-target steps without `to`, and `recorded` defaults in `parseFsmTable` and `evaluateTable`.
- Check that in-memory and Postgres drivers keep the same ordering, cloning, conflict, project-filter, and latest-verdict counting behaviour.
- Check emitter payloads when adding fields: both facades construct payloads from selected identity fields rather than spreading artefact bodies.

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

- `packages/mcp-server/src/loop-conformance.fixtures.ts`
- `packages/mcp-server/src/loop-conformance.ts`
- `packages/mcp-server/src/loop-contract-registry.ts`
- `packages/mcp-server/src/loop-contract-seed.ts`

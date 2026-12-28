<!-- openwiki:v1 {"module":"packages/mcp-server/src (27/48)","sourcesHash":"be75ec63d2c5efe970938f5ff04406960c5a9de57e80f0b9cd1101930a1f4a2b","sourceSha":"01b24dcecb195ca3d5d85743b2ff76a7c23f634d","sources":["packages/mcp-server/src/loop-conformance.fixtures.ts","packages/mcp-server/src/loop-conformance.ts","packages/mcp-server/src/loop-contract-registry.ts","packages/mcp-server/src/loop-contract-seed.ts"]} -->
# packages/mcp-server/src (27/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module hosts the loop-contract registry and evaluates submitted FSM tables against registered conformance corpora.

## Interface

`packages/mcp-server/src/loop-contract-registry.ts` exports `ContractRegistry`, `InMemoryContractRegistryDriver`, `PostgresContractRegistryDriver`, `ContractRegistryError` with `ContractRegistryRule`, row/input types including `ContractVersionRow`, `ContractTablePinRow`, `ContractGuardRow`, `ContractMappingRow`, `ContractCorpusRow`, and helpers `contractArtefactDigest`, `publisherDigest`, and `canonicalContractJson`. `packages/mcp-server/src/loop-conformance.ts` exports `LoopConformance`, `InMemoryConformanceDriver`, `PostgresConformanceDriver`, `ConformanceError` with `ConformanceRule`, parsers `parseFsmTable` and `parseCorpus`, pure evaluator `evaluateTable`, related table/corpus/verdict types, and action constants `CONFORMANCE_SUBMIT_ACTION` and `CONFORMANCE_VERDICT_ACTION`. `packages/mcp-server/src/loop-conformance.fixtures.ts` exports digest constants `UT_CONFORMANCE_CORPUS_DIGEST`, `UT_LOOP_CONTRACT_DIGEST`, `UT_GUARD_CATALOGUE_DIGEST` and artefact records `UT_CONFORMANCE_CORPUS`, `UT_LOOP_CONTRACT`, `UT_GUARD_CATALOGUE`. `packages/mcp-server/src/loop-contract-seed.ts` exports `SUBSTRATE_PROJECT`, `SUBSTRATE_TABLES`, artefact builders `phaseStatesArtefact`, `guardCatalogueArtefact`, `transitionEnvelopeArtefact`, `guardSpec`, and `seedLoopContractV1`. Within the shown code, `LoopConformance` calls the registry digest helpers and `ContractCorpusRow` loader type, and `seedLoopContractV1` calls `ContractRegistry` methods; external callers are not shown.

## Contracts

`parseFsmTable` and `parseCorpus` reject non-object bodies, empty names, non-integer versions, empty lifecycle/target lists, malformed steps, and digests not matching 64 lowercase hex with `ConformanceError` rule `bad_request`; legal walks require `finalState`, illegal walks require `rejectionAtStep`. `publisherDigest` hashes compact `JSON.stringify` of the body minus its `digest` field in existing key order, while `canonicalContractJson` recursively sorts object keys; `ContractRegistry.registerCorpus` and `LoopConformance.submitTable` refuse recomputed publisher-digest mismatches with rule `digest_mismatch`. Registry minors auto-record `auto:minor`, a new major without `admission.admitted_by` fails `major_not_admitted`, and a non-forward unregistered version fails `bad_request`. Existing versions, guards, mappings, and corpora return unchanged when identical and are refused when the same key carries a different digest, target, or spec; table pins are replaced through `upsertPin`. Both facades run `scanWorkbook` over stored text and throw `redaction_refused` naming scan rules when `scan.ok` is false. `evaluateTable` indexes transitions by `` `${from} ${event}` ``, treats `recorded: false` steps as no-ops, fails missing or unrecorded transitions, enforces `requiresAnswerId`, requires `step.to` when a transition has multiple targets, rejects targets outside `transition.to`, and passes an illegal walk only when its `rejectionAtStep` step does not apply after all prefix steps apply. Driver inserts return `false` or use `ON CONFLICT DO NOTHING` for existing IDs; `submitTable` derives `submission_id` from project, table name, and table digest and returns the existing row without emitting again, while `evaluate` creates a new verdict ID incorporating corpus digest and evaluation time.

## Connections

`packages/mcp-server/src/loop-contract-registry.ts` imports `SQL` from `bun`, `sha256Digest` from `packages/mcp-server/src/blob-store.ts`, and `scanWorkbook` from `packages/mcp-server/src/loop-workbook-registry.ts`. `packages/mcp-server/src/loop-conformance.ts` imports the same `SQL` and `scanWorkbook`, plus `canonicalContractJson`, `contractArtefactDigest`, `publisherDigest`, and `ContractCorpusRow` from `packages/mcp-server/src/loop-contract-registry.ts`. `packages/mcp-server/src/loop-contract-seed.ts` imports `LOOP_PHASES`, `LOOP_TRANSITION_ACTION`, and `LOOP_TRANSITION_SCHEMA_VERSION` from `packages/mcp-server/src/loop-event.ts`, `GUARD_NAMES` and `GUARD_REGISTRY_VERSION` from `packages/mcp-server/src/loop-guard-registry.ts`, `LOOP_PHASE_STATES` and `PHASE_TRANSITIONS` from `packages/mcp-server/src/loop-phase-states.ts`, and registry helpers from `packages/mcp-server/src/loop-contract-registry.ts`. The Postgres drivers issue `unsafe` SQL against `contract_versions`, `contract_table_pins`, `contract_guards`, `contract_mappings`, `contract_corpora`, `conformance_submissions`, and `conformance_verdicts`, wrap SQL failures as rule `io`, and defensively parse string JSONB, falling back to empty records, arrays, or failure fields. Optional emitters receive records whose payloads contain actions, IDs, names, digests, outcomes, and counts.

## Review notes

Check that publisher-digest code preserves published key order and is not replaced by canonical sorting, and that canonical digests sort keys at every depth. Check parser changes against recorded-default-true, optional `requiresAnswerId`, corpus walk expectations, and illegal-walk prefix handling. Check any lifecycle, phase, guard-name, or envelope change in the seed inputs because `seedLoopContractV1` recomputes artefact digests and re-pins changed tables. Verify latest-verdict counting tie-breaks by `evaluated_at` then ID, cloned driver storage, JSONB fallback behaviour, drift age calculation in `snapshot`, and that idempotent paths do not emit a second record.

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

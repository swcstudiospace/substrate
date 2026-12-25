<!-- openwiki:v1 {"module":"packages/cli/src/corpus (1/2)","sourcesHash":"4d8bd7d5f4587dd5b1ad3c4155d5edb38dd027ecc3943a163ada0dfd0e46ce79","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/cli/src/corpus/bodies.ts","packages/cli/src/corpus/client.ts","packages/cli/src/corpus/doc-refresh-ingest.ts","packages/cli/src/corpus/eval.ts","packages/cli/src/corpus/events.ts","packages/cli/src/corpus/flags.ts","packages/cli/src/corpus/index.ts","packages/cli/src/corpus/ingest.ts","packages/cli/src/corpus/inventory.ts","packages/cli/src/corpus/neardup.ts","packages/cli/src/corpus/proof.ts","packages/cli/src/corpus/reflect.ts","packages/cli/src/corpus/render-sync.ts","packages/cli/src/corpus/render.ts"]} -->
# packages/cli/src/corpus (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the local `substrate corpus` commands for scanning repositories, planning and executing server updates, and verifying corpus proofs.

## Interface

`packages/cli/src/corpus/index.ts` exports `runCorpus(argv, deps)`, which dispatches `scan`, `plan`, `ingest`, `reflect`, `status`, `eval`, `sync`, `watch`, `reconcile`, `hint`, `hook`, `prove`, and `verify`; it also exports `USAGE`, `DEFAULT_ROOT`, `DEFAULT_BATCH_DOCS`, `DEFAULT_BATCH_BYTES`, and `CORPUS_TIMEOUT_MS`. Its internal handlers call `collectInventory` from `packages/cli/src/corpus/inventory.ts`, `createCorpusClient` from `packages/cli/src/corpus/client.ts`, `executeIngest` from `packages/cli/src/corpus/ingest.ts`, `collectDigests`/`executeReflect` from `packages/cli/src/corpus/reflect.ts`, `readEvalDocuments`/`evaluateCorpus` from `packages/cli/src/corpus/eval.ts`, neardup helpers from `packages/cli/src/corpus/neardup.ts`, and renderers from `packages/cli/src/corpus/render.ts` and `packages/cli/src/corpus/render-sync.ts`.

`packages/cli/src/corpus/client.ts` exports `createCorpusClient`, `CorpusClient`, `ClientResult`, `ClientError`, `ERROR_KINDS`, and response guards including `isPlanResponse`, `isIngestResponse`, `isStatusResponse`, `isReflectResponse`, `isGapsResponse`, `isNeardupResponse`, `isProofResponse`, `isAnchorResponse`, and `isReconcileResponse`. `packages/cli/src/corpus/bodies.ts` exports `BodyStore` and `createBodyStore`, used by `index.ts` and `packages/cli/src/corpus/doc-refresh-ingest.ts`. The latter exports `createDocRefreshIngest`, which adapts a single-document refresh to `executeIngest`. `packages/cli/src/corpus/flags.ts` exports `parseFlags`, `positiveInt`, and `last`; `packages/cli/src/corpus/events.ts` exports `docsSyncBody`, `createHttpEmitter`, `DOCS_SYNC_ACTION`, `DOCS_SYNC_RUNTIME`, and `ALL_REPOS`.

## Contracts

`createBodyStore` in `packages/cli/src/corpus/bodies.ts` accepts only keys matching `/^[0-9a-f]{64}$/`: `put` throws `RangeError` otherwise, while `get` returns `null` for an invalid key or unreadable file; `close` recursively removes its temporary directory. In `packages/cli/src/corpus/client.ts`, each `call` returns `{ok:false,error}` for timeout, network, 401, 403, 503, other HTTP, protocol-mismatch, and guard-failure cases rather than throwing for those responses; server detail text is truncated to `DETAIL_LIMIT` characters in messages. `gaps` replaces a non-positive-integer limit with `DEFAULT_GAPS_LIMIT` and clamps larger values to `MAX_GAPS_LIMIT`.

`parseFlags` in `packages/cli/src/corpus/flags.ts` returns an error string for unknown flags, boolean flags given values, value flags without non-empty values, and excess positionals. `executeIngest` in `packages/cli/src/corpus/ingest.ts` sends tombstones in chunks before document batches, caps `batchDocs` by `MAX_INGEST_DOCUMENTS`, records per-document `failed`/`refused` problems, and sets `fatal` and stops further sending when a whole request fails. It sends a rename only when the source row was recorded `tombstoned` or `unchanged`, and pre-checks bodies with `inspectBytes`, hash equality, and `documentRefusal`.

`readFilePrefix` in `packages/cli/src/corpus/neardup.ts` opens with `O_NOFOLLOW`/`O_NONBLOCK` when available, checks regular-file status and expected size, and closes the descriptor on every path shown. `collectDigests` in `packages/cli/src/corpus/reflect.ts` confines planning files under the realpath-resolved checkout, rejecting symlinked intermediate directories and outside resolutions. `verifyProofOffline` in `packages/cli/src/corpus/proof.ts` never throws for malformed proofs; it returns `{valid:false,reason}`.

## Connections

Most files depend on types, constants, guards, and scanners from `@​substrate/corpus`. `packages/cli/src/corpus/inventory.ts` uses its `scanRoots`, `scanGithub`, and `scanGreptileExport`; `packages/cli/src/corpus/proof.ts` uses `verifyMerkleProofHex` from `packages/ledger/src/merkle-proof.ts`; `packages/cli/src/corpus/eval.ts` uses `redact` from `packages/mcp-server/src/redact.ts` and `printable` from `packages/cli/src/corpus/render.ts`; `packages/cli/src/corpus/render-sync.ts` imports `HookReport` from `packages/collectors/src/install-git-hook.ts`. Several files import Node `node:fs`, `node:os`, and `node:path`.

## Review notes

Check changes to response guards in `packages/cli/src/corpus/client.ts` against every `CorpusClient` method and caller, since a rejected shape becomes `invalid`. Check batching, tombstone ordering, and `fatal` propagation in `packages/cli/src/corpus/ingest.ts`, including rename and capped-skip accounting. Check file-confinement, size, and hash checks in `packages/cli/src/corpus/neardup.ts`, `packages/cli/src/corpus/reflect.ts`, and `packages/cli/src/corpus/ingest.ts` together. Check exit codes in `packages/cli/src/corpus/index.ts` and `packages/cli/src/corpus/eval.ts` for dry-run, partial-scan, fatal, refused, and failed cases.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/index.ts`

## Files

- `packages/cli/src/corpus/bodies.ts`
- `packages/cli/src/corpus/client.ts`
- `packages/cli/src/corpus/doc-refresh-ingest.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/corpus/events.ts`
- `packages/cli/src/corpus/flags.ts`
- `packages/cli/src/corpus/index.ts`
- `packages/cli/src/corpus/ingest.ts`
- `packages/cli/src/corpus/inventory.ts`
- `packages/cli/src/corpus/neardup.ts`
- `packages/cli/src/corpus/proof.ts`
- `packages/cli/src/corpus/reflect.ts`
- `packages/cli/src/corpus/render-sync.ts`
- `packages/cli/src/corpus/render.ts`

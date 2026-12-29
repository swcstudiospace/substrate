<!-- openwiki:v1 {"module":"packages/cli/src/corpus (1/2)","sourcesHash":"71248395a5133d0e3985c68f556ec7fd5af40a8e0c53bf5c3f2f05106834bebb","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/cli/src/corpus/bodies.ts","packages/cli/src/corpus/client.ts","packages/cli/src/corpus/digest-dues.ts","packages/cli/src/corpus/doc-refresh-ingest.ts","packages/cli/src/corpus/eval.ts","packages/cli/src/corpus/events.ts","packages/cli/src/corpus/flags.ts","packages/cli/src/corpus/index.ts","packages/cli/src/corpus/ingest.ts","packages/cli/src/corpus/inventory.ts","packages/cli/src/corpus/neardup.ts","packages/cli/src/corpus/proof.ts","packages/cli/src/corpus/reflect.ts","packages/cli/src/corpus/render-sync.ts","packages/cli/src/corpus/render.ts"]} -->
# packages/cli/src/corpus (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the `substrate corpus` CLI commands for scanning local, GitHub, and Greptile sources, asking a server to plan and ingest document changes, and reporting, proving, and evaluating the result.

## Interface

- `packages/cli/src/corpus/index.ts` exports `runCorpus(argv, deps)` as the dispatcher for `scan`, `plan`, `ingest`, `reflect`, `status`, `eval`, `sync`, `watch`, `reconcile`, `hint`, `hook`, `prove`, and `verify`, plus `USAGE`, `DEFAULT_ROOT`, `DEFAULT_BATCH_DOCS`, `DEFAULT_BATCH_BYTES`, `CORPUS_TIMEOUT_MS`, and `CorpusDeps`; within the given sources it calls the inventory, client, ingest, reflect, eval, proof, rendering, and watch-command functions.
- `packages/cli/src/corpus/bodies.ts` exports `BodyStore` and `createBodyStore(parent?)`; `packages/cli/src/corpus/inventory.ts` exports `collectInventory(opts)` returning `Inventory`; `packages/cli/src/corpus/ingest.ts` exports `executeIngest(input)` and `completeSkips(report)`.
- `packages/cli/src/corpus/client.ts` exports `createCorpusClient(config)`, `CorpusClient` with `plan`, `neardup`, `ingest`, `status`, `reconcile`, `reflect`, `gaps`, `proof`, and `anchor`, the response guards `isPlanResponse`, `isIngestResponse`, `isStatusResponse`, `isReflectResponse`, `isGapsResponse`, `isNeardupResponse`, `isProofResponse`, `isAnchorResponse`, and `isReconcileResponse`, and `ERROR_KINDS`, `ErrorKind`, `ClientError`, `ClientResult`, `ClientConfig`.
- `packages/cli/src/corpus/eval.ts` exports `readEvalDocuments(inventory, read)` and `evaluateCorpus(request)`; `packages/cli/src/corpus/proof.ts` exports `verifyProofOffline(proof)`, `conflictWith(proof, anchor)`, and `MAX_PROOF_FILE_BYTES`; `packages/cli/src/corpus/reflect.ts` exports `collectDigests(opts)` and `executeReflect(input)`; `packages/cli/src/corpus/doc-refresh-ingest.ts` exports `createDocRefreshIngest(deps)` returning a single-document refresh function; `packages/cli/src/corpus/digest-dues.ts` exports `settleDigestDues(deps, repos)`.
- `packages/cli/src/corpus/flags.ts` exports `parseFlags(argv, spec)`, `positiveInt(text)`, and `last(parsed, name)`; `packages/cli/src/corpus/neardup.ts` exports `readFilePrefix`, `prefixReaderOf`, `withoutPartialTail`, `excerptOf`, `selectNeardupItems`, and `neardupRequest`; `packages/cli/src/corpus/events.ts` exports `docsSyncBody(sync)` and `createHttpEmitter(config)`; `packages/cli/src/corpus/render.ts` and `packages/cli/src/corpus/render-sync.ts` export `printable` and the `render*`, `syncJson`, `jsonVerifyReport`, `isValidReport`, `supersededEntries`, and `mirrorProblems` functions used by commands to format output without printing directly.

## Contracts

- `packages/cli/src/corpus/bodies.ts` accepts only keys matching `/^[0-9a-f]{64}$/`: `put` throws `RangeError` otherwise, `get` returns `null` for an invalid key or any read error, and `close` removes the created directory with `rmSync(..., { recursive: true, force: true })`.
- `packages/cli/src/corpus/client.ts` returns `{ ok: false, error }` instead of throwing for fetch failures, timeouts, HTTP statuses, protocol mismatches, and guard failures; specific statuses map to `unauthorized` (401), `forbidden` (403), `disabled`, `embeddings`, or `unavailable` (503), and guards require `protocol === CORPUS_PROTOCOL` plus checked counts, arrays, and nested item shapes. `gaps` substitutes `DEFAULT_GAPS_LIMIT` for a missing, non-integer, or sub-1 limit and clamps to `MAX_GAPS_LIMIT`.
- `packages/cli/src/corpus/flags.ts` returns an error string for unknown flags, missing or empty values, values attached to boolean flags, and excess positionals; `positiveInt` returns `null` unless the text is all digits forming a safe positive integer.
- `packages/cli/src/corpus/ingest.ts` sends tombstone chunks before document batches, caps `batchDocs` at `MAX_INGEST_DOCUMENTS`, records `failed` with `no-result` when a sent item is absent from a response, treats a whole-request failure as `fatal` and stops attempting later work, and records `bad-path` skips as `refused` including an adjustment for capped skip lists.
- `packages/cli/src/corpus/inventory.ts` deduplicates entries by `documentKey(repo, path)` keeping the first source's entry, sorts entries with `compareEntries`, and builds `scope` via `buildScope` from the per-repository reports.
- `packages/cli/src/corpus/eval.ts` counts unreadable files and incomplete repositories instead of throwing on per-file read errors; `packages/cli/src/corpus/events.ts` resolves its emitter to `{ ok: false, reason }` on non-OK status, timeout, or fetch error; `packages/cli/src/corpus/digest-dues.ts` returns `null` from its internal call helper on any error and swallows errors from `post`.
- `packages/cli/src/corpus/proof.ts` returns `{ valid: false, reason }` instead of throwing when leaf encoding or Merkle verification throws or mismatches; `packages/cli/src/corpus/render.ts` escapes control characters in `printable` and truncates long lists with an "... and N more" line.

## Connections

- Most files import types, constants, guards, and scan or digest helpers from `@​substrate/corpus`; `packages/cli/src/corpus/proof.ts` also imports `verifyMerkleProofHex` from `../../../ledger/src/merkle-proof.ts`, `packages/cli/src/corpus/eval.ts` imports `redact` from `../../../mcp-server/src/redact.ts`, `packages/cli/src/corpus/index.ts` imports `dataplaneEnabled` from `../../../projector/src/dataplane/client.ts`, and `packages/cli/src/corpus/render-sync.ts` imports `HookReport` from `../../../collectors/src/install-git-hook.ts`.
- Files use Node built-ins `node:fs`, `node:os`, and `node:path` for the body store, inventory paths, prefix reads, proof files, and digest collection; internal wiring passes `BodyStore`, `CorpusClient`, `Inventory`, and injected `readFile`, `fetchImpl`, runner, and clock seams between the files above.

## Review notes

- Check that any change to a response type in `@​substrate/corpus` is matched by the corresponding guard in `packages/cli/src/corpus/client.ts` and by the renderers' field use, and that `isPlanItem` still excludes the `unchanged` action.
- Check exit-code paths in `packages/cli/src/corpus/index.ts` (0, 1, 2) remain aligned with `fatal`, `failed`/`refused` counts, incomplete reflect collections, and unscored or breached eval outcomes, and that clamped values for `--batch-docs`, `--limit`, `--max-queries`, and `--neardup-max` still emit their notices.
- Check rename handling in `packages/cli/src/corpus/ingest.ts`: a rename source is only queued for tombstoning when `prepare` succeeds, and phase 2 still requires the recorded source status to be `tombstoned` or `unchanged` before sending the new document.
- Check that `packages/cli/src/corpus/index.ts` still creates the body store only for executed GitHub ingests and closes it in `finally`, and that `packages/cli/src/corpus/neardup.ts` still passes `entry.bytes` as `expectedSize` so changed files are counted unreadable rather than excerpted.
- Check that incomplete-scan propagation is preserved end to end: `buildScope` coverage in `packages/cli/src/corpus/inventory.ts`, `completeSkips` returning `undefined` when the skip list is capped in `packages/cli/src/corpus/ingest.ts`, and the partial labelling in `packages/cli/src/corpus/eval.ts`.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/index.ts`

## Files

- `packages/cli/src/corpus/bodies.ts`
- `packages/cli/src/corpus/client.ts`
- `packages/cli/src/corpus/digest-dues.ts`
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

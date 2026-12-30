<!-- openwiki:v1 {"module":"packages/cli/src/corpus (1/2)","sourcesHash":"edf93bc91e238f8b3e38cf36b6fefe06f0d1e76814e0dd383949b6d792a1b027","sourceSha":"62dc9c670bcbad5f286a043834ead03dbf434b79","sources":["packages/cli/src/corpus/bodies.ts","packages/cli/src/corpus/client.ts","packages/cli/src/corpus/digest-dues.ts","packages/cli/src/corpus/doc-refresh-ingest.ts","packages/cli/src/corpus/eval.ts","packages/cli/src/corpus/events.ts","packages/cli/src/corpus/flags.ts","packages/cli/src/corpus/index.ts","packages/cli/src/corpus/ingest.ts","packages/cli/src/corpus/inventory.ts","packages/cli/src/corpus/neardup.ts","packages/cli/src/corpus/proof.ts","packages/cli/src/corpus/reflect.ts","packages/cli/src/corpus/render-sync.ts","packages/cli/src/corpus/render.ts"]} -->
# packages/cli/src/corpus (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the `substrate corpus` CLI commands for scanning local, GitHub, and Greptile document sources, planning and executing server ingest, and verifying corpus proofs offline.

## Interface

- `packages/cli/src/corpus/index.ts` exports `runCorpus`, `USAGE`, `defaultRoot`, `DEFAULT_ROOT`, `DEFAULT_BATCH_DOCS`, `DEFAULT_BATCH_BYTES`, `CORPUS_TIMEOUT_MS`, and `CorpusDeps`; `runCorpus` dispatches `scan`, `plan`, `ingest`, `reflect`, `status`, `eval`, `sync`, `watch`, `reconcile`, `hint`, `hook`, `prove`, and `verify`.
- `packages/cli/src/corpus/bodies.ts` exports `BodyStore` and `createBodyStore`.
- `packages/cli/src/corpus/client.ts` exports `createCorpusClient`, `CorpusClient`, `ClientConfig`, `ClientError`, `ClientResult`, `ERROR_KINDS`, `ErrorKind`, and response guards `isPlanResponse`, `isIngestResponse`, `isStatusResponse`, `isReflectResponse`, `isGapsResponse`, `isNeardupResponse`, `isProofResponse`, `isAnchorResponse`, and `isReconcileResponse`.
- `packages/cli/src/corpus/ingest.ts` exports `executeIngest`, `completeSkips`, `IngestInput`, and `IngestOutcome`; `packages/cli/src/corpus/inventory.ts` exports `collectInventory`, `Inventory`, `InventoryOptions`, and `InventoryReport`.
- `packages/cli/src/corpus/neardup.ts` exports `readFilePrefix`, `prefixReaderOf`, `withoutPartialTail`, `excerptOf`, `selectNeardupItems`, `neardupRequest`, `NEARDUP_EXCERPT_BYTES`, `PrefixReader`, and `NeardupSelection`.
- `packages/cli/src/corpus/reflect.ts` exports `collectDigests` and `executeReflect`; `packages/cli/src/corpus/digest-dues.ts` exports `settleDigestDues`; `packages/cli/src/corpus/doc-refresh-ingest.ts` exports `createDocRefreshIngest`.
- `packages/cli/src/corpus/eval.ts` exports `readEvalDocuments`, `evaluateCorpus`, `EVAL_EXTENSIONS`, and `EVAL_LISTED_PROBLEMS`; `packages/cli/src/corpus/proof.ts` exports `verifyProofOffline`, `conflictWith`, `MAX_PROOF_FILE_BYTES`, and `OfflineVerdict`.
- `packages/cli/src/corpus/flags.ts` exports `parseFlags`, `positiveInt`, and `last`; `packages/cli/src/corpus/events.ts` exports `docsSyncBody`, `createHttpEmitter`, `DOCS_SYNC_ACTION`, `DOCS_SYNC_RUNTIME`, and `ALL_REPOS`; `packages/cli/src/corpus/render.ts` and `packages/cli/src/corpus/render-sync.ts` export `printable` and text renderers that return strings rather than printing.

## Contracts

- `createBodyStore` in `packages/cli/src/corpus/bodies.ts` accepts only lowercase 64-character hex names: `put` throws `RangeError` otherwise, `get` returns `null` for an invalid name or missing file, and `close` removes the temporary directory recursively with `force: true`.
- `createCorpusClient` in `packages/cli/src/corpus/client.ts` returns `{ ok: false, error }` instead of throwing for HTTP, network, timeout, protocol, and shape failures; guards require `protocol === CORPUS_PROTOCOL` plus per-route field, count, and enum checks, and `gaps` replaces a missing, non-integer, or sub-1 limit with `DEFAULT_GAPS_LIMIT` and clamps larger values to `MAX_GAPS_LIMIT`.
- `parseFlags` in `packages/cli/src/corpus/flags.ts` returns an error string for unknown flags, valued booleans, missing or empty values, values beginning `--` in the spaced form, and excess positionals; repeated value flags accumulate and `last` reads the final one.
- `executeIngest` in `packages/cli/src/corpus/ingest.ts` sends tombstone chunks before document batches, caps `batchDocs` to `MAX_INGEST_DOCUMENTS`, records a missing server result as `failed`/`no-result`, stops after a fatal request error, and re-checks each local body with `inspectBytes` against the scanned `sha256` before sending.
- `collectInventory` in `packages/cli/src/corpus/inventory.ts` keeps the first entry for a duplicate `documentKey`, sorts entries with `compareEntries`, caps listed skips at `MAX_LISTED_SKIPS`, and builds `scope` via `buildScope` from the collected repo reports.
- `verifyProofOffline` in `packages/cli/src/corpus/proof.ts` recomputes the leaf with `corpusLeafHex`, requires equality with `proof.leaf`, then calls `verifyMerkleProofHex`; malformed input returns `{ valid: false, reason }` rather than throwing.

## Connections

- Most files import types, constants, and guards from `@​substrate/corpus`; `packages/cli/src/corpus/index.ts` also imports `dataplaneEnabled` from `projector/src/dataplane/client.ts`, and `packages/cli/src/corpus/eval.ts` imports `redact` from `mcp-server/src/redact.ts`.
- `packages/cli/src/corpus/proof.ts` depends on `verifyMerkleProofHex` from `ledger/src/merkle-proof.ts`; `packages/cli/src/corpus/render-sync.ts` imports `HookReport` from `collectors/src/install-git-hook.ts`.
- Filesystem and network access go through `node:fs`, `node:os`, and `node:path` plus injected seams (`fetchImpl`, `readFile`, `readPrefix`, runners) on the exported dependency interfaces.

## Review notes

- When a route, status enum, or count field changes in `@​substrate/corpus`, check the matching guard in `packages/cli/src/corpus/client.ts` and the renderer in `packages/cli/src/corpus/render.ts` together, since a guard mismatch surfaces only as the `invalid` error kind.
- When ingest ordering or rename handling changes, re-check tombstone-first sending, `removedBefore` gating, and the `completeSkips` undefined case in `packages/cli/src/corpus/ingest.ts`, plus the `store?.close()` cleanup in the `finally` block of `packages/cli/src/corpus/index.ts`.
- When file reading changes, re-check the `O_NOFOLLOW`, regular-file, and size checks in `packages/cli/src/corpus/neardup.ts` and the `realpathSync`/`isBelow` confinement in `packages/cli/src/corpus/reflect.ts`.
- When output changes, check that untrusted repo, path, and server strings still pass through `printable` in `packages/cli/src/corpus/render.ts` and that list caps (`LIST_LIMIT`, `REPO_LIMIT`) still append the omitted-count line.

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

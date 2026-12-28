<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (2/2)","sourcesHash":"4112be2621775ce5d946136d7dedb4c545f5d47de24d7e7ed7925db2b9feaeb4","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/ledger/testkit.ts","packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides in-memory test doubles for the ledger feature and an offline verifier for its proof bundles.

## Interface

In `packages/mcp-server/src/dataplane/features/ledger/testkit.ts`: `OMP`, `OPERATOR`, `SERVER`, `HOUR0`, `PERIOD`, and `PUBKEY` are exported constants. `World` is exported with methods `add`, `receipt`, `anchor`, `ports`, and `start`; `start` builds the harness from `ledgerModules(...)` filtered to the given feature ids. In `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts`: `ChainEntry`, `Bundle`, and `BundleVerdict` are exported interfaces, `bundleDigestOf(sessionId, chain)` is an exported function, and `verifyBundle(bundle, signers, expectedDigest, rpc = null)` is the exported verifier, which calls `bundleDigestOf` internally.

## Contracts

`bundleDigestOf` returns `sha256Hex(canonicalJson([sessionId, chain.length, chain.at(-1)?.hash ?? "", receipt-entry hashes]))`. `verifyBundle` accumulates problem strings rather than throwing for bundle mismatches, and returns `ok: problems.length === 0`. It enforces: `signers` is non-empty; the chain starts with `prev === null`; `chain.length === count` and the last hash equals `tip`; the recomputed digest equals `bundle.bundleDigest` and `expectedDigest`; each subsequent `prev` equals the previous entry's `hash`; receipt entries are non-empty and match `bundle.receipts` in count. For each receipt entry it requires the event, receipt, and `captureOf(event)` result to exist, the event hash to equal the entry hash and `eventHash(body)`, the event `prev` to equal the entry `prev`, receipt fields to match the capture, and a proof whose Merkle verification against the recorded memo's parsed root and count succeeds for the same `periodStartMs`. With an `rpc`, each memo transaction must be known, error-free, memo-identical, and signed by a payer in `signers`. If `rpc` is `null`, `bundle.memos` is empty, or an RPC call throws, `chain` is reported as `"recorded"` instead of `"checked"`; an RPC exception adds no problem string. In `testkit.ts`, `World.add` links `prev` to the last event with the same `session_id`, recomputes `hash` via `eventHash`, stamps `WRITER_FIELD` unless `writer` is `null`, and appends an hour leaf bucketed by `hourStart(ingestedAt)`. Setting `ledgerDown` makes the fake Greptime methods throw and `emit` return `stored: false`; setting `chainDown` makes the fake runner return code `1` and the fake RPC throw.

## Connections

`packages/mcp-server/src/dataplane/features/ledger/testkit.ts` depends on `@​substrate/ledger` helpers (`formatMemo`, `HOUR_MS`, `hourIso`, `hourStart`, `merkleRootHex`, `Runner`), `zod`, the test-support `stub`, `BlobStore`, `loadConfig`, `eventHash`/`sha256Hex`, Greptime row types, service and event types, the fixtures `event` builder, engine harness types and `testHarness`, `LedgerPorts`, and `ledgerModules`. `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts` depends on `@​substrate/ledger` (`Rpc`, `parseMemo`, `verifyMerkleProofAgainstCommitment`), `canonicalJson`/`eventHash`/`sha256Hex`, `SubstrateEvent`, catalogue `CallInclusionProof`/`ProofBundle` types, and `captureOf` from receipts.

## Review notes

Check that any change to `bundleDigestOf` inputs, receipt-entry selection, or hash recomputation in `verifyBundle` updates all compared commitments together (`bundleDigest`, `expectedDigest`, `tip`, `count`). Check that proof, memo, and receipt bindings still compare the same event id, hash, and `periodStartMs`, and that the `"recorded"` downgrade on RPC failure is not treated as on-chain verification. In `testkit.ts`, check that `World.add` prev-linking, writer stamping, hour bucketing, sorted `hourLeaves`, `anchor` memo/root construction, blob digesting, and the `ledgerDown`/`chainDown` paths still mirror the shapes consumed via `LedgerPorts` and the harness `emit` path.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/ledger/testkit.ts`
- `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts`

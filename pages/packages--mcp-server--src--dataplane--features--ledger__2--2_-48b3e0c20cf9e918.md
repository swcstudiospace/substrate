<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (2/2)","sourcesHash":"77320221798918d9cb3b103211a8ba3c3659b76c0e2dcb7d3abce1e6ee1285b2","sourceSha":"c305f9b68c684e0969fbba9104642c2f983c22b2","sources":["packages/mcp-server/src/dataplane/features/ledger/supplements.ts","packages/mcp-server/src/dataplane/features/ledger/testkit.ts","packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the late-event supplements and checkpoint-chain features for anchored ledger hours, an offline proof-bundle verifier, and in-memory test fakes for them.

## Interface

- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts` exports `supplements(send)`, returning feature `CF-LEDGER-08`, and `checkpoints(ports)`, returning `CF-LEDGER-09`. Also exported are `Supplement`, `SupplementData`, `LinkData`, `supplementMemo`, `originalLeaves`, `supplementProof`, `checkpointHash`, `GENESIS_CHECKPOINT`, `SUPPLEMENT_CREATES_PER_RUN` (12), and `SUPPLEMENT_CHECKS_PER_RUN` (24).
- `originalLeaves(deps, features, periodMs)` returns an hour's leaves filtered to a supplement record's `originalIds`; `supplementProof` returns a Merkle proof plus root, supplement index, and transaction for an event in a supplement, or `null`.
- `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts` exports `verifyBundle(bundle, signers, expectedDigest, rpc?)`, `bundleDigestOf`, and the `Bundle`, `ChainEntry`, and `BundleVerdict` types.
- `packages/mcp-server/src/dataplane/features/ledger/testkit.ts` exports the `World` fake and `OMP`, `OPERATOR`, `SERVER`, `HOUR0`, `PERIOD`, and `PUBKEY` constants for tests.

## Contracts

- `CF-LEDGER-08` creation requires a server caller and an anchored hour whose memo count is at most 6,000 and whose current leaves recompute the anchored root. Its `detect` action requires an uncovered leaf, `supplement` sends the formatted supplement memo through the injected callback before appending the supplement record, and `verify` recomputes the original and every supplement root and requires no uncovered leaves.
- `CF-LEDGER-09` creation requires the supplied memo to equal the hour's anchor memo and to parse as an anchor memo. `link` computes `checkpointHash` as a domain digest of the previous hash and memo, defaulting the previous hash to 64 zeroes, and refuses while a predecessor checkpoint or a reachable uncovered hour is missing. `verify` and `break` use the same chain walk: missing hours, memo mismatches, non-recomputing checkpoint hashes or roots, anchored gaps, missing predecessors, and link loops each produce a named problem. `break` moves to `broken` only when the walk returns a problem; a walk exception returns a read-failure string.
- `verifyBundle` accumulates problems rather than throwing for bundle mismatches: empty signer list, broken `prev` links, tip or count mismatch, digest mismatches against both the recomputed and expected digest, missing or inconsistent receipts, non-recomputing event hashes, and proofs that do not verify against their hour's parsed memo. With an RPC it additionally checks each memo transaction exists, matches, and was signed by a listed signer; without one, or when the RPC throws, the verdict's `chain` is `recorded` instead of `checked`.

## Connections

- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts` depends on `@​substrate/ledger` digest, memo, and Merkle helpers; on `store`, `anchoredHour`, `leafRoot`, `carry`, and rotation helpers from sibling modules; and on the engine's feature, action, creation, and query constructors. Its chain walk calls its own `originalLeaves`, so checkpoint verification inherits supplement filtering.
- `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts` depends only on `@​substrate/ledger`, event hashing helpers, catalogue types, and `captureOf` from receipts.
- `packages/mcp-server/src/dataplane/features/ledger/testkit.ts` wires `ledgerModules` into the engine test harness with fake Greptime, blob, runner, and RPC implementations.

## Review notes

- Check the closure state in `supplements`: `recorded`, `tried`, `held`, and the `sent` carry persist across runs, and the supplement send happens inside a guard while the record append happens in `data`, so guard/data pairing and retry behaviour matter.
- Check sweep bounds together: a 35-second run budget splits across creation, newest-check, and backlog phases with a rotating start phase, while checkpoint sweeps run every 300 seconds and process records in period order.
- In `checkpoints`, confirm `linksOf` excludes only `sealed` records, and that `predecessor` bounded lookback and genesis handling still match the walk's gap checks.
- In `verifyBundle`, confirm callers supply `expectedDigest` and `signers` from outside the bundle, and treat a `recorded` verdict differently from `checked`.
- In `World`, check that `ledgerDown`, `chainDown`, and `leafReadMs` still exercise the failure and timing paths tests rely on.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts`
- `packages/mcp-server/src/dataplane/features/ledger/testkit.ts`
- `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts`

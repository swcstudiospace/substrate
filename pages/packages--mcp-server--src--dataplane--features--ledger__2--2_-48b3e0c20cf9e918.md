<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (2/2)","sourcesHash":"4cf7ba07a615d3390a6fdc4ce265512c331cb40a16c0adcf9f19b4ad99759fed","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/dataplane/features/ledger/supplements.ts","packages/mcp-server/src/dataplane/features/ledger/testkit.ts","packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module covers late-event supplements to anchored hours, hash-linked hourly checkpoints, offline proof-bundle verification, and the in-memory ledger test harness.

## Interface

- In `packages/mcp-server/src/dataplane/features/ledger/supplements.ts`: `supplementMemo(periodMs, supplement, root, count)` formats `substrate:supplement:v1:` memos; `originalLeaves(deps, features, periodMs)` returns an hour's leaves filtered to `SupplementData.originalIds` when a `CF-LEDGER-08` record exists; `supplementProof(deps, features, periodMs, eventId)` returns the Merkle proof plus `root`, `supplement` and `tx`, or `null`; `supplements(send)` builds the `CF-LEDGER-08` `FeatureModule`, where `send(deps, memo)` must return a transaction id; `checkpointHash(prev, memo)` is `domainDigestHex("substrate.checkpoint.v1", [prev, memo])`; `GENESIS_CHECKPOINT` is 64 `"0"` characters; `checkpoints(ports)` builds the `CF-LEDGER-09` `FeatureModule` using `ports.log`.
- In `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts`: `bundleDigestOf(sessionId, chain)` hashes session id, length, tip hash and receipt hashes; `verifyBundle(bundle, signers, expectedDigest, rpc = null)` returns `BundleVerdict` (`ok`, `problems`, `chain`).
- In `packages/mcp-server/src/dataplane/features/ledger/testkit.ts`: actors `OMP`, `OPERATOR`, `SERVER`, constants `HOUR0`, `PERIOD`, `PUBKEY`, and class `World` with `add`, `receipt`, `anchor`, `ports` and `start(ids, options)` returning a `TestHarness` over selected `ledgerModules`.

## Contracts

- `CF-LEDGER-08` creation (server-only, keyed by `hourIso(period_start)`) refuses unless the hour is anchored, `memo.count <​= 20_000`, and current leaves recompute the anchored root; its `data` then throws `the anchor row is gone` if the anchor disappears. `detect` moves `anchored|supplemented -> late-detected` only when uncovered leaves exist. `supplement` moves `late-detected -> supplemented`: the guard calls `send`, stashes the result via the `carry` store, and `data` appends `sent.get(record)`. `verify` moves `supplemented -> verified` only when the original and every supplement recompute by count and `leafRoot`, with zero uncovered leaves left.
- `CF-LEDGER-09` creation enters `sealed`, refusing unless `input.memo` equals the hour's anchor row memo, and throws on `parseMemo` failure. `link` (`sealed -> linked`) refuses while a predecessor checkpoint or a reachable uncovered hour before this hour is missing, then sets `prevCheckpointHash` (`GENESIS_CHECKPOINT` if none), `prevPeriodMs` and `checkpointHash`. `verify` refuses with the first `walk` problem; `break` (`linked -> broken`) proceeds only when `walk` returns a problem, refuses with `the segment recomputes` or `the ledger could not be read`, then re-runs `walk` to store `problem`.
- `walk` detects checkpoint-hash loops, missing anchors, memo mismatch, non-recomputing `checkpointHash`, empty or root-mismatching `originalLeaves`, anchored hours skipped between `prevPeriodMs` and the current hour, and missing previous checkpoints; it stops at a `verified` checkpoint or at `prevPeriodMs === null`.
- `verifyBundle` accumulates problems for: empty `signers`, non-`null` first `prev`, length/tip mismatch, `bundleDigest` mismatching both `bundleDigestOf` and `expectedDigest`, broken `prev` links, receipt count differing from receipt-flagged chain entries, event hash mismatch via `eventHash`, receipt fields mismatching `captureOf`, and Merkle proofs not verifying against the recorded memo's root and count. With an `rpc`, each memo transaction must exist, be unerrored, match and be `payerSigned` by a listed signer; an RPC throw only downgrades `chain` to `"recorded"` without adding a problem. `chain` is `"checked"` only when `rpc !== null` and memos exist.

## Connections

- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts` depends on `@​substrate/ledger` (`domainDigestHex`, `HOUR_MS`, `hourIso`, `merkleProofHex`, `parseMemo`), `zod`, `HourLeaf` from `greptime.ts`, catalogue `CheckpointLink`/`SupplementRoot`, engine types, and `./common.ts` helpers (`anchoredHour`, `carry`, `leafRoot`, `store`, `refusal`, `short`, `step`, `allRecords`, `zHour`).
- `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts` depends on `@​substrate/ledger` (`parseMemo`, `verifyMerkleProofAgainstCommitment`, `Rpc`), `event.ts` (`canonicalJson`, `eventHash`, `sha256Hex`), catalogue `CallInclusionProof`/`ProofBundle`, and `captureOf` from `receipts.ts`.
- `packages/mcp-server/src/dataplane/features/ledger/testkit.ts` depends on `@​substrate/ledger` (`formatMemo`, `merkleRootHex`, `hourStart`, `Runner`), `blob-store.ts`, `config.ts`, `event.ts`, `greptime.ts` row types, `service.ts`, engine `testHarness`/`stub`, `./audit-verify.ts` (`divergencesOffThread`) and `./index.ts` (`ledgerModules`). Its fake Greptime throws `ledger down` when `ledgerDown` is set; `chainDown` makes the runner return code 1 and RPC throw.

## Review notes

- Check changes to `MAX_HOUR_LEAVES` (20,000), `LOOKBACK_MS` (7 days), the `supplements` sweep (60s) and `checkpoints` sweep (300s), and `unhandled`, which starts at `now - LOOKBACK_MS` or just after the newest handled hour.
- Check the guard-to-`data` `carry` hand-off in `supplement` and `break`: both rely on the value stashed or recomputed during their own guard.
- Check `advance` in the `CF-LEDGER-08` sweep: a failed `detect` returns early (running `verify` only from `supplemented`), a successful one falls through to `supplement`.
- Check `predecessor`'s bound at `genesisMs` and `linksOf` excluding `sealed` records, plus sweep ordering oldest-first and its `continue` when `link` fails.
- Check that `verifyBundle` callers (not shown here) pass `signers` and `expectedDigest` from outside the bundle, and that RPC exceptions silently yield `chain: "recorded"` with `ok` still possible.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts`
- `packages/mcp-server/src/dataplane/features/ledger/testkit.ts`
- `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts`

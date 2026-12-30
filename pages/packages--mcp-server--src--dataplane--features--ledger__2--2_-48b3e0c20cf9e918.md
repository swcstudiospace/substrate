<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (2/2)","sourcesHash":"d3b17a67fc6f47ea090a8e1a172bac80a1549bea16a50162f534f982e08b2059","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/features/ledger/supplements.ts","packages/mcp-server/src/dataplane/features/ledger/testkit.ts","packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase adds chain commitments for events arriving after their hour was anchored, links hourly checkpoints into a verifiable chain, verifies exported proof bundles offline, and provides an in-memory ledger world for tests.

## Interface

`packages/mcp-server/src/dataplane/features/ledger/supplements.ts` exports `supplements(send)`, returning feature `CF-LEDGER-08`, and `checkpoints(ports)`, returning `CF-LEDGER-09`. It also exports `SUPPLEMENT_CREATES_PER_RUN` (12), `SUPPLEMENT_CHECKS_PER_RUN` (24), `Supplement`, `SupplementData`, `supplementMemo(periodMs, supplement, root, count)`, `originalLeaves(deps, features, periodMs)`, `supplementProof(deps, features, periodMs, eventId)`, `LinkData`, `GENESIS_CHECKPOINT` (64 zeroes), and `checkpointHash(prev, memo)`. Within the given files, `originalLeaves` is called by the checkpoint `walk`; no caller of `supplementProof` is shown.

`packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts` exports `ChainEntry`, `Bundle`, `bundleDigestOf(sessionId, chain)`, `BundleVerdict`, and `verifyBundle(bundle, signers, expectedDigest, rpc = null)`. No caller is shown in the given files.

`packages/mcp-server/src/dataplane/features/ledger/testkit.ts` exports actors `OMP`, `OPERATOR`, `SERVER`, constants `HOUR0`, `PERIOD`, `PUBKEY`, and `World` with `add`, `receipt`, `anchor`, `ports`, and `start`. `World.start` builds a test harness from `ledgerModules` filtered to the requested feature ids.

## Contracts

For `CF-LEDGER-08`, creation is server-only for an hour that is anchored, whose anchored count is at most 20,000, and whose current leaves are non-empty and recompute the anchored root. The record stores the anchored root, count, the current leaf event ids as `originalIds`, and an empty `supplements` list; its data step throws if the anchor row has disappeared. `detect` moves `anchored` or `supplemented` records to `late-detected` only when leaves exist whose ids are in neither `originalIds` nor any supplement's `lateEventIds`. `supplement` runs only from `late-detected`; its guard computes those uncovered leaves, refuses when there are none, calls the injected `send` with a `supplementMemo`, stashes the resulting supplement through `sent`, and its data step appends `sent.get(record)`. `verify` moves `supplemented` to `verified` only when the original leaves and every supplement's leaves recompute their recorded roots and counts, and no uncovered leaves remain. The `uncovered` query is surface-role and recomputes uncovered ids for every `late-detected` record. `supplementProof` returns null unless a supplement contains the event, its member leaves recompute that supplement's root, and a Merkle proof is built from those leaves; it then returns the proof with that supplement's root, index, and `tx`.

For `CF-LEDGER-09`, creation makes a `sealed` record only when the input memo equals the anchored row's memo for that hour, keyed by hour and a shortened memo; unparsable memos throw in the data step, which leaves `prevCheckpointHash` and `checkpointHash` empty and `prevPeriodMs` null. `link` refuses while the predecessor hour has no checkpoint link, or while an uncovered hour lies between the coverage floor (the predecessor hour or seven days back, whichever is later) and this hour; its data step sets the predecessor hash or `GENESIS_CHECKPOINT` and computes `checkpointHash` as a domain digest over predecessor hash and memo. `verify` requires `walk` to return null. `break` proceeds only when `walk` returns a problem string; when `walk` returns null it refuses, and when `walk` throws it refuses with a read-failure string, while its data step runs `walk` again and stores the result as `problem`. `walk` detects hash loops, missing anchored hours, memo mismatch, non-recomputing checkpoint hashes, original leaves not recomputing the root, anchored hours between a link and its predecessor that are not in the chain, and missing predecessor links by hash; it stops early at links whose hash is in the `verified` set, after confirming that hour is anchored. The `chain` query reports the newest link as head, or `ok` with zero links when none exist.

`verifyBundle` accumulates problem strings rather than throwing for bundle defects: empty signer list, chain not starting with `prev === null`, length or tip mismatch, bundle digest mismatch against either its own chain or `expectedDigest`, broken `prev` links, receipt entries not matching the receipt list or being empty, missing receipt events, event hashes not recomputing via `eventHash`, event `prev` mismatch, receipt fields differing from `captureOf(event)`, missing proofs, and proofs failing `verifyMerkleProofAgainstCommitment` against the parsed memo for the proof's period. With an RPC it fetches each memo transaction as `confirmed` and flags unknown transactions, errored or differing memos, and payers outside `signers` or unsigned; RPC exceptions only downgrade the verdict's `chain` field from `checked` to `recorded` without adding a problem. `bundleDigestOf` hashes the session id, chain length, tip hash, and receipt-entry hashes.

## Connections

`packages/mcp-server/src/dataplane/features/ledger/supplements.ts` depends on `@​substrate/ledger` (`domainDigestHex`, `HOUR_MS`, `hourIso`, `merkleProofHex`, `parseMemo`), `zod`, `HourLeaf` from `greptime.ts`, catalogue types `CheckpointLink` and `SupplementRoot`, engine types and constructors from `engine/types.ts`, `budgetedRotation` and `deadline` from `../rotation.ts`, and helpers from `./common.ts` including `anchoredHour`, `carry`, `leafRoot`, `store`, and `zHour`. `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts` depends on `@​substrate/ledger` (`parseMemo`, `verifyMerkleProofAgainstCommitment`, `Rpc`), `canonicalJson`, `eventHash`, `sha256Hex` from `event.ts`, catalogue proof types, and `captureOf` from `receipts.ts`. `packages/mcp-server/src/dataplane/features/ledger/testkit.ts` depends on `@​substrate/ledger`, `zod`, the test `stub`, `BlobStore`, config loading, event hashing, greptime row types, service and event types, the fixtures `event`, engine harness types and `testHarness`, `divergencesOffThread` from `./audit-verify.ts`, and `ledgerModules` from `./index.ts`.

## Review notes

Check the `supplement` guard's side effect: `send` runs inside the guard and the supplement reaches the record only through the `sent` carry into the data step, so any change to guard/data ordering or retries changes what is sent versus stored. Check the closure state in `supplements` (`recorded`, `tried`) and the sweep budgets — 12 creations, 12 newest checks plus a rotation over the remaining check budget, with 15s, 10s, and 25s deadlines — since these bound which hours ever progress. Check `walk` termination and its seven-day lookback in `predecessor`, the genesis handling when no predecessor exists, and that `break` runs `walk` twice. Check that `verifyBundle` still requires the externally supplied `expectedDigest` and signer list rather than values taken from the bundle, and that RPC failure silently downgrading `chain` to `recorded` is acceptable to callers. Check `World` fidelity when changing it: leaves are sorted by `ingested_at`, `anchorCoverage` derives uncovered hours only from its in-memory `hours` map, and `ledgerDown`/`chainDown` are the only failure switches.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts`
- `packages/mcp-server/src/dataplane/features/ledger/testkit.ts`
- `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts`

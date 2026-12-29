<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (2/2)","sourcesHash":"bd3756891091947bfe9312b5221fe96e425cf1bd29b816ffea7461cb7251285d","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/dataplane/features/ledger/supplements.ts","packages/mcp-server/src/dataplane/features/ledger/testkit.ts","packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase adds late-event supplements and hash-linked hourly checkpoints to anchored ledger hours, verifies proof bundles offline, and provides an in-memory ledger world for tests.

## Interface

In `packages/mcp-server/src/dataplane/features/ledger/supplements.ts`, `supplements(send)` returns the `CF-LEDGER-08` `FeatureModule`; `send(deps, memo)` is invoked with a memo built by exported `supplementMemo(periodMs, supplement, root, count)`. Exported `originalLeaves(deps, features, periodMs)` and `supplementProof(deps, features, periodMs, eventId)` are also used internally by the checkpoint walk. Exported constants are `SUPPLEMENT_CREATES_PER_RUN` (12) and `SUPPLEMENT_CHECKS_PER_RUN` (24); exported types are `Supplement` and `SupplementData`. `checkpoints(ports)` returns the `CF-LEDGER-09` `FeatureModule`, using `ports.log` in its sweep; exported `GENESIS_CHECKPOINT`, `checkpointHash(prev, memo)`, and type `LinkData` support it. `CF-LEDGER-08` exposes query `uncovered`; `CF-LEDGER-09` exposes query `chain`.

In `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts`, `verifyBundle(bundle, signers, expectedDigest, rpc?)` returns `BundleVerdict`; `bundleDigestOf(sessionId, chain)` recomputes the bundle digest. Types `ChainEntry`, `Bundle`, and `BundleVerdict` are exported.

In `packages/mcp-server/src/dataplane/features/ledger/testkit.ts`, `World` plus actors `OMP`, `OPERATOR`, `SERVER` and constants `HOUR0`, `PERIOD`, `PUBKEY` are exported for tests; `World.start(ids, options)` builds a harness over selected ledger modules.

## Contracts

`CF-LEDGER-08` creation refuses unless the hour is anchored, its anchored count is at most 20,000, and current leaves recompute the anchored root; its `data` throws if the anchor row disappears between guard and data. `detect` refuses when no uncovered late leaves exist. `supplement` sends the memo inside its guard before recording the send in a per-module carry, numbering supplements as `supplements.length + 1`. `verify` refuses if original or any supplement leaves fail count/root recomputation, or late leaves remain. `supplementProof` returns `null` when no matching supplement exists or its leaves fail count/root checks. Record lookup, sweep budgets, a `recorded` key set, and a `tried` cursor are held in module-instance state; the hourly pickup reads the 7-day lookback or from the newest handled hour.

`CF-LEDGER-09` creation starts `sealed` and refuses unless the input memo equals the anchored row's memo; `data` throws when `parseMemo` returns `null`. `link` refuses while a predecessor checkpoint or an in-range uncovered hour is pending, then sets `prevCheckpointHash` to the predecessor's hash or `GENESIS_CHECKPOINT` and computes `checkpointHash`. The walk used by `verify`, `break`, and `chain` returns a problem string for loops, missing hours/checkpoints, memo mismatch, non-recomputing checkpoints or roots, and anchored hours skipped between links; it stops at a `verified` checkpoint supplied by `trusted`. `break` catches walk exceptions as an unreadable ledger and otherwise records a second walk's result as `problem`.

`verifyBundle` accumulates problems rather than throwing for bundle mismatches: empty signers, bad chain start/tip/length, digest mismatch against both recomputation and `expectedDigest`, broken `prev` links, missing or mismatched receipts, events whose hash does not recompute, and proofs that do not verify against the recorded memo's root/count. With an RPC it checks each memo transaction; any RPC throw downgrades `chain` from `checked` to `recorded`.

## Connections

`supplements.ts` depends on `@​substrate/ledger` digests, hour helpers, and Merkle proofs, `zod` inputs, `HourLeaf` from `greptime.ts`, catalogue `SupplementRoot`/`CheckpointLink` types, engine feature helpers, `rotation`, and local `common.ts` helpers including `anchoredHour`, `leafRoot`, `store`, and `refusal`. `verify-bundle.ts` depends on `@​substrate/ledger`, event hashing helpers, and `captureOf` from `receipts.ts`, and no server or ledger port. `testkit.ts` wires `World` to config loading, blob storage, the engine test harness, `divergencesOffThread`, and `ledgerModules`.

## Review notes

Check changes to sweep budgets, the 7-day lookback, `RECENT_RECORDS`, and the newest-first plus rotation split in the 60-second `CF-LEDGER-08` sweep, since `recorded` and `tried` persist across runs. Check that `supplement`'s guard-side send and carry hand-off stay paired, and that `originalLeaves` filtering remains the basis for checkpoint root checks. In `CF-LEDGER-09`, re-check predecessor selection across anchored rows and existing links, genesis handling, and gap detection in `walk`. In `verify-bundle.ts`, check that `expectedDigest` remains independent of the bundle and that RPC failures only downgrade `chain`, not `ok`.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts`
- `packages/mcp-server/src/dataplane/features/ledger/testkit.ts`
- `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts`

<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (2/2)","sourcesHash":"e53044b597de475bf6b8714053a48db5cfe628adc0a06444a777bd019fd27136","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/dataplane/features/ledger/supplements.ts","packages/mcp-server/src/dataplane/features/ledger/testkit.ts","packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase tracks late ledger events for anchored hours, links hourly checkpoints into a verifiable chain, verifies exported proof bundles offline, and supplies in-memory fixtures for ledger tests.

## Interface

- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts` exports `SUPPLEMENT_CREATES_PER_RUN` (`12`), `SUPPLEMENT_CHECKS_PER_RUN` (`24`), `Supplement`, `SupplementData`, `supplementMemo`, `originalLeaves`, `supplementProof`, `LinkData`, `GENESIS_CHECKPOINT`, `checkpointHash`, and the feature factories `supplements(send)` (`CF-LEDGER-08`) and `checkpoints(ports)` (`CF-LEDGER-09`). Within the given sources, `walk` calls `originalLeaves`; no caller of `supplementProof` is shown.
- `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts` exports `ChainEntry`, `Bundle`, `bundleDigestOf`, `BundleVerdict`, and `verifyBundle(bundle, signers, expectedDigest, rpc = null)`. No caller is shown in the given sources.
- `packages/mcp-server/src/dataplane/features/ledger/testkit.ts` exports actors `OMP`, `OPERATOR`, `SERVER`, constants `HOUR0`, `PERIOD`, `PUBKEY`, and `World`, whose `ports()` and `start(ids, options)` methods build fakes and a filtered test harness.

## Contracts

- `CF-LEDGER-08` creation is server-only, takes a strict `{period_start}` hour input, and refuses when the hour is unanchored, its anchored count exceeds `6_000`, or current leaves are empty or no longer recompute the anchored root. Created data stores the anchored root, count, and `originalIds`; it throws if the anchor row disappears between guard and data.
- `detect` moves `anchored`/`supplemented` to `late-detected` only when leaves exist outside `originalIds` and all recorded supplements. `supplement` moves `late-detected` to `supplemented`, calls `send` with `supplementMemo(...)`, stashes the result via `carry`, and appends it in `data`. `verify` moves `supplemented` to `verified` only when the original and every supplement recompute by count and root, and no uncovered leaves remain. `supplementProof` returns `null` when no matching supplement exists or its leaves fail count/root recomputation.
- The `CF-LEDGER-08` sweep runs every 60 seconds over `pickUp`, `checkNewest`, and `checkBacklog` in rotating start order, bounded by a 35 s run deadline plus 15 s/10 s/25 s part deadlines, at most 12 creations per run, and 7-day lookback logic in `unhandled`.
- `CF-LEDGER-09` creation is server-only in state `sealed`; it refuses unless the supplied memo equals the anchored row's memo, and throws when `parseMemo` returns `null`. `link` refuses while a predecessor checkpoint or a reachable uncovered hour is missing, then sets `prevCheckpointHash` to the predecessor hash or `GENESIS_CHECKPOINT` (64 zeroes) and `checkpointHash = domainDigestHex("substrate.checkpoint.v1", [prev, memo])`. `verify` requires `walk` to return `null`; `break` refuses when `walk` recomputes clean or throws, otherwise records the `walk` problem. `walk` detects loops, missing hours, memo mismatch, hash non-recomputation, root mismatch via `originalLeaves`, anchored gaps between links, and missing predecessor checkpoints, stopping at verified links or genesis.
- `verifyBundle` accumulates problems rather than throwing for: empty `signers`, non-genesis chain start, count/tip mismatch, `bundleDigestOf` mismatch against either the bundle or `expectedDigest`, broken `prev` links, receipt-count mismatch or zero receipts, missing/mismatched receipt events or proofs, and proofs that do not verify against the recorded memo. With an RPC it also flags unknown transactions, memo/error mismatch, and untrusted signers; an RPC exception only downgrades `chain` from `"checked"` to `"recorded"` without adding a problem.

## Connections

- `supplements.ts` depends on `@​substrate/ledger` (`domainDigestHex`, `HOUR_MS`, `hourIso`, `merkleProofHex`, `parseMemo`), `zod`, `HourLeaf` from `greptime.ts`, catalogue types, engine feature primitives, `budgetedRotation`/`deadline` from `rotation.ts`, and helpers from `common.ts` including `store`, `anchoredHour`, `leafRoot`, `carry`, and `step`.
- `verify-bundle.ts` depends on `@​substrate/ledger` (`Rpc`, `parseMemo`, `verifyMerkleProofAgainstCommitment`), `canonicalJson`/`eventHash`/`sha256Hex` from `event.ts`, catalogue proof types, and `captureOf` from `receipts.ts`.
- `testkit.ts` depends on `@​substrate/ledger`, config, blob store, event hashing, Greptime row types, engine testing, `divergencesOffThread`, and `ledgerModules` from `index.ts`.

## Review notes

- Check the closure state in `supplements`: the `held` leaf-read map is shared only per `item`, while `recorded`, `tried`, and sweep start index persist across runs; changes can cause stale-hour skips or repeated reads.
- Check ordering in `supplement`: `send` and `sent.put` happen in the guard, and `data` reads `sent.get(record)`; a failure between them changes what is persisted.
- Check `advance`: when `detect` fails on a `supplemented` record it tries `verify` and returns, otherwise it proceeds to `supplement`.
- Check `break` in `checkpoints`: `walk` runs once in the guard and again in `data`, so results can differ between the two reads.
- Check `verifyBundle` callers supply `expectedDigest` and `signers` from outside the bundle, and note that RPC failure changes only the `chain` label.
- Check `World` fidelity when fixtures change: `ledgerDown` makes Greptime fakes throw, `chainDown` makes the runner return code `1` and RPC throw, `leafReadMs` advances `now` during `hourLeaves`, and `start` filters `ledgerModules` to the requested ids.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts`
- `packages/mcp-server/src/dataplane/features/ledger/testkit.ts`
- `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts`

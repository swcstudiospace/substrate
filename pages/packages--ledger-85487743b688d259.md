<!-- openwiki:v1 {"module":"packages/ledger","sourcesHash":"7f0ec1727e84881340f85300a225b20352af704531e1641f68a623d42883f770","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/ledger/src/devnet-reset.ts","packages/ledger/src/evm-rpc.ts","packages/ledger/src/heads.ts","packages/ledger/src/index.ts","packages/ledger/src/memo.ts","packages/ledger/src/merkle-proof.ts","packages/ledger/src/merkle.ts","packages/ledger/src/period.ts","packages/ledger/src/rpc.ts","packages/ledger/src/signer-set.ts","packages/ledger/src/solana.ts"]} -->
# packages/ledger

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides primitives for building, writing, and verifying hourly Merkle anchors on Solana devnet and an EVM testnet.

## Interface

`packages/ledger/src/index.ts` re-exports the public surface. `packages/ledger/src/merkle.ts` exports `merkleRoot`, `merkleRootHex`, `hexToBytes`, and `bytesToHex`; `packages/ledger/src/merkle-proof.ts` adds `merkleAuditPath`, `verifyAuditPath`, `merkleProofHex`, `verifyMerkleProofHex`, `verifyMerkleProofAgainstCommitment`, and `domainDigestHex`. `packages/ledger/src/memo.ts` exports `formatMemo`, `formatMemoV2`, `parseMemo`, `stripListingPrefix`, and the memo prefixes, regexes, and program IDs. `packages/ledger/src/heads.ts` exports `headRecordHash` and `headsRoot`; `packages/ledger/src/period.ts` exports `HOUR_MS`, `hourStart`, `hourEnd`, `hourIso`, `isClosed`, and `closedHours`. `packages/ledger/src/devnet-reset.ts` exports `classifyChainEvidence` and its status and verdict constants. `packages/ledger/src/rpc.ts` exports `createRpc`, `assertDevnetRpcUrl`, and `bs58decode` for Solana reads; `packages/ledger/src/solana.ts` exports argv builders and `execFileRunner` for the Solana CLI. `packages/ledger/src/evm-rpc.ts` exports `createEvmRpc`, `assertEvmChain`, `assertEvmRpcUrl`, calldata conversion, and `cast` argv builders. `packages/ledger/src/signer-set.ts` exports signer-set parsing, `acceptsSigner`, and rotation derivation. Internal callers include `heads.ts` using `merkle.ts`, `rpc.ts` using `memo.ts`, and `solana.ts` and `evm-rpc.ts` using `parseMemo`.

## Contracts

`merkleRoot` and `merkleAuditPath` throw on empty input; hex helpers and root functions reject non-lowercase or wrong-length hashes. `verifyAuditPath` returns `false` for inconsistent index, size, path length, or root, while the hex proof functions throw on malformed hashes, indexes, or sizes and return `false` for well-formed proofs that do not verify. `verifyMerkleProofAgainstCommitment` additionally requires `proof.size` to equal `commitment.count`. `headRecordHash` and `headsRoot` throw on empty graph or event IDs, non-hour periods, non-positive counts, malformed hashes, empty record lists, mixed periods, and duplicate graph/session pairs. Memo formatting throws on non-hour periods, malformed roots, and counts below 1; `parseMemo` returns `null` for text that is not exactly a v1 or v2 memo, for non-round-tripping ISO periods, and for unsafe counts. `classifyChainEvidence` throws `TypeError` for malformed input, then applies its checks in fixed order: unread genesis, differing genesis, unreachable signature lookup, finalized or confirmed, then age-based handling of `processed` and `not-found` using `YOUNG_ANCHOR_GRACE_MS`. Solana RPC calls retry transport, HTTP, and malformed-response failures up to the configured attempts, throw `RpcError` after exhaustion, and throw immediately on a JSON-RPC error object; a missing transaction returns `null`. EVM RPC calls throw `EvmRpcError` on invalid URLs, HTTP failure, malformed replies, RPC errors, unavailable blocks, mainnet chain IDs, unexpected chain IDs, and genesis mismatches. Signer-set parsing throws `SignerSetError` with `rule` and `path` for invalid JSON, shape, keys, keys decoding to other than 32 bytes, time ranges, labels, more than 16 entries, and overlapping windows for one key. `acceptsSigner` instead returns `{ ok: false, reason }` for invalid keys, invalid block times, unknown keys, and times outside all windows. `signerSetFromRotationEvents` throws `TypeError` when `options.authorize` is not a function; individual bad events are collected in `issues` rather than thrown.

## Connections

`packages/ledger/src/heads.ts` depends on hashing and roots from `packages/ledger/src/merkle.ts` and `HOUR_MS` from `packages/ledger/src/period.ts`. `packages/ledger/src/memo.ts` depends on `period.ts`; `packages/ledger/src/rpc.ts` depends on memo program IDs and listing-prefix stripping from `memo.ts`; `packages/ledger/src/signer-set.ts` depends on `bs58decode` from `rpc.ts`. `packages/ledger/src/merkle.ts` and `packages/ledger/src/merkle-proof.ts` use `Bun.CryptoHasher`. `packages/ledger/src/solana.ts` uses Node `child_process` and `path`; `packages/ledger/src/evm-rpc.ts` uses Node `path`, `fetch`, and `AbortSignal.timeout`. Both RPC modules send JSON-RPC over HTTP and shape-check responses locally.

## Review notes

Check any change to classification order in `packages/ledger/src/devnet-reset.ts`, because earlier branches mask later signature states. Check Merkle split, leaf/node prefixes, proof path ordering, and size binding together across `merkle.ts` and `merkle-proof.ts`. Check memo regexes against hour formatting and the heads-root field. Check signer windows as half-open intervals, deterministic sorting, duplicate handling, and the required `authorize` predicate. Check URL validation differences deliberately: Solana allows `http:` and `https:` while rejecting non-devnet host names, whereas EVM allows `https:` plus loopback `http:` only. Check that CLI builders still validate memo, address or pubkey, chain ID, absolute paths, and amounts before constructing argv.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/corpus/proof.ts`
- `scripts/greptime-smoke.ts`
- `scripts/ledger-read-eval/run.ts`

## Files

- `packages/ledger/src/devnet-reset.ts`
- `packages/ledger/src/evm-rpc.ts`
- `packages/ledger/src/heads.ts`
- `packages/ledger/src/index.ts`
- `packages/ledger/src/memo.ts`
- `packages/ledger/src/merkle-proof.ts`
- `packages/ledger/src/merkle.ts`
- `packages/ledger/src/period.ts`
- `packages/ledger/src/rpc.ts`
- `packages/ledger/src/signer-set.ts`
- `packages/ledger/src/solana.ts`

<!-- openwiki:v1 {"module":"packages/ledger","sourcesHash":"5bb02ca1600d8536880dbe98439305814b5c2be0f3a143a018ea40ced0804e19","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/ledger/src/devnet-reset.ts","packages/ledger/src/evm-rpc.ts","packages/ledger/src/heads.ts","packages/ledger/src/index.ts","packages/ledger/src/memo.ts","packages/ledger/src/merkle-proof.ts","packages/ledger/src/merkle.ts","packages/ledger/src/period.ts","packages/ledger/src/rpc.ts","packages/ledger/src/signer-set.ts","packages/ledger/src/solana.ts"]} -->
# packages/ledger

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This package provides pure primitives for hashing hourly event sets, formatting and reading anchor memos, classifying chain evidence, and building Solana and EVM RPC and CLI calls.

## Interface

`packages/ledger/src/index.ts` re-exports the public surface of the other files. `packages/ledger/src/merkle.ts` exports `sha256`, `merkleRoot`, `merkleRootHex`, `hexToBytes`, and `bytesToHex`. `packages/ledger/src/merkle-proof.ts` exports `merkleAuditPath`, `verifyAuditPath`, `merkleProofHex`, `verifyMerkleProofHex`, `verifyMerkleProofAgainstCommitment`, `domainDigestHex`, and `MerkleProofHex`. `packages/ledger/src/memo.ts` exports `formatMemo`, `formatMemoV2`, `parseMemo`, `stripListingPrefix`, `MEMO_PREFIX`, `MEMO_PREFIX_V2`, `MEMO_RE`, `MEMO_V2_RE`, `MEMO_PROGRAM_IDS`, `Memo`, and `MemoV2`. `packages/ledger/src/heads.ts` exports `headRecordHash`, `headsRoot`, and `GraphHeadRecord`; `packages/ledger/src/period.ts` exports `HOUR_MS`, `hourStart`, `hourEnd`, `hourIso`, `isClosed`, and `closedHours`. `packages/ledger/src/devnet-reset.ts` exports `classifyChainEvidence`, `SIGNATURE_STATUSES`, `CHAIN_VERDICTS`, `YOUNG_ANCHOR_GRACE_MS`, and its input and result types. `packages/ledger/src/rpc.ts` exports `createRpc`, `assertDevnetRpcUrl`, `bs58decode`, `RpcError`, `RpcUrlError`, and the `Rpc` types; `packages/ledger/src/solana.ts` exports argv builders, `parseSignature`, `execFileRunner`, constants, and runner types. `packages/ledger/src/evm-rpc.ts` exports `createEvmRpc`, `assertEvmChain`, `assertEvmRpcUrl`, address and hash checks, calldata converters, `cast` argv builders, `parseCastTxHash`, network constants, and `EvmRpcError`. `packages/ledger/src/signer-set.ts` exports signer-set parsing, acceptance, rotation-event construction and derivation, constants, types, and `SignerSetError`. Internal calls shown include `heads.ts` calling `merkle.ts`, `memo.ts` calling `period.ts`, `rpc.ts` and `solana.ts` calling `memo.ts`, `evm-rpc.ts` calling `parseMemo`, and `signer-set.ts` calling `bs58decode` from `rpc.ts`.

## Contracts

`merkleRoot` and `merkleAuditPath` throw on empty input; hex roots require exactly 64 lowercase hex characters. `verifyAuditPath` returns `false` for out-of-range or inconsistent proofs, while the hex wrappers throw on malformed hashes, indexes, sizes, or path elements. `verifyMerkleProofAgainstCommitment` additionally requires `proof.size === commitment.count`. Memo formatting requires a whole UTC hour, a 64-hex root, and a positive safe-integer count; `parseMemo` returns `null` for non-matching text and requires the ISO period to round-trip. `headsRoot` throws on empty input, mixed periods, duplicate graph/session pairs, and invalid record fields. `classifyChainEvidence` throws `TypeError` for malformed input, then checks missing genesis, differing genesis, unreachable signature lookup, finalized/confirmed status, and the 120,000 ms young-anchor window in that order. `parseSignerSet` and `parseRotationPayload` throw `SignerSetError` for invalid JSON shape, keys, keys' windows, overlaps, and counts; `signerSetFromRotationEvents` throws `TypeError` without an `authorize` function and otherwise reports unapplied rotations in `issues`. RPC URL validators throw before use; Solana and EVM builders throw on non-absolute tool paths, invalid memos or addresses, disallowed amounts, and listed mainnet chain IDs.

## Connections

The code depends on `Bun.CryptoHasher` for SHA-256, `TextEncoder` for canonical encodings, Node `node:path` and `node:child_process` in the CLI helpers, and caller-supplied or global `fetch` in both RPC clients. Solana reads use JSON-RPC methods including `getTransaction`, `getSignaturesForAddress`, `getBalance`, and `getGenesisHash`; EVM reads use `eth_chainId`, `eth_getBlockByNumber`, transaction, receipt, and count methods. Writes are represented as argv for the Solana CLI and Foundry `cast`; execution is through the `Runner` abstraction in `solana.ts`.

## Review notes

Check any change to classification order in `devnet-reset.ts`, the split rule and `0x00`/`0x01` prefixes in the Merkle code, and proof-size binding in `merkle-proof.ts`. Check memo regexes against hour alignment and count parsing, head-record canonical JSON and sorting, and half-open signer windows. Check RPC changes for retry versus immediate-error behaviour, response-shape validation, URL restrictions, error-message contents, and timeout handling. Check rotation changes for deterministic ordering, duplicate event IDs, authorization handling, and deterministic `issues` ordering.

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

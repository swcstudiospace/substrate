<!-- openwiki:v1 {"module":"packages/ledger","sourcesHash":"daac1ae30eab5362c097e5872e65db24c8501433d675d14a19e0dc5470ce064e","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/ledger/src/devnet-reset.ts","packages/ledger/src/evm-rpc.ts","packages/ledger/src/heads.ts","packages/ledger/src/index.ts","packages/ledger/src/memo.ts","packages/ledger/src/merkle-proof.ts","packages/ledger/src/merkle.ts","packages/ledger/src/period.ts","packages/ledger/src/rpc.ts","packages/ledger/src/signer-set.ts","packages/ledger/src/solana.ts"]} -->
# packages/ledger

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This package provides pure primitives for building, formatting, reading back, and verifying hourly anchors on Solana devnet and an EVM testnet.

## Interface

`packages/ledger/src/index.ts` re-exports the public surface; no external call sites are shown in the given sources.

- `packages/ledger/src/merkle.ts`: `bytesToHex`, `hexToBytes`, `merkleRoot`, `merkleRootHex`; `packages/ledger/src/merkle-proof.ts`: `domainDigestHex`, `merkleAuditPath`, `merkleProofHex`, `verifyAuditPath`, `verifyMerkleProofAgainstCommitment`, `verifyMerkleProofHex`, type `MerkleProofHex`.
- `packages/ledger/src/memo.ts`: `formatMemo`, `formatMemoV2`, `parseMemo`, `stripListingPrefix`, constants `MEMO_PREFIX`, `MEMO_PREFIX_V2`, `MEMO_RE`, `MEMO_V2_RE`, `MEMO_PROGRAM_IDS`, types `Memo`, `MemoV2`; `packages/ledger/src/period.ts`: `HOUR_MS`, `closedHours`, `hourEnd`, `hourIso`, `hourStart`, `isClosed`; `packages/ledger/src/heads.ts`: `headRecordHash`, `headsRoot`, type `GraphHeadRecord`.
- `packages/ledger/src/rpc.ts`: `assertDevnetRpcUrl`, `bs58decode`, `createRpc`, `RpcError`, `RpcUrlError`, types `AddressMemo`, `Commitment`, `Rpc`, `RpcOptions`, `TransactionMemo`; `packages/ledger/src/solana.ts`: `execFileRunner`, `keygenPath`, `parseSignature`, `pubkeyArgv`, `transferMemoArgv`, constants `AMOUNT_ONE_LAMPORT`, `AMOUNT_ZERO`, `SOLANA_CLI_DEFAULT`, types `Runner`, `RunResult`, `TransferMemoInput`.
- `packages/ledger/src/devnet-reset.ts`: `classifyChainEvidence`, `CHAIN_VERDICTS`, `SIGNATURE_STATUSES`, `YOUNG_ANCHOR_GRACE_MS`, types `ChainEvidence`, `ChainEvidenceInput`, `ChainVerdict`, `SignatureStatus`; `packages/ledger/src/signer-set.ts`: `acceptsSigner`, `buildSignerRotateEvent`, `isBase58Pubkey`, `parseRotationPayload`, `parseSignerSet`, `signerSetFromRotationEvents`, `SignerSetError`, related constants and types.
- `packages/ledger/src/evm-rpc.ts`: `assertEvmChain`, `assertEvmRpcUrl`, `calldataToMemo`, `castAddressArgv`, `castSendArgv`, `createEvmRpc`, `isEvmAddress`, `isEvmHash`, `memoToCalldata`, `parseCastTxHash`, `CAST_DEFAULT`, `EVM_MAINNET_CHAIN_IDS`, `EVM_NETWORKS`, `EvmRpcError`, types `CastSigner`, `EvmNetwork`, `EvmReceipt`, `EvmRpc`, `EvmTransaction`.

Internal calls shown include `headsRoot` calling `headRecordHash` and `merkleRootHex`, `transferMemoArgv` and `castSendArgv` calling `parseMemo`, and `signer-set.ts` calling `bs58decode` from `rpc.ts`.

## Contracts

- `packages/ledger/src/merkle.ts` throws on empty leaf input; `merkleRootHex` and proof helpers throw unless hashes are exactly 64 lowercase hex characters. Leaf hashing prepends `0x00`, node hashing prepends `0x01`, and splits use the largest power of two strictly below the leaf count.
- `packages/ledger/src/memo.ts` formatting throws unless the period is a whole UTC hour, roots are 64 lowercase hex, and count is a positive safe integer. `parseMemo` returns `null` for non-matching text and requires the parsed ISO timestamp to round-trip.
- `packages/ledger/src/heads.ts` throws on empty input, mixed periods, duplicate `(graphId, sessionId)` pairs, non-positive counts, malformed hex fields, or empty `graphId`/`headEventId`; records are sorted by code-unit order on `graphId`, then `sessionId` before hashing.
- `packages/ledger/src/merkle-proof.ts`: `verifyAuditPath` and `verifyMerkleProofHex` return `false` for well-formed proofs that do not verify; malformed hex, index, or size inputs throw. `verifyMerkleProofAgainstCommitment` additionally requires `proof.size === commitment.count`.
- `packages/ledger/src/devnet-reset.ts` `classifyChainEvidence` throws `TypeError` for empty `expectedGenesis`, non-string/non-null `observedGenesis`, unknown `signatureStatus`, or non-finite times. Verdict precedence in code is: null genesis, then genesis mismatch, then `unreachable` status, then `finalized`/`confirmed`, then age compared against `YOUNG_ANCHOR_GRACE_MS` (`120_000`) for `processed`/`not-found`.
- `packages/ledger/src/rpc.ts` `createRpc` calls `assertDevnetRpcUrl` first; transport, HTTP, non-JSON, and malformed JSON-RPC replies are retried up to `attempts` with `sleep(backoffMs)` between attempts, while a JSON-RPC `error` object throws `RpcError` without retry in that call path. `transactionMemo` throws `RpcError` when account keys or instructions are not arrays, and takes memo text only from an instruction whose `programId` is in `MEMO_PROGRAM_IDS`.
- `packages/ledger/src/evm-rpc.ts` `createEvmRpc` calls `assertEvmRpcUrl`, which throws `EvmRpcError` for non-https URLs except http to loopback, userinfo, query/fragment, or a hostname matching `mainnet`. Response fields are checked with `quantity`, `text`, and `parseTransaction`; malformed values throw `EvmRpcError`. `assertEvmChain` throws on a chain id in `EVM_MAINNET_CHAIN_IDS`, a mismatched chain id, or a mismatched genesis hash. `castSendArgv` throws for a non-EVM address, a memo rejected by `parseMemo`, or a mainnet chain id.
- `packages/ledger/src/solana.ts` `transferMemoArgv` throws unless the CLI and keypair paths are absolute, amount is `AMOUNT_ZERO` or `AMOUNT_ONE_LAMPORT`, the pubkey matches its base58 pattern, the RPC URL starts with `http:​//` or `https:​//`, and the memo passes `parseMemo` or a supplied `memoValid`. `parseSignature` throws when stdout is not JSON or lacks a base58 signature matching its pattern.
- `packages/ledger/src/signer-set.ts` `parseSignerSet` throws `SignerSetError` with `rule` and `path` for non-JSON, non-array, non-object, unknown/missing keys, bad pubkey/time/label values, more than `SIGNER_SET_MAX_ENTRIES` (16) entries, inverted windows, or overlapping windows for the same pubkey. `signerSetFromRotationEvents` throws `TypeError` when `options.authorize` is not a function; individual invalid, unauthorized, out-of-bounds, duplicate, overlapping, or capacity-exceeding events are collected in `issues` rather than thrown.

## Connections

Internal dependencies run from `packages/ledger/src/heads.ts` to `merkle.ts` and `period.ts`, from `packages/ledger/src/memo.ts` to `period.ts`, from `packages/ledger/src/rpc.ts` to `memo.ts`, from `packages/ledger/src/signer-set.ts` to `rpc.ts`, and from `packages/ledger/src/solana.ts` and `packages/ledger/src/evm-rpc.ts` to `memo.ts`; `merkle-proof.ts` depends on `merkle.ts`.

Runtime dependencies shown are `Bun.CryptoHasher` in `merkle.ts` and `merkle-proof.ts`, the global `fetch` (or injected `fetchImpl`) in `rpc.ts` and `evm-rpc.ts`, `AbortSignal.timeout` in both RPC clients, `Bun.sleep` as the default sleep in `rpc.ts`, and `node:child_process` `execFile`, `node:path`, and `Buffer` in `solana.ts` and `evm-rpc.ts`.

## Review notes

- Check any change to `classifyChainEvidence` in `packages/ledger/src/devnet-reset.ts` against the full precedence order and the clamped age calculation `Math.max(0, nowMs - anchoredAtMs)`.
- Check Merkle changes preserve the `0x00`/`0x01` prefixes, the split rule, lowercase-hex rejection, and the distinction between throwing on malformed proof shape and returning `false` on failed verification.
- Check memo, heads, and period changes together: hour alignment, anchored regexes, round-trip ISO parsing, duplicate-pair rejection, and deterministic record ordering all feed the same root.
- Check signer-set changes preserve half-open window tests (`valid_from_ms <​= t <​ valid_until_ms`), per-pubkey overlap rejection, the required `authorize` predicate, deterministic candidate ordering, and `issues` sorting.
- Check RPC and CLI changes for error-text differences visible in code: `packages/ledger/src/rpc.ts` slices response text into failure messages, `packages/ledger/src/solana.ts` quotes up to 200 characters of CLI output in `parseSignature` errors, while `packages/ledger/src/evm-rpc.ts` error constructors shown use method names, HTTP status, RPC error codes, or fixed strings.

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

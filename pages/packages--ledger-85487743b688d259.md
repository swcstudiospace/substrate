<!-- openwiki:v1 {"module":"packages/ledger","sourcesHash":"b3e91a8f328b28d5243ff4860dca5e8a542be3914b7925a740eb6560bdae964b","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/ledger/src/devnet-reset.ts","packages/ledger/src/evm-rpc.ts","packages/ledger/src/heads.ts","packages/ledger/src/index.ts","packages/ledger/src/memo.ts","packages/ledger/src/merkle-proof.ts","packages/ledger/src/merkle.ts","packages/ledger/src/period.ts","packages/ledger/src/rpc.ts","packages/ledger/src/signer-set.ts","packages/ledger/src/solana.ts"]} -->
# packages/ledger

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides pure anchoring primitives for hourly event commitments, chain read-back, and anchor transaction construction.

## Interface

`packages/ledger/src/index.ts` re-exports all public names below; no external call sites are shown in the given sources.

- `packages/ledger/src/merkle.ts`: `merkleRoot`, `merkleRootHex`, `hexToBytes`, `bytesToHex`. `packages/ledger/src/merkle-proof.ts`: `merkleAuditPath`, `verifyAuditPath`, `merkleProofHex`, `verifyMerkleProofHex`, `verifyMerkleProofAgainstCommitment`, `domainDigestHex`, `MerkleProofHex`.
- `packages/ledger/src/period.ts`: `HOUR_MS`, `hourStart`, `hourEnd`, `hourIso`, `isClosed`, `closedHours`. `packages/ledger/src/memo.ts`: `formatMemo`, `formatMemoV2`, `parseMemo`, `stripListingPrefix`, `MEMO_PREFIX`, `MEMO_PREFIX_V2`, `MEMO_RE`, `MEMO_V2_RE`, `MEMO_PROGRAM_IDS`, `Memo`, `MemoV2`. `packages/ledger/src/heads.ts`: `headRecordHash`, `headsRoot`, `GraphHeadRecord`.
- `packages/ledger/src/devnet-reset.ts`: `classifyChainEvidence`, `SIGNATURE_STATUSES`, `CHAIN_VERDICTS`, `YOUNG_ANCHOR_GRACE_MS`, `ChainEvidenceInput`, `ChainEvidence`, `SignatureStatus`, `ChainVerdict`.
- `packages/ledger/src/rpc.ts`: `createRpc`, `assertDevnetRpcUrl`, `bs58decode`, `Rpc`, `RpcOptions`, `RpcError`, `RpcUrlError`, `Commitment`, `TransactionMemo`, `AddressMemo`. `packages/ledger/src/solana.ts`: `transferMemoArgv`, `pubkeyArgv`, `keygenPath`, `parseSignature`, `execFileRunner`, `SOLANA_CLI_DEFAULT`, `AMOUNT_ZERO`, `AMOUNT_ONE_LAMPORT`, `Runner`, `RunResult`, `TransferMemoInput`.
- `packages/ledger/src/evm-rpc.ts`: `createEvmRpc`, `assertEvmRpcUrl`, `assertEvmChain`, `isEvmAddress`, `isEvmHash`, `memoToCalldata`, `calldataToMemo`, `castAddressArgv`, `castSendArgv`, `parseCastTxHash`, `EVM_NETWORKS`, `EVM_MAINNET_CHAIN_IDS`, `CAST_DEFAULT`, `EvmRpc`, `EvmTransaction`, `EvmReceipt`, `CastSigner`, `EvmRpcError`, `EvmNetwork`.
- `packages/ledger/src/signer-set.ts`: `parseSignerSet`, `acceptsSigner`, `isBase58Pubkey`, `parseRotationPayload`, `buildSignerRotateEvent`, `signerSetFromRotationEvents`, `SignerSetError`, plus rotation and limit constants and types.

Internal calls shown: `packages/ledger/src/heads.ts` calls `merkleRootHex` and `sha256`; `packages/ledger/src/evm-rpc.ts` and `packages/ledger/src/solana.ts` call `parseMemo`; `packages/ledger/src/signer-set.ts` calls `bs58decode`; `packages/ledger/src/rpc.ts` calls `MEMO_PROGRAM_IDS` and `stripListingPrefix`.

## Contracts

- `classifyChainEvidence` in `packages/ledger/src/devnet-reset.ts` validates input with `TypeError`, then returns in order: `chain-unreachable` if `observedGenesis` is `null`, `reset-suspected` if it differs from `expectedGenesis`, `chain-unreachable` if `signatureStatus` is `unreachable`, `ok` for `finalized`/`confirmed`, otherwise `chain-unreachable` when `max(0, nowMs - anchoredAtMs) <​ YOUNG_ANCHOR_GRACE_MS` (120000) else `signature-missing`.
- `merkleRoot` and `merkleAuditPath` throw on empty input; `merkleRootHex` and proof helpers throw on non-64-lowercase-hex entries. `verifyAuditPath` returns `false` for out-of-range or inconsistent inputs; `verifyMerkleProofHex` throws on malformed shape and returns `false` for a well-formed non-verifying proof. `verifyMerkleProofAgainstCommitment` additionally requires `proof.size === commitment.count`.
- `headRecordHash` throws unless `graphId` and `headEventId` are non-empty, `periodStartMs` is a whole hour, `count >= 1`, and roots are 64 lowercase hex; `sessionId` may be `""`. `headsRoot` throws on empty input, mixed `periodStartMs`, or duplicate `(graphId, sessionId)`, and sorts by code-unit order on `graphId` then `sessionId`.
- `formatMemo`/`formatMemoV2` throw on non-hour period, non-64-hex root, or `count <​ 1`; `parseMemo` returns `null` unless the anchored v1/v2 regex matches, the ISO period round-trips, and count is a safe integer.
- `createRpc` retries transport, HTTP, and non-JSON or malformed JSON-RPC failures up to `attempts` with `sleep(backoffMs)` between attempts, and throws `RpcError` without retrying a JSON-RPC error object. `transactionMemo` takes memo text only from an instruction whose `programId` is in `MEMO_PROGRAM_IDS`. `assertDevnetRpcUrl` throws `RpcUrlError` for non-http(s), userinfo, fragment, or a hostname matching `/mainnet|testnet/i`.
- `assertEvmRpcUrl` throws `EvmRpcError` for non-https except http to loopback, userinfo, query/fragment, or a hostname matching `/mainnet/i`. `assertEvmChain` throws on a chain id in `EVM_MAINNET_CHAIN_IDS`, a mismatched chain id, or mismatched genesis hash. EVM quantities must be safe integers; transaction `value` is compared as text for `zeroValue`. `blockTransactions` throws when the block is `null`.
- `parseSignerSet` throws `SignerSetError` with `rule` and `path` for non-JSON, non-array, unknown/missing keys, bad types, out-of-range values, more than 16 entries, or overlapping windows for the same pubkey. `acceptsSigner` returns `{ok: false, reason}` instead of throwing. `signerSetFromRotationEvents` throws `TypeError` without an `authorize` function, collects per-event failures in `issues`, sorts candidates by `(effective_from_ms, event_id, canonical payload)`, and applies each `event_id` once.
- `transferMemoArgv` throws unless the CLI and keypair paths are absolute, amount is `AMOUNT_ZERO` or `AMOUNT_ONE_LAMPORT`, the memo passes `parseMemo` or a supplied `memoValid`, and the pubkey matches its base58 pattern. `parseSignature` throws when stdout is not JSON or lacks a matching signature.

## Connections

`packages/ledger/src/merkle.ts` and `packages/ledger/src/merkle-proof.ts` use `Bun.CryptoHasher`; `packages/ledger/src/rpc.ts` defaults `sleep` to `Bun.sleep`. Both RPC clients use `fetch` with `AbortSignal.timeout`. `packages/ledger/src/solana.ts` uses `node:child_process` `execFile` and `node:path`; `packages/ledger/src/evm-rpc.ts` uses `node:path` and builds argv for the `cast` binary without executing it in the shown code.

## Review notes

- Check any change to classification order or grace boundary in `packages/ledger/src/devnet-reset.ts`, the split rule and `0x00`/`0x01` prefixes in `packages/ledger/src/merkle.ts`, and proof size binding in `packages/ledger/src/merkle-proof.ts`.
- Check sorting, duplicate, and same-period rules in `packages/ledger/src/heads.ts`, memo regex and round-trip checks in `packages/ledger/src/memo.ts`, and URL, mainnet, and genesis gates in `packages/ledger/src/rpc.ts` and `packages/ledger/src/evm-rpc.ts`.
- Check that signer rotation still requires `authorize`, preserves half-open windows, and reports rather than throws per-event failures in `packages/ledger/src/signer-set.ts`; check argv construction and output parsing in `packages/ledger/src/solana.ts` and `packages/ledger/src/evm-rpc.ts`.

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

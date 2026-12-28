<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (1/2)","sourcesHash":"acc96601259f9b6ac1d5063061890258d72ada99baae12adeac65c5114cd1c09","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/ledger/anchors.ts","packages/mcp-server/src/dataplane/features/ledger/audit.ts","packages/mcp-server/src/dataplane/features/ledger/bundles.ts","packages/mcp-server/src/dataplane/features/ledger/chain.ts","packages/mcp-server/src/dataplane/features/ledger/chunks.ts","packages/mcp-server/src/dataplane/features/ledger/common.ts","packages/mcp-server/src/dataplane/features/ledger/index.ts","packages/mcp-server/src/dataplane/features/ledger/onchain.ts","packages/mcp-server/src/dataplane/features/ledger/privacy.ts","packages/mcp-server/src/dataplane/features/ledger/proofs.ts","packages/mcp-server/src/dataplane/features/ledger/receipts.ts","packages/mcp-server/src/dataplane/features/ledger/signed.ts","packages/mcp-server/src/dataplane/features/ledger/snark.ts","packages/mcp-server/src/dataplane/features/ledger/supplements.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the ledger features for hourly anchoring, inclusion proofs, receipts, audit commitments, and retention as state-machine modules registered with the dataplane engine.

## Interface

- `packages/mcp-server/src/dataplane/features/ledger/index.ts` exports `ledgerModules(ports)` and `LEDGER_MODULES`; `ledgerModules` builds a shared `memoSender` and returns `receipts`, `gaps`, `signedReceipts()`, `proofs(ports)`, `subroots(send)`, `chainLegs(ports)`, `auditHeads`, `supplements(send)`, `checkpoints(ports)`, `backlog`, `snarkBatches(ports)`, `rootRegistry(ports)`, `bundles()`, `blinded`, `spool`, and `chunkSeals(ports)` in that order.
- `packages/mcp-server/src/dataplane/features/ledger/anchors.ts` exports `chainLegs(ports)` (CF-LEDGER-06), `backlog` (CF-LEDGER-10), `LegData`, `BacklogData`, `LEG_OVERDUE_MS`, `FAILURES_BEFORE_FAILING`, `LAG_SLO_MS`, and `AT_RISK_MS`.
- `packages/mcp-server/src/dataplane/features/ledger/audit.ts` exports `auditHeads` (CF-LEDGER-07), `AUDIT_HEAD_ACTION`, `HeadData`, and `divergence(path, seq, hash)`.
- `packages/mcp-server/src/dataplane/features/ledger/bundles.ts` exports `bundles()` (CF-LEDGER-13); `packages/mcp-server/src/dataplane/features/ledger/chain.ts` exports `anchorRpc(ports, deps)` and `memoSender(ports)`; `packages/mcp-server/src/dataplane/features/ledger/chunks.ts` exports `chunkSeals(ports)` (CF-LEDGER-16), `SealData`, and `RETENTION_MS`.
- `packages/mcp-server/src/dataplane/features/ledger/common.ts` exports `LedgerPorts`, `defaultPorts()`, validators `zId`/`zDigest`/`zRepo`/`zHour`/`noInput`, and helpers `short`, `describe`, `refusal`, `store`, `anchoredHour`, `leafRoot`, `locate`, `sessionEvents`, `sessionEvent`, `sessionEnded`, `surfaceWriter`, `sessionOwner`, `foreignSession`, `sessionReadRefusal`, `operatorWriter`, `operatorRead`, `allRecords`, `step`, and `carry`, used across the other files in this module.
- `packages/mcp-server/src/dataplane/features/ledger/onchain.ts` exports `snarkBatches(ports)` (CF-LEDGER-11), `rootRegistry(ports)` (CF-LEDGER-12), `SnarkData`, and `RegistryData`; `packages/mcp-server/src/dataplane/features/ledger/snark.ts` exports `SnarkPort`, `SnarkProof`, `SnarkStatement`, `publicSignals`, and `externalSnark(deps)`.
- `packages/mcp-server/src/dataplane/features/ledger/privacy.ts` exports `blinded` (CF-LEDGER-14), `blindCommitment(salt, content)`, and `BlindedData`; `packages/mcp-server/src/dataplane/features/ledger/proofs.ts` exports `proofs(ports)` (CF-LEDGER-04), `subroots(send)` (CF-LEDGER-05), `txRefs`, `proveCall`, `checkProof`, `ProofData`, `ProofCheck`, `HourSession`, `subrootLeaf`, `subrootMemo`, `hourSessions`, and `SubrootData`.
- `packages/mcp-server/src/dataplane/features/ledger/receipts.ts` exports `receipts` (CF-LEDGER-01), `gaps` (CF-LEDGER-02), `spool` (CF-LEDGER-15), `ReceiptData`, `SpoolData`, `QUEUE_CAPACITY`, `REORDER_WINDOW_MS`, and `REPLAY_WINDOW_MS`; `packages/mcp-server/src/dataplane/features/ledger/signed.ts` exports `signedReceipts()` (CF-LEDGER-03), `verifyIngestReceipt`, `signerList`, and `SignedData`.
- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts` exports `supplements(send)` (CF-LEDGER-08), `checkpoints(ports)` (CF-LEDGER-09), `originalLeaves`, `supplementProof`, `supplementMemo`, `GENESIS_CHECKPOINT`, `checkpointHash`, `SupplementData`, and `LinkData`.

## Contracts

- Guards wrapped in `refusal` in `packages/mcp-server/src/dataplane/features/ledger/common.ts` convert a thrown dependency error into a refusal string; `store(deps)` throws when `deps.substrate.greptime` is null or undefined, and `anchoredHour` throws when an anchor row's memo does not parse.
- `carry` in `packages/mcp-server/src/dataplane/features/ledger/common.ts` passes values from a guard to the `data` step of the same move keyed by feature, key, and version, evicts the oldest entry at 256 entries, and throws if `get` is called for a record the guard did not populate.
- CF-LEDGER-06 in `packages/mcp-server/src/dataplane/features/ledger/anchors.ts` moves legs `disabled`/`misconfigured` → `pending` → `landed` or `failing`; `failing` requires no landed row plus either `FAILURES_BEFORE_FAILING` server-written warnings (Solana) or consecutive RPC probe failures (EVM), or an hour end older than `LEG_OVERDUE_MS`. CF-LEDGER-10 moves `healthy` → `lagging` → `at-risk` → `breached`, gated on `LAG_SLO_MS`, `AT_RISK_MS`, and `ANCHOR_LOOKBACK_MS` against `store(deps).anchorForPeriod`.
- CF-LEDGER-13 in `packages/mcp-server/src/dataplane/features/ledger/bundles.ts` throws above 500 session events in `assemble`, requires the supplied `bundle_digest` to equal the computed digest, and only reaches `complete` when every receipt has a proof; `verify` runs `verifyBundle` from `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts` (referenced but not shown here).
- CF-LEDGER-16 in `packages/mcp-server/src/dataplane/features/ledger/chunks.ts` limits reads to `tool_call_receipts`, throws above 20,000 rows, archives only when the stored copy recomputes to the sealed root, and drops only after `RETENTION_MS` with the chunk unchanged since archiving; `compare` distinguishes `same`, `inserted`, and `changed`, treating rows removed by CF-LAKEHOUSE-03 records in `EXECUTING`/`EXPIRED` state as expired rather than changed.
- CF-LEDGER-11 in `packages/mcp-server/src/dataplane/features/ledger/onchain.ts` refuses creation when `ports.snark` is null or not ready, requires a second operator's approval before `verify`, and rejects when recomputed roots or public signals disagree. CF-LEDGER-12 requires the configured EVM chain to match `chain_id` and pass `assertEvmChain` before `cast` calls, and refuses `register` when the contract already holds a different root.
- Receipt, gap, and spool features in `packages/mcp-server/src/dataplane/features/ledger/receipts.ts` filter to events whose stamped writer matches the session surface; CF-LEDGER-01 drops oldest `observed` records beyond `QUEUE_CAPACITY`, and CF-LEDGER-02 only opens gaps whose following receipt is older than `REORDER_WINDOW_MS` or the session has ended.

## Connections

- All files depend on `feature`, `action`, `creation`, `query`, `walkLedger`, `walkRecords`, and `writerOf` from `packages/mcp-server/src/dataplane/features/ledger/../../engine/types.ts` (shown as `../../engine/types.ts`) and on catalogue types from `../../catalogue/ledger.ts`.
- `packages/mcp-server/src/dataplane/features/ledger/common.ts` depends on `@​substrate/ledger`, `zod`, `node:path`, the blob store, operator-surface config, event hashing, Greptime types, and redaction; ledger reads go through `store(deps)` and `walkLedger`.
- Chain access goes through `LedgerPorts`: `runner` for `solana`/`cast`/`snarkjs`, `fetch` for RPC, `env`, `log`, `blobs(deps)` for archives and proof artefacts, and `snark` for CF-LEDGER-11.

## Review notes

- Check any change to `legConfig`, `sessionOwner`, `sessionReadRefusal`, or writer checks in `packages/mcp-server/src/dataplane/features/ledger/privacy.ts` and `packages/mcp-server/src/dataplane/features/ledger/signed.ts`, since read and create access is decided there and in each feature's `read` field.
- Check sweep intervals and the record states each sweep advances, plus idempotent re-creation via `context.features.create`, since several sweeps rely on replaying an existing key being a no-op.
- Check uses of `carry` where a guard performs a side effect (sending a memo, storing a blob, probing an endpoint) that the `data` step then assumes happened.
- Check hour-boundary arithmetic (`zHour`, `hourStart`/`hourEnd`, `INGEST_LAG_MS`, lookback windows) and the 500-event and 20,000-row limits when changing bundle, chunk, or backlog logic.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/ledger/anchors.ts`
- `packages/mcp-server/src/dataplane/features/ledger/audit.ts`
- `packages/mcp-server/src/dataplane/features/ledger/bundles.ts`
- `packages/mcp-server/src/dataplane/features/ledger/chain.ts`
- `packages/mcp-server/src/dataplane/features/ledger/chunks.ts`
- `packages/mcp-server/src/dataplane/features/ledger/common.ts`
- `packages/mcp-server/src/dataplane/features/ledger/index.ts`
- `packages/mcp-server/src/dataplane/features/ledger/onchain.ts`
- `packages/mcp-server/src/dataplane/features/ledger/privacy.ts`
- `packages/mcp-server/src/dataplane/features/ledger/proofs.ts`
- `packages/mcp-server/src/dataplane/features/ledger/receipts.ts`
- `packages/mcp-server/src/dataplane/features/ledger/signed.ts`
- `packages/mcp-server/src/dataplane/features/ledger/snark.ts`
- `packages/mcp-server/src/dataplane/features/ledger/supplements.ts`

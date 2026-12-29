<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (1/2)","sourcesHash":"585c93ab70a666826cdd0845c4e19cd0c2f4422d604506a63e5796ee786715cc","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/dataplane/features/ledger/anchors.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts","packages/mcp-server/src/dataplane/features/ledger/audit.ts","packages/mcp-server/src/dataplane/features/ledger/bundles.ts","packages/mcp-server/src/dataplane/features/ledger/chain.ts","packages/mcp-server/src/dataplane/features/ledger/chunks.ts","packages/mcp-server/src/dataplane/features/ledger/common.ts","packages/mcp-server/src/dataplane/features/ledger/index.ts","packages/mcp-server/src/dataplane/features/ledger/onchain.ts","packages/mcp-server/src/dataplane/features/ledger/privacy.ts","packages/mcp-server/src/dataplane/features/ledger/proofs.ts","packages/mcp-server/src/dataplane/features/ledger/receipts.ts","packages/mcp-server/src/dataplane/features/ledger/signed.ts","packages/mcp-server/src/dataplane/features/ledger/snark.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the ledger feature records for anchored hours, receipts, proofs, audit heads, bundles, chunk seals, and on-chain registries in the dataplane.

## Interface

- `packages/mcp-server/src/dataplane/features/ledger/index.ts` exports `ledgerModules(ports)` and `LEDGER_MODULES`; the former returns sixteen feature modules in a fixed order, the latter from `defaultPorts()`.
- `packages/mcp-server/src/dataplane/features/ledger/anchors.ts` exports `chainLegs(ports)` (`CF-LEDGER-06`), `backlog` (`CF-LEDGER-10`), `LEG_OVERDUE_MS`, `FAILURES_BEFORE_FAILING`, `LAG_SLO_MS`, `AT_RISK_MS`, `LegData`, and `BacklogData`.
- `packages/mcp-server/src/dataplane/features/ledger/receipts.ts` exports `receipts` (`CF-LEDGER-01`), `gaps` (`CF-LEDGER-02`), `spool` (`CF-LEDGER-15`), `QUEUE_CAPACITY`, `REORDER_WINDOW_MS`, `REPLAY_WINDOW_MS`, and `ReceiptData`/`SpoolData`.
- `packages/mcp-server/src/dataplane/features/ledger/signed.ts` exports `signedReceipts()` (`CF-LEDGER-03`), `verifyIngestReceipt`, `signerList`, and `SignedData`; `packages/mcp-server/src/dataplane/features/ledger/proofs.ts` exports `proofs(ports)` (`CF-LEDGER-04`), `subroots(send)` (`CF-LEDGER-05`), `proveCall`, `checkProof`, `txRefs`, `hourSessions`, `subrootLeaf`, and `subrootMemo`.
- `packages/mcp-server/src/dataplane/features/ledger/audit.ts` exports `auditHeads(ports)` (`CF-LEDGER-07`), `AUDIT_HEAD_ACTION`, and `HeadData`; `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts` exports `divergences`, `divergencesOffThread`, `CommittedHead`, and `VerifyRequest`; `packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts` posts one `divergences(workerData)` result to `parentPort`.
- `packages/mcp-server/src/dataplane/features/ledger/onchain.ts` exports `snarkBatches(ports)` (`CF-LEDGER-11`) and `rootRegistry(ports)` (`CF-LEDGER-12`); `packages/mcp-server/src/dataplane/features/ledger/bundles.ts` exports `bundles()` (`CF-LEDGER-13`); `packages/mcp-server/src/dataplane/features/ledger/privacy.ts` exports `blinded` (`CF-LEDGER-14`), `blindCommitment`, and `BlindedData`; `packages/mcp-server/src/dataplane/features/ledger/chunks.ts` exports `chunkSeals(ports)` (`CF-LEDGER-16`), `RETENTION_MS`, and `SealData`.
- `packages/mcp-server/src/dataplane/features/ledger/common.ts` exports `LedgerPorts`, `defaultPorts`, `zId`, `zDigest`, `zRepo`, `zHour`, `noInput`, `short`, `describe`, `refusal`, `store`, `anchoredHour`, `leafRoot`, `locate`, `sessionEvents`, `sessionEvent`, `sessionEnded`, `surfaceWriter`, `sessionOwner`, `foreignSession`, `sessionReadRefusal`, `operatorWriter`, `operatorRead`, `allRecords`, `step`, and `carry`.
- `packages/mcp-server/src/dataplane/features/ledger/chain.ts` exports `anchorRpc` and `memoSender`; `packages/mcp-server/src/dataplane/features/ledger/snark.ts` exports `externalSnark`, `publicSignals`, `SnarkPort`, `SnarkProof`, and `SnarkStatement`.

## Contracts

- Creations and actions re-check external facts in guards: anchor rows, memo parsing, hour membership, session ownership or repository scope, configuration, on-chain state, blob contents, or HITL answers. `refusal` in `common.ts` converts a thrown dependency error into a refusal string.
- `store()` throws when the Greptime client is absent; `anchoredHour()` throws when an anchor row's memo does not parse; `carry.get()` throws when the corresponding guard did not `put` a value. `carry` is keyed by feature, key, and version and evicts the oldest entry at 256 entries.
- State advances only through declared `from` states and roles. Sweeps call `step`, which tries actions in order and returns the first successful record or `null`.
- Numeric limits in the code include: two hours for `LEG_OVERDUE_MS` and `LAG_SLO_MS`, three failures for `FAILURES_BEFORE_FAILING`, 500 events per bundle in `bundles.ts`, 20,000 rows per chunk read in `chunks.ts`, 256 queued receipts in `receipts.ts`, and ninety days for `RETENTION_MS`.
- Failure surfaces differ by feature: `CF-LEDGER-10`'s backlog query returns `{status: "unknown", error}` on exception, `checkProof` distinguishes `match`, `mismatch`, and `unchecked`, and `divergences` repeats its walk only when the first report fails without `brokenAt`. `divergencesOffThread` rejects on worker `error` or on `exit` before a message.
- `memoSender` deduplicates concurrent sends by memo string and returns an existing confirmed memo signature from `addressMemos` before invoking the runner.

## Connections

- All features are built through `feature`, `creation`, `action`, and `query` from `packages/mcp-server/src/dataplane/features/ledger/../../engine/types.ts` as imported in each file, with types from the ledger catalogue.
- Ledger and anchor reads go through `store(deps)` to the Greptime client, `walkLedger`, `walkRecords`, and `deps.substrate.emit`. Session and receipt helpers also use `captureOf`, `liveSessions`, and event hashing from neighbouring modules.
- External access is injected via `LedgerPorts`: `runner`, `fetch`, `env`, `log`, `blobs`, `auditDivergences`, and `snark`. Implementations call Solana and EVM RPC helpers, `cast` and `solana` command runners, `snarkjs`, TimescaleDB through `deps.sql`, and the HITL bus through `deps.substrate.index`.

## Review notes

- Check any changed threshold against its uses across files, especially `ANCHOR_LOOKBACK_MS`, `INGEST_LAG_MS`, hour boundaries from `zHour`, and sweep intervals of 60, 300, 600, and 3600 seconds.
- Check guard/data pairs that communicate through `carry`: the guard must `put` under the same record version that `data` later `get`s.
- Check ownership and repository checks on every new read path: several features use `operatorRead`, `scopeRead`, record `owner`, `record.repo`, `sessionOwner`, or `sessionReadRefusal`, and they are not interchangeable.
- Check SQL construction in `chunks.ts`: table and column names come from the `HYPERTABLES` constant while range values are parameters, and `drop` re-verifies the archive copy and retention before calling `drop_chunks`.
- Check that state-machine additions handle replay: creations use deterministic keys, several sweeps and observers re-create existing records, and `advance`/`advanceBacklog` bound or order repeated transitions explicitly.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/ledger/anchors.ts`
- `packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts`
- `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts`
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

<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (1/2)","sourcesHash":"3ef767e81c44e11aabafbebfe4b3d688fe99d9be87528a8e9b1048fa2c4961e9","sourceSha":"c305f9b68c684e0969fbba9104642c2f983c22b2","sources":["packages/mcp-server/src/dataplane/features/ledger/anchors.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts","packages/mcp-server/src/dataplane/features/ledger/audit.ts","packages/mcp-server/src/dataplane/features/ledger/bundles.ts","packages/mcp-server/src/dataplane/features/ledger/chain.ts","packages/mcp-server/src/dataplane/features/ledger/chunks.ts","packages/mcp-server/src/dataplane/features/ledger/common.ts","packages/mcp-server/src/dataplane/features/ledger/index.ts","packages/mcp-server/src/dataplane/features/ledger/onchain.ts","packages/mcp-server/src/dataplane/features/ledger/privacy.ts","packages/mcp-server/src/dataplane/features/ledger/proofs.ts","packages/mcp-server/src/dataplane/features/ledger/receipts.ts","packages/mcp-server/src/dataplane/features/ledger/signed.ts","packages/mcp-server/src/dataplane/features/ledger/snark.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the ledger dataplane features that track receipts, inclusion proofs, hourly anchoring, audit heads, proof bundles, chunk seals, and related commitments as stateful feature records.

## Interface

`packages/mcp-server/src/dataplane/features/ledger/index.ts` exports `ledgerModules(ports)` and `LEDGER_MODULES`, assembling in order: `receipts`, `gaps`, `signedReceipts()`, `proofs(ports)`, `subroots(send)`, `chainLegs(ports)`, `auditHeads(ports)`, `supplements(send)`, `checkpoints(ports)`, `backlog`, `snarkBatches(ports)`, `rootRegistry(ports)`, `bundles()`, `blinded`, `spool`, `chunkSeals(ports)`, where `send` is `memoSender(ports)` from `packages/mcp-server/src/dataplane/features/ledger/chain.ts`. Feature factories and values are exported from `packages/mcp-server/src/dataplane/features/ledger/anchors.ts` (`chainLegs`, `backlog`, `LEG_OVERDUE_MS`, `FAILURES_BEFORE_FAILING`, `LAG_SLO_MS`, `AT_RISK_MS`), `packages/mcp-server/src/dataplane/features/ledger/audit.ts` (`auditHeads`, `AUDIT_HEAD_ACTION`), `packages/mcp-server/src/dataplane/features/ledger/bundles.ts` (`bundles`), `packages/mcp-server/src/dataplane/features/ledger/chunks.ts` (`chunkSeals`, `RETENTION_MS`), `packages/mcp-server/src/dataplane/features/ledger/onchain.ts` (`snarkBatches`, `rootRegistry`), `packages/mcp-server/src/dataplane/features/ledger/privacy.ts` (`blinded`, `blindCommitment`), `packages/mcp-server/src/dataplane/features/ledger/proofs.ts` (`proofs`, `subroots`, `proveCall`, `checkProof`, `txRefs`, `hourSessions`, `subrootLeaf`, `subrootMemo`), `packages/mcp-server/src/dataplane/features/ledger/receipts.ts` (`receipts`, `gaps`, `spool`, `QUEUE_CAPACITY`, `REORDER_WINDOW_MS`, `REPLAY_WINDOW_MS`), and `packages/mcp-server/src/dataplane/features/ledger/signed.ts` (`signedReceipts`, `verifyIngestReceipt`, `signerList`). `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts` exports `divergences` and `divergencesOffThread`; `packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts` posts the result of one `divergences` call to `parentPort`. `packages/mcp-server/src/dataplane/features/ledger/common.ts` exports `LedgerPorts`, `defaultPorts`, validators `zId`/`zDigest`/`zRepo`/`zHour`/`noInput`, and helpers `store`, `anchoredHour`, `anchorGate`, `locate`, `sessionEvents`, `sessionEvent`, `sessionEnded`, `sessionOwner`, `foreignSession`, `sessionReadRefusal`, `allRecords`, `step`, `carry`, `refusal`, `describe`, `short`, `leafRoot`. `packages/mcp-server/src/dataplane/features/ledger/snark.ts` exports `externalSnark`, `publicSignals`, and the `SnarkPort`/`SnarkProof`/`SnarkStatement` types.

## Contracts

Guards return `null` to allow or a string to refuse; `refusal` in `packages/mcp-server/src/dataplane/features/ledger/common.ts` converts a thrown dependency error into a refusal, and `store` throws when no Greptime client is configured. `anchoredHour` throws when an anchor row's memo does not parse. `zHour` requires a timestamp parseable to a whole UTC hour; `zDigest` requires 64 lowercase hex characters. In `packages/mcp-server/src/dataplane/features/ledger/anchors.ts`, a leg becomes `failing` after `FAILURES_BEFORE_FAILING` (3) server-warning failures or EVM probe failures, or when unlanded `LEG_OVERDUE_MS` (2 hours) after hour end; CF-LEDGER-10 creation refuses open or already anchored hours, `lag` requires exceeding `LAG_SLO_MS`, `breach` requires exceeding `ANCHOR_LOOKBACK_MS` while still unanchored. `packages/mcp-server/src/dataplane/features/ledger/bundles.ts` throws above 500 session events and refuses creation when the supplied digest does not equal the assembled `bundleDigest`, when there are no receipts, or on repository mismatch. `packages/mcp-server/src/dataplane/features/ledger/chunks.ts` reads at most `MAX_ROWS + 1` rows and throws above `MAX_ROWS` (20,000); `archive` and `drop` require the recomputed root to equal `contentRoot`, and `drop` additionally requires `RETENTION_MS` elapsed and `compare` returning `"same"`. `packages/mcp-server/src/dataplane/features/ledger/receipts.ts` drops oldest `observed` receipts beyond `QUEUE_CAPACITY` (256) via the `drop` guard recounting the queue. `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts` retries the walk only when the first report fails without naming a record, and returns per-head strings for missing or rewritten records, otherwise `null`.

## Connections

Code depends on `@​substrate/ledger` and `@​substrate/audit` for memo parsing, merkle roots/proofs, hour arithmetic, RPC clients, and audit verification; on `zod` for input schemas; and on engine types from `../../engine/types.ts` (`feature`, `creation`, `action`, `query`, `walkLedger`, `walkRecords`, `writerOf`). External access goes through `LedgerPorts`: `runner`, `fetch`, `env`, `log`, `blobs`, `auditDivergences`, and `snark`, with defaults built in `defaultPorts`. Ledger reads go through `store(deps)` to the Greptime client; configuration is read from `deps.config` (Solana, EVM anchor, audit path, artefact directory, handoff keys). Internal cross-uses include `bundles` calling `proveCall` and `signerList`, `proofs` calling `supplementProof`/`originalLeaves`, and `signed`/`privacy` sharing writer and session helpers from `packages/mcp-server/src/dataplane/features/ledger/common.ts`.

## Review notes

Check every changed `action` for its `from` states, target state, `role`, and guard/data pairing, especially moves that rely on `carry` (keyed by feature, key, and record version, capped at 256 entries) to hand guard-computed values to `data`. Check record `key` construction and `repo` propagation, since reads scope by repository, owner, or surface. Check hour-boundary arithmetic (`hourStart`, `hourEnd`, `hourIso`, `Date.parse` on inputs) and sweep intervals and budgets in each `sweep`, plus in-memory state that resets per factory call: `probeFailures` in `chainLegs`, `diverged` and `verifiedAt` in `auditHeads`, the module-level `sweptTo` in `packages/mcp-server/src/dataplane/features/ledger/receipts.ts`, and the `WeakMap` owner cache in `packages/mcp-server/src/dataplane/features/ledger/common.ts`. In `packages/mcp-server/src/dataplane/features/ledger/chunks.ts`, verify any new hypertable entry added to `HYPERTABLES`, since its names are interpolated into SQL text.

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

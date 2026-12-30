<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (1/2)","sourcesHash":"52f9ab5f2607957a549d61b3c32fecaba2791745f9f9ab8009e23a10dc1932e9","sourceSha":"c8e06b5326be623c8bc197ef17949b7925fb6271","sources":["packages/mcp-server/src/dataplane/features/ledger/anchors.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts","packages/mcp-server/src/dataplane/features/ledger/audit.ts","packages/mcp-server/src/dataplane/features/ledger/bundles.ts","packages/mcp-server/src/dataplane/features/ledger/chain.ts","packages/mcp-server/src/dataplane/features/ledger/chunks.ts","packages/mcp-server/src/dataplane/features/ledger/common.ts","packages/mcp-server/src/dataplane/features/ledger/index.ts","packages/mcp-server/src/dataplane/features/ledger/onchain.ts","packages/mcp-server/src/dataplane/features/ledger/privacy.ts","packages/mcp-server/src/dataplane/features/ledger/proofs.ts","packages/mcp-server/src/dataplane/features/ledger/receipts.ts","packages/mcp-server/src/dataplane/features/ledger/signed.ts","packages/mcp-server/src/dataplane/features/ledger/snark.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the ledger dataplane features as stateful records for receipts, gaps, signing, proofs, anchoring, audit heads, bundles, privacy, spool reconciliation, and chunk seals.

## Interface

`packages/mcp-server/src/dataplane/features/ledger/index.ts` exports `ledgerModules(ports)` and `LEDGER_MODULES`, assembling `receipts`, `gaps`, `signedReceipts()`, `proofs(ports)`, `subroots(send)`, `chainLegs(ports)`, `auditHeads(ports)`, `supplements(send)`, `checkpoints(ports)`, `backlog`, `snarkBatches(ports)`, `rootRegistry(ports)`, `bundles()`, `blinded`, `spool`, and `chunkSeals(ports)`, where `send` is `memoSender(ports)`.

`packages/mcp-server/src/dataplane/features/ledger/common.ts` exports `LedgerPorts`, `defaultPorts()`, validators `zId`, `zDigest`, `zRepo`, `zHour`, `noInput`, and helpers including `store`, `anchoredHour`, `anchorGate`, `locate`, `sessionEvents`, `sessionOwner`, `foreignSession`, `sessionReadRefusal`, `allRecords`, `step`, `carry`, `refusal`, `describe`, `short`, and `leafRoot`. `packages/mcp-server/src/dataplane/features/ledger/anchors.ts` exports `chainLegs(ports)` for `CF-LEDGER-06`, `backlog` for `CF-LEDGER-10`, `LEG_OVERDUE_MS`, `FAILURES_BEFORE_FAILING`, `LAG_SLO_MS`, and `AT_RISK_MS`. `packages/mcp-server/src/dataplane/features/ledger/audit.ts` exports `auditHeads(ports)` and `AUDIT_HEAD_ACTION`; `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts` exports `divergences` and `divergencesOffThread`, run by `packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts` via `parentPort`/`workerData`. `packages/mcp-server/src/dataplane/features/ledger/proofs.ts` exports `proofs(ports)`, `subroots(send)`, `proveCall`, `checkProof`, `txRefs`, `hourSessions`, `subrootLeaf`, and `subrootMemo`. `packages/mcp-server/src/dataplane/features/ledger/receipts.ts` exports `receipts`, `gaps`, `spool`, `QUEUE_CAPACITY`, `REORDER_WINDOW_MS`, and `REPLAY_WINDOW_MS`. `packages/mcp-server/src/dataplane/features/ledger/signed.ts` exports `signedReceipts()`, `signerList`, and `verifyIngestReceipt`. `packages/mcp-server/src/dataplane/features/ledger/bundles.ts` exports `bundles()`; `packages/mcp-server/src/dataplane/features/ledger/privacy.ts` exports `blinded` and `blindCommitment`; `packages/mcp-server/src/dataplane/features/ledger/chunks.ts` exports `chunkSeals(ports)` and `RETENTION_MS`; `packages/mcp-server/src/dataplane/features/ledger/onchain.ts` exports `snarkBatches(ports)` and `rootRegistry(ports)`; `packages/mcp-server/src/dataplane/features/ledger/chain.ts` exports `anchorRpc` and `memoSender`; `packages/mcp-server/src/dataplane/features/ledger/snark.ts` exports `externalSnark` and `publicSignals`.

## Contracts

Records move only through declared `action` transitions with `from` states, roles, and guards. `refusal` in `packages/mcp-server/src/dataplane/features/ledger/common.ts` converts a thrown dependency error into a refusal string prefixed `a dependency is unavailable:`; `store` throws when the greptime client is absent. `carry` throws `the move's guard did not run` if a data step reads a value the guard did not `put`, keyed by feature, key, and version.

`zHour` requires a timestamp parseable to a whole UTC hour; `zDigest` requires 64 lowercase hex characters. `CF-LEDGER-06` legs require config enablement to leave `disabled`, a landed anchor row and parseable memo to `land`, and repeated warnings, repeated EVM probe failures, or `LEG_OVERDUE_MS` elapsed to `fail`. `CF-LEDGER-10` creation requires a closed, unanchored hour; `lag`, `risk`, and `breach` require elapsed thresholds against `LAG_SLO_MS`, `AT_RISK_MS`, and `ANCHOR_LOOKBACK_MS` plus continued unanchored status. `CF-LEDGER-16` sealing requires the chunk interval ended; `archive` requires the recomputed root to equal `contentRoot` and the stored copy to recompute to the same root; `drop` requires `RETENTION_MS`, a verified archive copy, and unchanged rows. `CF-LEDGER-01` drops oldest `observed` records only beyond `QUEUE_CAPACITY`. `divergences` repeats a walk only when the first report fails without `brokenAt`, and returns per-head strings for missing or rewritten records.

## Connections

Features depend on `../../engine/types.ts` for `feature`, `creation`, `action`, `query`, `walkLedger`, `walkRecords`, and `writerOf`; on `@​substrate/ledger` for memo parsing, merkle roots and proofs, EVM RPC, and hour helpers; on `@​substrate/audit` in audit verification; and on `zod` for input schemas. `LedgerPorts` supplies `runner`, `fetch`, `env`, `log`, `blobs`, `auditDivergences`, and `snark`, with `defaultPorts()` wiring `execFileRunner`, a local blob store under the artefacts directory, `divergencesOffThread`, and `externalSnark`.

## Review notes

Check role and writer checks on every creation, action, query, and `observe` handler, especially surface ownership via `sessionOwner`, `foreignSession`, and `sessionReadRefusal`. Check sweep intervals and replay behaviour: several sweeps create records for discovered hours, sessions, or chunks and then call `step` or `act`, so duplicate creation and already-advanced states must remain no-ops. Check that guards performing writes, such as memo sending, proof storage, chunk archiving, and `drop_chunks`, are not re-run in ways that duplicate effects. Check threshold changes against `hourEnd`, `hourStart`, and `Date.parse` inputs, and check `carry` usage where a guard computes values consumed by the following data step.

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

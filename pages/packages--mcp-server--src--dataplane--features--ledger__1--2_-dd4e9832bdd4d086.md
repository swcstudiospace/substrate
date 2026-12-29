<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (1/2)","sourcesHash":"3f8e6de9ce974aa79f827ac4e89438fa30be13149ee2285ad899e9775193bdf1","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/dataplane/features/ledger/anchors.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts","packages/mcp-server/src/dataplane/features/ledger/audit.ts","packages/mcp-server/src/dataplane/features/ledger/bundles.ts","packages/mcp-server/src/dataplane/features/ledger/chain.ts","packages/mcp-server/src/dataplane/features/ledger/chunks.ts","packages/mcp-server/src/dataplane/features/ledger/common.ts","packages/mcp-server/src/dataplane/features/ledger/index.ts","packages/mcp-server/src/dataplane/features/ledger/onchain.ts","packages/mcp-server/src/dataplane/features/ledger/privacy.ts","packages/mcp-server/src/dataplane/features/ledger/proofs.ts","packages/mcp-server/src/dataplane/features/ledger/receipts.ts","packages/mcp-server/src/dataplane/features/ledger/signed.ts","packages/mcp-server/src/dataplane/features/ledger/snark.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the ledger dataplane features that record tool-call receipts, prove their inclusion in anchored hourly roots, and track anchoring, audit, privacy, and retention state.

## Interface

- `packages/mcp-server/src/dataplane/features/ledger/index.ts` exports `ledgerModules(ports)` and `LEDGER_MODULES`; `ledgerModules` returns `receipts`, `gaps`, `signedReceipts()`, `proofs(ports)`, `subroots(send)`, `chainLegs(ports)`, `auditHeads(ports)`, `supplements(send)`, `checkpoints(ports)`, `backlog`, `snarkBatches(ports)`, `rootRegistry(ports)`, `bundles()`, `blinded`, `spool`, and `chunkSeals(ports)`, where `send` is the `memoSender(ports)` from `packages/mcp-server/src/dataplane/features/ledger/chain.ts`. The given source does not show the contents of `supplements.ts` or `verify-bundle.ts`.
- `packages/mcp-server/src/dataplane/features/ledger/anchors.ts` exports `chainLegs(ports)` (`CF-LEDGER-06`), `backlog` (`CF-LEDGER-10`), `LEG_OVERDUE_MS`, `FAILURES_BEFORE_FAILING`, `LAG_SLO_MS`, and `AT_RISK_MS`; its operator queries are `health` and `backlog`.
- `packages/mcp-server/src/dataplane/features/ledger/audit.ts` exports `auditHeads(ports)` (`CF-LEDGER-07`) and `AUDIT_HEAD_ACTION`; `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts` exports `divergences`, `divergencesOffThread`, `CommittedHead`, and `VerifyRequest`, and `packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts` posts the result of one `divergences(workerData)` call to `parentPort`.
- `packages/mcp-server/src/dataplane/features/ledger/proofs.ts` exports `proofs(ports)` (`CF-LEDGER-04`), `subroots(send)` (`CF-LEDGER-05`), `proveCall`, `checkProof`, `txRefs`, `hourSessions`, `subrootLeaf`, and `subrootMemo`; `packages/mcp-server/src/dataplane/features/ledger/bundles.ts` exports `bundles()` (`CF-LEDGER-13`), whose `prove` helper calls `proveCall`, and whose queries are `digest` and `export`.
- `packages/mcp-server/src/dataplane/features/ledger/receipts.ts` exports `receipts` (`CF-LEDGER-01`), `gaps` (`CF-LEDGER-02`), `spool` (`CF-LEDGER-15`), `QUEUE_CAPACITY`, `REORDER_WINDOW_MS`, and `REPLAY_WINDOW_MS`; `packages/mcp-server/src/dataplane/features/ledger/signed.ts` exports `signedReceipts()` (`CF-LEDGER-03`), `verifyIngestReceipt`, and `signerList`.
- `packages/mcp-server/src/dataplane/features/ledger/privacy.ts` exports `blinded` (`CF-LEDGER-14`) and `blindCommitment`; `packages/mcp-server/src/dataplane/features/ledger/chunks.ts` exports `chunkSeals(ports)` (`CF-LEDGER-16`) and `RETENTION_MS`; `packages/mcp-server/src/dataplane/features/ledger/onchain.ts` exports `snarkBatches(ports)` (`CF-LEDGER-11`) and `rootRegistry(ports)` (`CF-LEDGER-12`); `packages/mcp-server/src/dataplane/features/ledger/snark.ts` exports `externalSnark`, `publicSignals`, `SnarkPort`, `SnarkProof`, and `SnarkStatement`.
- `packages/mcp-server/src/dataplane/features/ledger/common.ts` exports the shared helpers used across these files, including `LedgerPorts`, `defaultPorts`, `store`, `anchoredHour`, `locate`, `sessionEvents`, `sessionOwner`, `sessionReadRefusal`, `allRecords`, `step`, `carry`, `refusal`, `describe`, `short`, and the `zId`, `zDigest`, `zRepo`, `zHour`, and `noInput` schemas.

## Contracts

- Inputs are validated with `z.strictObject` schemas; `zHour` in `packages/mcp-server/src/dataplane/features/ledger/common.ts` requires `Date.parse(value) % HOUR_MS === 0`, and `zDigest` requires 64 lowercase hex characters.
- `refusal` in `packages/mcp-server/src/dataplane/features/ledger/common.ts` converts a thrown error inside a guarded read into the refusal string `a dependency is unavailable: ...`; `store` throws when `deps.substrate.greptime` is null or undefined, and `db` in `packages/mcp-server/src/dataplane/features/ledger/chunks.ts` throws when `deps.sql` is null.
- `CF-LEDGER-06` moves legs through `disabled`/`pending`/`failing`/`landed`/`misconfigured` via the `enable`, `land`, `fail`, `refuse`, and `correct` actions; `failure` returns null once `landing` finds a row, counts Solana warnings only when `writerOf(event) === "server"` and `payload["period_start"]` matches, counts EVM probe failures in the in-memory `probeFailures` map, and otherwise reports overdue only after `LEG_OVERDUE_MS` past `hourEnd`. `CF-LEDGER-10` creation refuses an hour that is not closed per `isClosed(..., INGEST_LAG_MS)` or already anchored, and `advanceBacklog` tries at most four moves and stops at `breached`.
- `divergences` in `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts` re-runs the walk once when the first report is not ok and `brokenAt` is undefined, maps a missing `seq` to `record ${seq} is gone from the chain` and a hash mismatch to `record ${seq} was rewritten`, and ignores breaks after a head by returning the report reason only when `brokenAt <​= seq`.
- `assemble` in `packages/mcp-server/src/dataplane/features/ledger/bundles.ts` throws above 500 session events; `readRows` in `packages/mcp-server/src/dataplane/features/ledger/chunks.ts` throws above 20,000 rows, and `chunkSeals` only archives when the recomputed root equals `contentRoot` and only drops after `RETENTION_MS` with a verified archive copy.
- `memoSender` in `packages/mcp-server/src/dataplane/features/ledger/chain.ts` deduplicates concurrent sends per memo through the `inflight` map and returns an existing confirmed memo's signature before invoking the runner; `carry` in `packages/mcp-server/src/dataplane/features/ledger/common.ts` throws `the move's guard did not run` when `get` is called without a prior `put` for that record version.

## Connections

- These files depend on `@​substrate/ledger` for hour, memo, Merkle, EVM, and Solana RPC helpers, on `@​substrate/audit` in `packages/mcp-server/src/dataplane/features/ledger/audit.ts` and `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts`, and on `zod` for input schemas.
- They read and write through the engine types in `packages/mcp-server/src/dataplane/features/ledger/../../engine/types.ts` (`feature`, `creation`, `action`, `query`, `walkLedger`, `walkRecords`, `writerOf`), through `store(deps)` to the Greptime client, through `deps.substrate.emit` and `deps.ledger`, through `ports.blobs(deps)`, `ports.runner`, `ports.fetch`, `ports.env`, `ports.log`, `ports.auditDivergences`, and `ports.snark`, and through `node:worker_threads`, `node:crypto`, and `node:fs/promises` in the audit, signed-receipt, and snark files.

## Review notes

- Check any change to thresholds and windows: `LEG_OVERDUE_MS`, `FAILURES_BEFORE_FAILING`, `LAG_SLO_MS`, `AT_RISK_MS` derived from `ANCHOR_LOOKBACK_MS`, `REORDER_WINDOW_MS`, `REPLAY_WINDOW_MS`, `QUEUE_CAPACITY`, `RETENTION_MS`, the 500-event bundle limit, and the 20,000-row chunk limit.
- Check state-machine edges in `step` call sites and in `advance`, `advanceBacklog`, and `settle`, since `step` returns null when no listed action succeeds and several sweeps rely on that to stop.
- Check guard/data pairing wherever `carry` is used (`failed`, `proven`, `read`, `archived`, `committed`, `stored`, `registered`, `approvals`, `landed`, `supplemented`), because `data` reads a value keyed by `feature:key:version` that only the matching guard stored.
- Check SQL construction in `packages/mcp-server/src/dataplane/features/ledger/chunks.ts`: table and column names come only from the `HYPERTABLES` constant, while range bounds are passed as parameters.
- Check ownership and repository checks (`sessionOwner`, `foreignSession`, `sessionReadRefusal`, `scopeRead`, and the per-feature `read` functions) whenever a creation, query, or `observe.handle` path changes, and check the worker boundary in `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts`, where `exit` before `message` rejects the promise.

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

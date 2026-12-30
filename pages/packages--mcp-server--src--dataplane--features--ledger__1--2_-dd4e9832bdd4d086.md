<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (1/2)","sourcesHash":"46e2ec08654222aaca9d655a3aff8b7578f1d49496977bdc74331bfa373122d5","sourceSha":"669bdcadaa5529c055fa312240d287d496abbd18","sources":["packages/mcp-server/src/dataplane/features/ledger/anchors.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts","packages/mcp-server/src/dataplane/features/ledger/audit.ts","packages/mcp-server/src/dataplane/features/ledger/bundles.ts","packages/mcp-server/src/dataplane/features/ledger/chain.ts","packages/mcp-server/src/dataplane/features/ledger/chunks.ts","packages/mcp-server/src/dataplane/features/ledger/common.ts","packages/mcp-server/src/dataplane/features/ledger/index.ts","packages/mcp-server/src/dataplane/features/ledger/onchain.ts","packages/mcp-server/src/dataplane/features/ledger/privacy.ts","packages/mcp-server/src/dataplane/features/ledger/proofs.ts","packages/mcp-server/src/dataplane/features/ledger/receipts.ts","packages/mcp-server/src/dataplane/features/ledger/signed.ts","packages/mcp-server/src/dataplane/features/ledger/snark.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the ledger dataplane features that track receipts, anchoring, proofs, audit heads, and related commitments as stateful feature records.

## Interface

`packages/mcp-server/src/dataplane/features/ledger/index.ts` exports `ledgerModules(ports)` and `LEDGER_MODULES`, assembling modules from the other files for the feature engine. `packages/mcp-server/src/dataplane/features/ledger/anchors.ts` exports `chainLegs(ports)` (`CF-LEDGER-06`), `backlog` (`CF-LEDGER-10`), `LEG_OVERDUE_MS`, `FAILURES_BEFORE_FAILING`, `LAG_SLO_MS`, and `AT_RISK_MS`. `packages/mcp-server/src/dataplane/features/ledger/receipts.ts` exports `receipts` (`CF-LEDGER-01`), `gaps` (`CF-LEDGER-02`), `spool` (`CF-LEDGER-15`), `QUEUE_CAPACITY`, `REORDER_WINDOW_MS`, and `REPLAY_WINDOW_MS`. `packages/mcp-server/src/dataplane/features/ledger/proofs.ts` exports `proofs(ports)` (`CF-LEDGER-04`), `subroots(send)` (`CF-LEDGER-05`), `proveCall`, `checkProof`, `txRefs`, `hourSessions`, `subrootLeaf`, and `subrootMemo`. `packages/mcp-server/src/dataplane/features/ledger/audit.ts` exports `auditHeads(ports)` (`CF-LEDGER-07`) and `AUDIT_HEAD_ACTION`; `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts` exports `divergences` and `divergencesOffThread`. `packages/mcp-server/src/dataplane/features/ledger/signed.ts` exports `signedReceipts()` (`CF-LEDGER-03`), `verifyIngestReceipt`, and `signerList`; `packages/mcp-server/src/dataplane/features/ledger/bundles.ts` exports `bundles()` (`CF-LEDGER-13`); `packages/mcp-server/src/dataplane/features/ledger/privacy.ts` exports `blinded` (`CF-LEDGER-14`) and `blindCommitment`; `packages/mcp-server/src/dataplane/features/ledger/chunks.ts` exports `chunkSeals(ports)` (`CF-LEDGER-16`) and `RETENTION_MS`; `packages/mcp-server/src/dataplane/features/ledger/onchain.ts` exports `snarkBatches(ports)` (`CF-LEDGER-11`) and `rootRegistry(ports)` (`CF-LEDGER-12`). `packages/mcp-server/src/dataplane/features/ledger/common.ts` exports `LedgerPorts`, `defaultPorts`, validation schemas, and helpers including `store`, `refusal`, `anchoredHour`, `locate`, `allRecords`, `step`, and `carry`; `packages/mcp-server/src/dataplane/features/ledger/chain.ts` exports `anchorRpc` and `memoSender`; `packages/mcp-server/src/dataplane/features/ledger/snark.ts` exports `externalSnark`, `publicSignals`, and the `SnarkPort` types. The engine invokes each module’s `create`, `actions`, `queries`, `sweep`, and `observe` handlers where defined.

## Contracts

Creations and actions use `z.strictObject` inputs and state-restricted transitions; guards return a string to refuse or `null` to allow. In `packages/mcp-server/src/dataplane/features/ledger/common.ts`, `refusal` converts a thrown dependency error into a refusal string, and `store` throws when no Greptime client is configured. Hours must parse to whole UTC hours via `zHour`. Records advance only through named actions, for example `pending` to `landed`/`failing`/`misconfigured` in `CF-LEDGER-06`, and `healthy` to `lagging` to `at-risk`/`breached` in `CF-LEDGER-10` based on `unanchored`, elapsed time, `LAG_SLO_MS`, and `ANCHOR_LOOKBACK_MS`. `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts` re-runs its walk when the first report fails without `brokenAt`, and maps a head to `record <​seq> is gone from the chain`, `record <​seq> was rewritten`, the report reason, or `null`. `packages/mcp-server/src/dataplane/features/ledger/chain.ts` deduplicates in-flight memo sends by memo string and returns an existing confirmed memo transaction before sending. Several `data` functions throw if a row, event, or guard-computed value disappeared between guard and data steps.

## Connections

The code depends on `@​substrate/ledger` for hour, memo, Merkle, Solana, and EVM helpers, `@​substrate/audit` in `packages/mcp-server/src/dataplane/features/ledger/audit.ts` and `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts`, and `zod` for inputs. It reads and writes through `FeatureDeps`, `ServerContext.features`, `walkLedger`, `walkRecords`, Greptime via `store(deps)`, SQL via `deps.sql` in `packages/mcp-server/src/dataplane/features/ledger/chunks.ts`, blob storage via `ports.blobs`, external processes via `ports.runner`, network access via `ports.fetch`, and a worker thread in `packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts`. `packages/mcp-server/src/dataplane/features/ledger/onchain.ts` also uses the HITL bus and `cast`; `packages/mcp-server/src/dataplane/features/ledger/snark.ts` invokes `snarkjs` and Solana RPC simulation.

## Review notes

Check any change to record keys, `carry` hand-off between guard and `data`, sweep intervals and budgets, and thresholds such as `LEG_OVERDUE_MS`, `FAILURES_BEFORE_FAILING`, `MAX_ROWS`, and `QUEUE_CAPACITY`. Verify new states are handled in `advance`, `advanceBacklog`, `settle`, and sweep state filters, and that role checks (`operator`, `server`, `surface`, `owner`) match the catalogue types imported from `../../catalogue/ledger.ts`. For SQL in `packages/mcp-server/src/dataplane/features/ledger/chunks.ts`, confirm table and column names still come only from `HYPERTABLES`. For worker, RPC, blob, and runner paths, confirm thrown errors still surface as refusals, query errors, or logged failures as each call site currently handles them.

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

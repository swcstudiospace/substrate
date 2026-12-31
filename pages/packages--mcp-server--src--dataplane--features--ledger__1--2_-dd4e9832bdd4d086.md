<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (1/2)","sourcesHash":"0f33d500f9d75678e5020bb9d2dd30702e05614794cc1b31d65df366b19797e7","sourceSha":"db5a24e411226400bc9c4bfcbebf11f32ab7cbb9","sources":["packages/mcp-server/src/dataplane/features/ledger/anchors.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts","packages/mcp-server/src/dataplane/features/ledger/audit.ts","packages/mcp-server/src/dataplane/features/ledger/bundles.ts","packages/mcp-server/src/dataplane/features/ledger/chain.ts","packages/mcp-server/src/dataplane/features/ledger/chunks.ts","packages/mcp-server/src/dataplane/features/ledger/common.ts","packages/mcp-server/src/dataplane/features/ledger/index.ts","packages/mcp-server/src/dataplane/features/ledger/onchain.ts","packages/mcp-server/src/dataplane/features/ledger/privacy.ts","packages/mcp-server/src/dataplane/features/ledger/proofs.ts","packages/mcp-server/src/dataplane/features/ledger/receipts.ts","packages/mcp-server/src/dataplane/features/ledger/signed.ts","packages/mcp-server/src/dataplane/features/ledger/snark.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the dataplane ledger features that record, anchor, prove, and audit tool-call and ledger events.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/dataplane/features/ledger/index.ts` exports `ledgerModules(ports)` and `LEDGER_MODULES`; `ledgerModules` assembles `receipts`, `gaps`, `signedReceipts()`, `proofs(ports)`, `subroots(send)`, `chainLegs(ports)`, `auditHeads(ports)`, `supplements(send)`, `checkpoints(ports)`, `backlog`, `snarkBatches(ports)`, `rootRegistry(ports)`, `bundles()`, `blinded`, `spool`, and `chunkSeals(ports)` in that order, with `send` from `memoSender(ports)`.
- `anchors.ts` exports `chainLegs(ports)` for `CF-LEDGER-06`, `backlog` for `CF-LEDGER-10`, `LEG_OVERDUE_MS`, `FAILURES_BEFORE_FAILING`, `LAG_SLO_MS`, `AT_RISK_MS`, `LegData`, and `BacklogData`.
- `audit.ts` exports `auditHeads(ports)`, `AUDIT_HEAD_ACTION`, and `HeadData` for `CF-LEDGER-07`; `audit-verify.ts` exports `divergences`, `divergencesOffThread`, `CommittedHead`, and `VerifyRequest`; `audit-verify-worker.ts` posts the result of `divergences(workerData)` to `parentPort`.
- `proofs.ts` exports `proofs(ports)` for `CF-LEDGER-04`, `subroots(send)` for `CF-LEDGER-05`, `proveCall`, `checkProof`, `txRefs`, `ProofData`, `SubrootData`, `HourSession`, `subrootLeaf`, `subrootMemo`, and `ProofCheck`.
- `receipts.ts` exports `receipts` for `CF-LEDGER-01`, `gaps` for `CF-LEDGER-02`, `spool` for `CF-LEDGER-15`, `QUEUE_CAPACITY`, `REORDER_WINDOW_MS`, `REPLAY_WINDOW_MS`, and `ReceiptData`/`SpoolData`.
- `signed.ts` exports `signedReceipts()`, `verifyIngestReceipt`, `signerList`, and `SignedData` for `CF-LEDGER-03`; `bundles.ts` exports `bundles()` for `CF-LEDGER-13`; `privacy.ts` exports `blinded`, `blindCommitment`, and `BlindedData` for `CF-LEDGER-14`; `chunks.ts` exports `chunkSeals(ports)`, `RETENTION_MS`, and `SealData` for `CF-LEDGER-16`; `onchain.ts` exports `snarkBatches(ports)` for `CF-LEDGER-11`, `rootRegistry(ports)` for `CF-LEDGER-12`, `SnarkData`, and `RegistryData`.
- `common.ts` exports `LedgerPorts`, `defaultPorts`, validation schemas `zId`/`zDigest`/`zRepo`/`zHour`/`noInput`, and helpers including `store`, `anchoredHour`, `anchorGate`, `locate`, `sessionEvents`, `sessionEvent`, `sessionOwner`, `foreignSession`, `sessionReadRefusal`, `allRecords`, `step`, `carry`, `refusal`, and `describe`; `chain.ts` exports `anchorRpc` and `memoSender`; `snark.ts` exports `externalSnark`, `publicSignals`, `SnarkPort`, `SnarkProof`, and `SnarkStatement`.

## Contracts (invariants and failure behaviour the code enforces)

- Feature creation and actions are gated by the `guard` functions shown; `refusal` in `common.ts` converts a thrown dependency error into the string `a dependency is unavailable: ...` truncated by `describe` to 200 characters after `redact`.
- `store(deps)` throws `the event ledger is not configured` when `deps.substrate.greptime` is null or undefined; `anchoredHour` throws when an anchor row exists but `parseMemo(row.memo)` returns null.
- `zHour` requires `Date.parse(value) % HOUR_MS === 0`; `zDigest` requires 64 lowercase hex characters; `noInput` is an optional strict empty object.
- In `anchors.ts`, `failure` returns null when `landing` finds a row; for `solana-devnet` it counts only `walkLedger` warnings with `writerOf(event) === "server"` and matching `period_start`, and for `evm` it increments `probeFailures` per `periodStartMs` and deletes the entry on a successful `blockNumber()` call; it returns a failure at `FAILURES_BEFORE_FAILING` (3) or when `now - hourEnd <​ LEG_OVERDUE_MS` is false.
- In `audit-verify.ts`, `divergences` clears `found` at the start of each `visit`, collects all hashes per wanted `seq`, retries the walk once only when `!report.ok && report.brokenAt === undefined`, and maps a head to `record ${seq} is gone from the chain`, `record ${seq} was rewritten`, or `report.reason ?? "the chain does not verify"` under the shown `brokenAt` conditions.
- In `bundles.ts`, `assemble` throws when a session has more than 500 events; creation refuses when receipts are empty, when an event repo differs from the input repo, or when `bundleDigest` differs from the computed digest.
- In `chunks.ts`, `readRows` throws when more than `MAX_ROWS` (20,000) rows are returned; `drop` refuses before `RETENTION_MS` (90 days) has elapsed since `rangeEnd`, when the archive digest does not parse, when `copyProblem` returns non-null, or when `compare` is not `"same"`, and it executes the `drop_chunks` SQL inside the guard before returning null.
- In `receipts.ts`, `deliver` returns without acting when `emit` throws or `result.stored` is false; `dropOverflow` drops oldest `observed` records beyond `QUEUE_CAPACITY` (256).
- In `snark.ts`, `externalSnark` returns null unless `envFlag(env["SUBSTRATE_SNARK"])` is true; `withWitness` throws when `hashes.length` is 0 or exceeds `2 ** depth`, and always removes its temporary directory in `finally`.

## Connections (what it depends on)

- All feature modules depend on `../../engine/types.ts` for `feature`, `creation`, `action`, `query`, `walkLedger`, `walkRecords`, and `writerOf`, and on `../../catalogue/ledger.ts` types for their record data shapes.
- `common.ts` depends on `@​substrate/ledger`, `../../../blob-store.ts`, `../../../config.ts`, `../../../event.ts`, `../../../greptime.ts`, `../../../redact.ts`, `../../../service/event-query.ts`, and `../steering/lib.ts` for `liveSessions`.
- `anchors.ts` depends on `../../../anchor.ts`, `../../../config.ts`, `../../../evm-anchor.ts`, `../../../greptime.ts`, and `../../../reanchor-plan.ts`; `audit.ts` depends on `@​substrate/audit` and `../rotation.ts`; `onchain.ts` depends on `../../../evm-anchor.ts`, `../../../anchor.ts`, and `../../../loop-htil-bus.ts`; `chunks.ts` reads `CF-LAKEHOUSE-03` records via `allRecords` and uses `deps.sql.unsafe` for chunk queries.
- External effects go through `LedgerPorts`: `runner`, `fetch`, `env`, `log`, `blobs(deps)`, `auditDivergences`, and `snark`; `defaultPorts` wires `execFileRunner`, global `fetch`, `process.env`, `LocalBlobStore`, `divergencesOffThread`, and `externalSnark`.

## Review notes (what to check when it changes)

- Check every `from`/`to` pair and `role` in each `action` against the feature's sweep and `advance`/`step` call sites, since sweeps drive most transitions: 300s for `CF-LEDGER-06`, `CF-LEDGER-04`, `CF-LEDGER-05`, `CF-LEDGER-03`, `CF-LEDGER-12`, and `CF-LEDGER-15`; 600s for `CF-LEDGER-10`, `CF-LEDGER-07`, and `CF-LEDGER-13`; 60s for `CF-LEDGER-01` and `CF-LEDGER-02`; 3600s for `CF-LEDGER-16`.
- Check uses of `carry` in `anchors.ts`, `bundles.ts`, `chunks.ts`, `onchain.ts`, and `proofs.ts`: `get` throws `the move's guard did not run` when the guard did not `put` for the same `feature:key:version`, and the map evicts the oldest entry at 256 entries.
- Check record-key construction for collisions and replay behaviour: keys are derived from hour, chain, session digest via `short`, event id, `seq:head_hash`, `bundle_digest`, contract/chain/hour, or hypertable/chunk/version as shown in each `creation`.
- Check ownership and repo scoping in `sessionReadRefusal`, `foreignSession`, `scopeRead`, and the per-feature `read` callbacks before changing any query or creation guard, because several queries return `{ found: false }`, `{ status: "not-found" }`, or refusal strings instead of throwing.
- Check the worker boundary in `audit-verify.ts`: `divergencesOffThread` resolves on the first `message`, rejects on `error`, and also rejects on `exit` before an answer; verify any change keeps exactly one settlement path observable to callers.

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

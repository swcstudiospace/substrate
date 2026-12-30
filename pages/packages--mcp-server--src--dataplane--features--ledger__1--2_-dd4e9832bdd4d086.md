<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ledger (1/2)","sourcesHash":"a77f1d9772fb0241ec0075e35a4bdbeb8d5f7a657cff9a4a8f21ad32df1d43a8","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/features/ledger/anchors.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify-worker.ts","packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts","packages/mcp-server/src/dataplane/features/ledger/audit.ts","packages/mcp-server/src/dataplane/features/ledger/bundles.ts","packages/mcp-server/src/dataplane/features/ledger/chain.ts","packages/mcp-server/src/dataplane/features/ledger/chunks.ts","packages/mcp-server/src/dataplane/features/ledger/common.ts","packages/mcp-server/src/dataplane/features/ledger/index.ts","packages/mcp-server/src/dataplane/features/ledger/onchain.ts","packages/mcp-server/src/dataplane/features/ledger/privacy.ts","packages/mcp-server/src/dataplane/features/ledger/proofs.ts","packages/mcp-server/src/dataplane/features/ledger/receipts.ts","packages/mcp-server/src/dataplane/features/ledger/signed.ts","packages/mcp-server/src/dataplane/features/ledger/snark.ts"]} -->
# packages/mcp-server/src/dataplane/features/ledger (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the ledger feature modules that track receipts, anchoring, inclusion proofs, audit heads, and related on-chain commitments as stateful records.

## Interface

- `packages/mcp-server/src/dataplane/features/ledger/index.ts` exports `ledgerModules(ports)` and `LEDGER_MODULES`; `ledgerModules` assembles `receipts`, `gaps`, `signedReceipts()`, `proofs(ports)`, `subroots(send)`, `chainLegs(ports)`, `auditHeads(ports)`, `supplements(send)`, `checkpoints(ports)`, `backlog`, `snarkBatches(ports)`, `rootRegistry(ports)`, `bundles()`, `blinded`, `spool`, and `chunkSeals(ports)`, wiring `memoSender(ports)` as `send`.
- `packages/mcp-server/src/dataplane/features/ledger/anchors.ts` exports `chainLegs` (CF-LEDGER-06), `backlog` (CF-LEDGER-10), `LegData`, `BacklogData`, `LEG_OVERDUE_MS`, `FAILURES_BEFORE_FAILING`, `LAG_SLO_MS`, and `AT_RISK_MS`.
- `packages/mcp-server/src/dataplane/features/ledger/proofs.ts` exports `proofs` (CF-LEDGER-04), `subroots` (CF-LEDGER-05), `proveCall`, `checkProof`, `txRefs`, `hourSessions`, `subrootLeaf`, `subrootMemo`, `ProofData`, `SubrootData`, and `HourSession`; `packages/mcp-server/src/dataplane/features/ledger/bundles.ts` calls `proveCall`.
- `packages/mcp-server/src/dataplane/features/ledger/receipts.ts` exports `receipts` (CF-LEDGER-01), `gaps` (CF-LEDGER-02), `spool` (CF-LEDGER-15), `ReceiptData`, `SpoolData`, `QUEUE_CAPACITY`, `REORDER_WINDOW_MS`, and `REPLAY_WINDOW_MS`.
- `packages/mcp-server/src/dataplane/features/ledger/signed.ts` exports `signedReceipts` (CF-LEDGER-03), `verifyIngestReceipt`, `signerList`, and `SignedData`; `packages/mcp-server/src/dataplane/features/ledger/bundles.ts` calls `signerList`.
- `packages/mcp-server/src/dataplane/features/ledger/audit.ts` exports `auditHeads` (CF-LEDGER-07), `AUDIT_HEAD_ACTION`, and `HeadData`; it calls `ports.auditDivergences`, which `packages/mcp-server/src/dataplane/features/ledger/common.ts` defaults to `divergencesOffThread` from `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts`.
- `packages/mcp-server/src/dataplane/features/ledger/onchain.ts` exports `snarkBatches` (CF-LEDGER-11) and `rootRegistry` (CF-LEDGER-12); `packages/mcp-server/src/dataplane/features/ledger/privacy.ts` exports `blinded` (CF-LEDGER-14) and `blindCommitment`; `packages/mcp-server/src/dataplane/features/ledger/chunks.ts` exports `chunkSeals` (CF-LEDGER-16) and `RETENTION_MS`.
- `packages/mcp-server/src/dataplane/features/ledger/common.ts` exports the shared helpers other ledger files call, including `LedgerPorts`, `defaultPorts`, `store`, `anchoredHour`, `anchorGate`, `locate`, `sessionEvents`, `sessionOwner`, `sessionReadRefusal`, `allRecords`, `step`, `carry`, `refusal`, `describe`, and the `zId`/`zDigest`/`zRepo`/`zHour`/`noInput` inputs.
- `packages/mcp-server/src/dataplane/features/ledger/chain.ts` exports `anchorRpc` and `memoSender`; `packages/mcp-server/src/dataplane/features/ledger/snark.ts` exports `externalSnark`, `publicSignals`, `SnarkPort`, `SnarkProof`, and `SnarkStatement`.

## Contracts

- Creations, actions, and queries declare a `role`; reads use `operatorRead`, `scopeRead`, `"owner"`, `"surface"`, or per-record predicates in the feature definitions.
- `zHour` in `packages/mcp-server/src/dataplane/features/ledger/common.ts` accepts only strings whose parsed time is a whole UTC hour; `zDigest` accepts only 64 lowercase hex characters.
- `refusal` converts a thrown dependency error into a refusal string prefixed `a dependency is unavailable:`; `anchoredHour` throws when an anchor row's memo does not parse.
- `carry` passes a value from a guard to the `data` step of the same move and throws `the move's guard did not run` when no value was stored for that record version.
- In `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts`, `divergences` repeats the walk when the first report fails without a `brokenAt`, maps a missing record to `record ${seq} is gone from the chain` and a differing hash to `record ${seq} was rewritten`; `divergencesOffThread` rejects on worker `error` or on `exit` before a message.
- In `packages/mcp-server/src/dataplane/features/ledger/proofs.ts`, `checkProof` returns `match`, `mismatch`, or `unchecked` verdicts; body-hash and path failures are `mismatch`, unreadable event/anchor/chain cases are `unchecked`.
- In `packages/mcp-server/src/dataplane/features/ledger/chunks.ts`, `readRows` throws above `MAX_ROWS` (20,000), `archive` and `drop` recompute roots before proceeding, and `drop` requires `RETENTION_MS` to have elapsed since `rangeEnd`.
- In `packages/mcp-server/src/dataplane/features/ledger/chain.ts`, `memoSender` deduplicates concurrent sends of the same memo through an in-flight map and returns an existing confirmed signature for that memo before sending.

## Connections

- These files depend on `../../engine/types.ts` for `feature`, `creation`, `action`, `query`, `walkLedger`, `walkRecords`, and `writerOf`, and on `../../catalogue/ledger.ts` for the record data shapes they extend.
- They call `@​substrate/ledger` for hour, memo, Merkle, RPC, and EVM helpers, `@​substrate/audit` in `packages/mcp-server/src/dataplane/features/ledger/audit-verify.ts` and `packages/mcp-server/src/dataplane/features/ledger/audit.ts`, and `zod` for input schemas.
- Runtime access goes through `FeatureDeps`: `deps.substrate.emit`/`ledger`, `deps.config` (Solana, EVM anchor, audit path, artefact and handoff-key settings), `deps.now`, `deps.sql`, and `store(deps)` for the Greptime client; external effects go through `LedgerPorts` (`runner`, `fetch`, `env`, `log`, `blobs`, `auditDivergences`, `snark`).

## Review notes

- Check any change to record keys, since creations, sweeps, and queries recompute them independently (for example hour-plus-chain in CF-LEDGER-06, digest keys in CF-LEDGER-13, and `chunkKey` versioning in `packages/mcp-server/src/dataplane/features/ledger/chunks.ts`).
- Check guard/`data` pairs that communicate through `carry`: the guard must `put` on every path that lets the move proceed, because `get` throws otherwise.
- Check role and ownership predicates together with the `repo`/`sessionReadRefusal`/`foreignSession` paths in `packages/mcp-server/src/dataplane/features/ledger/common.ts`, since several features scope reads by repository, surface, or writer.
- Check sweep intervals and per-run budgets (`budgetedRotation`, `deadline`, `HEADS_PER_RUN`, `CHUNK` limits) when changing how many records a run advances, and hour-boundary arithmetic (`hourStart`, `hourEnd`, `isClosed`, `INGEST_LAG_MS`) when changing anchoring or lag thresholds.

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

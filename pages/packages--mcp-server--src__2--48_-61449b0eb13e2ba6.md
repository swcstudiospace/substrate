<!-- openwiki:v1 {"module":"packages/mcp-server/src (2/48)","sourcesHash":"6655e2005a5b3e47c9dfa06ead304a1f6966f9ccd6908e8ffdf7c766ebf47e8d","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/anchor.ts","packages/mcp-server/src/anda-attention.ts","packages/mcp-server/src/anda-docs-producer.ts","packages/mcp-server/src/anda-docs.ts","packages/mcp-server/src/anda-fake.ts","packages/mcp-server/src/anda-playbook.ts","packages/mcp-server/src/anda-sleep.ts","packages/mcp-server/src/anomaly-ewma.ts","packages/mcp-server/src/artefact-store.ts","packages/mcp-server/src/attestation.ts","packages/mcp-server/src/backfill-run.ts","packages/mcp-server/src/backfill.ts","packages/mcp-server/src/blackboard.ts","packages/mcp-server/src/blob-store-s3.ts","packages/mcp-server/src/blob-store.ts"]} -->
# packages/mcp-server/src (2/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements Solana hourly anchoring, Anda/Nexus cognition integrations, scheduled doc-refresh and sleep jobs, anomaly detection, and scoped content-addressed storage for `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/anchor.ts`: exports `runAnchorJob`, `parseAnchorArgs`, `UsageError`, `anchorDedupeKey`, `buildGraphHeads`, `readHourHeads`, `anchorMemo`, and limit/cluster constants; injected `AnchorDeps` are supplied by its entry point caller.
- `packages/mcp-server/src/anda-attention.ts`: exports `attentionScore`, `orderByScore`, `attentionSteering`, `observeGraphState`, and `mergeSteeringItems` over a `NexusPort`.
- `packages/mcp-server/src/anda-docs-producer.ts`: exports `runDocRefreshPollCycle`, `runDocRefreshPollOnce`, and `registerDocRefreshProducer`; `packages/mcp-server/src/anda-docs.ts` exports `createDocFormation` and `docEventKey`.
- `packages/mcp-server/src/anda-playbook.ts`: exports `settleLaneOutcome`; `packages/mcp-server/src/anda-sleep.ts` exports `runAndaSleepTick`, `registerAndaSleepJob`, `readAndaSleepInput`, and `INTERVAL_JOB_SCHEDULER`.
- `packages/mcp-server/src/anda-fake.ts`: exports `AndaFake`, a `fetch`-compatible recording fake with `failNext`, `provision`, `seed`, and `seedCommitment`.
- `packages/mcp-server/src/anomaly-ewma.ts`: exports `newEwmaState`, `observe`, `newAnomalyState`, and `runAnomalyScan`.
- `packages/mcp-server/src/artefact-store.ts`: exports `parseArtefactSettings`, `parsePut`, and `ArtefactStore`; `packages/mcp-server/src/blob-store.ts` exports `BlobStore`, `LocalBlobStore`, `BlobStoreError`, `sha256Digest`, and `assertDigest`; `packages/mcp-server/src/blob-store-s3.ts` exports `S3BlobStore` and `normalizePrefix`.
- `packages/mcp-server/src/attestation.ts`: exports `summarizeIds`, `buildTrackRecord`, `buildAttestation`, `signAttestation`, `isAttestationShape`, and `verifyAttestation`.
- `packages/mcp-server/src/backfill.ts`: exports `toSurface`, `nodeIdFromTitle`, `identifierFromLinearUrl`, `toNodeState`, and `mapNotionRows`; `packages/mcp-server/src/backfill-run.ts` is its executable loader over `Substrate.registerGraph`.
- `packages/mcp-server/src/blackboard.ts`: exports `parseBlackboardMode`, `isBlackboardKind`, and `distil`.

## Contracts

- `runAnchorJob` anchors at most `MAX_HOURS_PER_RUN` non-empty closed hours within `ANCHOR_LOOKBACK_MS`; `--period` bypasses the sweep skip to adopt or re-check one hour. Bad-hour digests emit `anchor.failed` and continue only if that warning stored; store, RPC, signer, cluster, funding, and send failures stop before the next send. Adopt/alarm/send paths write leaves before the anchor row via `storeAnchor`, and a stored row is never resent for a lost note.
- `attentionSteering` returns `[]` for no space, a thrown read, or a non-ok read; `mergeSteeringItems` preserves existing order and drops attention ids already present. `observeGraphState` and `settleLaneOutcome` map null inputs to `input-refused` and non-object/thrown receipts to `unavailable`.
- Doc-refresh cycles never reject; a held poll leaves the cursor untouched, the stored cursor is capped at `oldestPending - 1` and never moves backwards, and `registerDocRefreshProducer` returns `null` when disabled and flushes on cancel.
- `runAndaSleepTick` writes the `due` row before requesting settlement and returns `null` without settling if that write fails; it never rejects. `readAndaSleepInput` returns `null` on error or deadline expiry.
- `observe` scores before updating EWMA state, ignores non-finite values, suppresses alerts during warm-up, and re-arms only below half the threshold. `runAnomalyScan` returns `skipped` when disabled, `unavailable` on a failed/late/non-rows read, dedupes buckets per series, and counts rather than throws publish failures.
- `ArtefactStore.put` serialises per scope, keeps the first `(scope, digest)` manifest via hard link, and enforces per-scope and total quotas; `get` returns `null` for another scope's digest. `LocalBlobStore` and `S3BlobStore` re-hash bytes on `get` and throw `BlobStoreError` with rule `corrupt` on mismatch.
- `isAttestationShape` requires version, surface, sections, and `key_id` agreement with the signature header; `verifyAttestation` returns `malformed` otherwise and delegates all other verdicts to `verifyHandoff`.
- `mapNotionRows` skips rows without a Graph ID or node id, maps unknown surfaces/states to `null`, and creates placeholder nodes for orphan sub-issues. `distil` promotes only decision/fact/warning kinds, newest per `(kind, subject)`, capped at `PROMOTION_MAX`.

## Connections

- `anchor.ts` depends on `@​substrate/ledger` memo/root/RPC/runner helpers, plus local `event.ts`, `greptime.ts`, `redact.ts`, and `service.ts` types.
- Anda modules depend on `anda/graph-cognition.ts`, `anda/session-cognition.ts`, `anda/formation.ts`, and `anda/port.ts`; docs modules also use `planes/doc-refresh.ts`, `fabric-consumer.ts`, and `fabric-outbox.ts`.
- `anomaly-ewma.ts` uses `@​substrate/observability`, `fabric-outbox.ts` `Publish`, and `recall-snapshot.ts` deadline helpers. `artefact-store.ts` builds on `blob-store.ts` and `repo-scope.ts`; `attestation.ts` delegates to `handoff.ts`.

## Review notes

- Check any change to hour selection, `isHourDataError`, adopt/read-back matching, or dedupe keys against double-anchor and lost-row cases, including dry-run and `--period` paths.
- Check cursor, quota, and index updates in doc-refresh and artefact code for monotonicity under concurrent puts, partial failures, and cancellation.
- Check EWMA warm-up/hysteresis, blob digest/path validation, attestation shape/key agreement, and fake KIP responses against the pinned wire behaviour they mirror.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/anchor.ts`
- `packages/mcp-server/src/anda-attention.ts`
- `packages/mcp-server/src/anda-docs-producer.ts`
- `packages/mcp-server/src/anda-docs.ts`
- `packages/mcp-server/src/anda-fake.ts`
- `packages/mcp-server/src/anda-playbook.ts`
- `packages/mcp-server/src/anda-sleep.ts`
- `packages/mcp-server/src/anomaly-ewma.ts`
- `packages/mcp-server/src/artefact-store.ts`
- `packages/mcp-server/src/attestation.ts`
- `packages/mcp-server/src/backfill-run.ts`
- `packages/mcp-server/src/backfill.ts`
- `packages/mcp-server/src/blackboard.ts`
- `packages/mcp-server/src/blob-store-s3.ts`
- `packages/mcp-server/src/blob-store.ts`

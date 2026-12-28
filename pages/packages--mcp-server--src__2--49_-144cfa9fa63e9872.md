<!-- openwiki:v1 {"module":"packages/mcp-server/src (2/49)","sourcesHash":"c3e2ee3989706ce0511e59c776bfde0d85d261f2a6e5a1696cfbae2852cd6aab","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/anchor.ts","packages/mcp-server/src/anda-attention.ts","packages/mcp-server/src/anda-docs-producer.ts","packages/mcp-server/src/anda-docs.ts","packages/mcp-server/src/anda-fake.ts","packages/mcp-server/src/anda-playbook.ts","packages/mcp-server/src/anda-sleep.ts","packages/mcp-server/src/anda-write-journal.ts","packages/mcp-server/src/anomaly-ewma.ts","packages/mcp-server/src/artefact-store.ts","packages/mcp-server/src/attestation.ts","packages/mcp-server/src/audit-alarm.ts","packages/mcp-server/src/backfill-run.ts","packages/mcp-server/src/backfill.ts"]} -->
# packages/mcp-server/src (2/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements hourly ledger anchoring, Anda/Nexus cognition adapters, background producers, and supporting storage, detection, attestation, audit, and backfill utilities.

## Interface

- `packages/mcp-server/src/anchor.ts` exports `runAnchorJob`, `parseAnchorArgs`, `UsageError`, `ANCHOR_USAGE`, `anchorPlaneOptions`, `startAnchorPlane`, `runOnAnchorPlane`, `anchorDedupeKey`, `buildGraphHeads`, `readHourHeads`, `anchorMemo`, and constants/types including `MAX_HOURS_PER_RUN`, `ANCHOR_LOOKBACK_MS`, `ADDRESS_MEMO_LIMIT`, `REQUIRED_BALANCE_LAMPORTS`, `DEVNET_GENESIS_HASH`, `AnchorDeps`, `AnchorResult`, and `AnchorFailReason`.
- `packages/mcp-server/src/anda-attention.ts` exports `attentionScore`, `orderByScore`, `attentionSteering`, `observeGraphState`, `mergeSteeringItems`, `ATTENTION_DIRECTIVE_PREFIX`, `ATTENTION_DUE_SCORE`, and `ATTENTION_COMMITMENT_SCORE`.
- `packages/mcp-server/src/anda-docs-producer.ts` exports `runDocRefreshPollCycle`, `runDocRefreshPollOnce`, `registerDocRefreshProducer`, `DOC_REFRESH_JOB_NAME`, and `DOC_REFRESH_POLL_INTERVAL_MS`; `packages/mcp-server/src/anda-docs.ts` exports `createDocFormation`, `docEventKey`, and `DOC_FORMATION_CONSUMER`.
- `packages/mcp-server/src/anda-fake.ts` exports `AndaFake` with `fetch`, `failNext`, `provision`, `seed`, `seedCommitment`, and `requests`; `packages/mcp-server/src/anda-playbook.ts` exports `settleLaneOutcome`; `packages/mcp-server/src/anda-sleep.ts` exports `runAndaSleepTick`, `registerAndaSleepJob`, `readAndaSleepInput`, `INTERVAL_JOB_SCHEDULER`, and sleep constants; `packages/mcp-server/src/anda-write-journal.ts` exports `surfaceOfSpace`, `eventKind`, `writerOf`, `andaWriteJournalRow`, and `createAndaWriteJournal`.
- `packages/mcp-server/src/anomaly-ewma.ts` exports `newEwmaState`, `observe`, `newAnomalyState`, `runAnomalyScan`, and anomaly constants; `packages/mcp-server/src/artefact-store.ts` exports `parseArtefactSettings`, `parsePut`, `ArtefactStore`, artefact limits, and re-exports `BlobStoreError`.
- `packages/mcp-server/src/attestation.ts` exports `summarizeIds`, `buildTrackRecord`, `buildAttestation`, `signAttestation`, `isAttestationShape`, and `verifyAttestation`; `packages/mcp-server/src/audit-alarm.ts` exports `createAuditUnwrittenAlarm` and alarm constants.
- `packages/mcp-server/src/backfill.ts` exports `toSurface`, `nodeIdFromTitle`, `identifierFromLinearUrl`, `toNodeState`, and `mapNotionRows`; `packages/mcp-server/src/backfill-run.ts` is a top-level executable loader with no exports shown.

## Contracts

- `runAnchorJob` processes closed, non-empty, unanchored hours in ascending order, capped at `MAX_HOURS_PER_RUN` within `ANCHOR_LOOKBACK_MS`; `--period` bypasses the sweep dedupe skip. It adopts a confirmed matching memo, alarms on root/count mismatch, otherwise checks preconditions once, sends, reads back the transaction, then stores leaves before the anchor row. Systemic failures and lost `anchor.written`/`anchor.failed` storage stop the run; bad hour data is classified by `isHourDataError` and skipped only if its warning stored. Dry-run sends and writes nothing. Publish failures and `onAnchored` failures do not change the anchor result.
- EWMA `observe` scores before updating state, ignores non-finite values, floors variance, requires warm-up, and re-arms below half threshold. `runAnomalyScan` returns `skipped` when disabled, `unavailable` on failed/late reads, de-duplicates buckets per series, and counts publish failures without throwing.
- `ArtefactStore.put` serialises per scope, dedupes by `(scope, digest)`, enforces per-scope and store-wide quotas, writes manifests via temp file plus hard link, and returns the reservation on failure; `get` re-checks manifest scope and delegates digest verification to the blob store.
- Doc-refresh cycles never reject; held polls leave the cursor untouched, and stored cursors never move backwards or past the oldest pending coalescer event minus one. Sleep ticks write `due` before settlement and return null if that write fails. The write journal drops events beyond `ANDA_JOURNAL_MAX_IN_FLIGHT` and maps unbound actors to `unbound`.
- `isAttestationShape` requires version, surface, sections, and agreement between body `key_id` and signature `key_id`; verification otherwise delegates to `verifyHandoff`. `createAuditUnwrittenAlarm.report` never throws, suppresses repeats within a window, and carries suppressed counts forward.

## Connections

- `anchor.ts` depends on `@​substrate/ledger`, `./event.ts`, `./greptime.ts`, `./redact.ts`, `./config.ts`, `./planes/nats.ts`, and `./service.ts`. Attention, playbook, docs, sleep, and journal modules depend on `./anda/port.ts`, `./anda/graph-cognition.ts`, `./anda/session-cognition.ts`, `./anda/formation.ts`, `./planes/doc-refresh.ts`, `./fabric-consumer.ts`, `./fabric-outbox.ts`, and `./greptime.ts`.
- `anomaly-ewma.ts` depends on `@​substrate/observability`, `./fabric-outbox.ts`, and `./recall-snapshot.ts`; `artefact-store.ts` on `./blob-store.ts`, `./env-flag.ts`, and `./repo-scope.ts`; `attestation.ts` on `./handoff.ts` and `./types.ts`; `backfill-run.ts` on `./config.ts`, `./backfill.ts`, and `./service.ts`.

## Review notes

- Check anchor changes for double-send paths: sweep anchoring map, `--period` row re-read, pre-send `anchorForPeriod` re-check, adopt/alarm handling, read-back fields, and ordering of row, note, envelope, and `onAnchored`.
- Check cursor, quota, in-flight, and dedupe bookkeeping under concurrency, retries, and partial failures; verify EWMA bucket de-duplication and hysteresis; verify scope isolation in artefact and attestation/journal writer attribution.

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
- `packages/mcp-server/src/anda-write-journal.ts`
- `packages/mcp-server/src/anomaly-ewma.ts`
- `packages/mcp-server/src/artefact-store.ts`
- `packages/mcp-server/src/attestation.ts`
- `packages/mcp-server/src/audit-alarm.ts`
- `packages/mcp-server/src/backfill-run.ts`
- `packages/mcp-server/src/backfill.ts`

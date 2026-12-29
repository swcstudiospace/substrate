<!-- openwiki:v1 {"module":"packages/mcp-server/src (2/50)","sourcesHash":"8474cd120fe24a10ae2145b15f22daf34efeda1d61bba1f60c80b78d69961304","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/anchor.ts","packages/mcp-server/src/anda-attention.ts","packages/mcp-server/src/anda-docs-producer.ts","packages/mcp-server/src/anda-docs.ts","packages/mcp-server/src/anda-fake.ts","packages/mcp-server/src/anda-playbook.ts","packages/mcp-server/src/anda-sleep.ts","packages/mcp-server/src/anda-write-journal.ts","packages/mcp-server/src/anomaly-ewma.ts","packages/mcp-server/src/artefact-store.ts","packages/mcp-server/src/attestation.ts","packages/mcp-server/src/audit-alarm.ts","packages/mcp-server/src/backfill-run.ts"]} -->
# packages/mcp-server/src (2/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements background and supporting jobs for Solana anchoring, Anda/Nexus cognition, artefact storage, identity attestation, anomaly detection, audit alarming, and Notion backfill.

## Interface

- `packages/mcp-server/src/anchor.ts` exports `runAnchorJob`, `parseAnchorArgs`, `UsageError`, `anchorPlaneOptions`, `startAnchorPlane`, `runOnAnchorPlane`, `anchorDedupeKey`, `buildGraphHeads`, `readHourHeads`, `anchorMemo`, and constants/types including `DEVNET_GENESIS_HASH`, `MAX_HOURS_PER_RUN`, `ANCHOR_LOOKBACK_MS`, `ADDRESS_MEMO_LIMIT`, `REQUIRED_BALANCE_LAMPORTS`, `ANCHOR_SENT_SUBJECT`, `ANCHOR_FAILED_SUBJECT`, `AnchorDeps`, and `AnchorResult`.
- `packages/mcp-server/src/anda-attention.ts` exports `attentionScore`, `orderByScore`, `attentionSteering`, `observeGraphState`, `mergeSteeringItems`, `ATTENTION_DUE_SCORE`, and `ATTENTION_COMMITMENT_SCORE`.
- `packages/mcp-server/src/anda-docs-producer.ts` exports `runDocRefreshPollCycle`, `runDocRefreshPollOnce`, `registerDocRefreshProducer`, `DOC_REFRESH_JOB_NAME`, and `DOC_REFRESH_POLL_INTERVAL_MS`; `packages/mcp-server/src/anda-docs.ts` exports `createDocFormation`, `docEventKey`, `DOC_FORMATION_SUBJECT`, and `DOC_FORMATION_CONSUMER`.
- `packages/mcp-server/src/anda-fake.ts` exports `AndaFake` with `fetch`, `failNext`, `provision`, `seed`, and `seedCommitment`; `packages/mcp-server/src/anda-playbook.ts` exports `settleLaneOutcome`; `packages/mcp-server/src/anda-sleep.ts` exports `runAndaSleepTick`, `registerAndaSleepJob`, `readAndaSleepInput`, and `INTERVAL_JOB_SCHEDULER`.
- `packages/mcp-server/src/anda-write-journal.ts` exports `surfaceOfSpace`, `eventKind`, `writerOf`, `andaWriteJournalRow`, and `createAndaWriteJournal`.
- `packages/mcp-server/src/anomaly-ewma.ts` exports `newEwmaState`, `observe`, `newAnomalyState`, and `runAnomalyScan`; `packages/mcp-server/src/artefact-store.ts` exports `parseArtefactSettings`, `parsePut`, `ArtefactStore`, and `BlobStoreError`.
- `packages/mcp-server/src/attestation.ts` exports `buildTrackRecord`, `summarizeIds`, `buildAttestation`, `signAttestation`, `isAttestationShape`, and `verifyAttestation`; `packages/mcp-server/src/audit-alarm.ts` exports `createAuditUnwrittenAlarm`.
- `packages/mcp-server/src/backfill-run.ts` is an executable script taking a JSON file path or `-` for stdin, with no exported interface shown.

## Contracts

- `runAnchorJob` processes only candidates selected as closed, non-empty, and unanchored, capped at `MAX_HOURS_PER_RUN`; `--period` selects one whole UTC hour via `parseAnchorArgs`. Systemic anchor failures stop the run, bad-hour `digest-failed` cases continue only when the failure note was stored, and `store-failed` after a row/note failure stops before another send. Dry runs return before preconditions, sends, and stores.
- `attentionSteering` returns `[]` for an unknown surface, a thrown read, or a non-ok read; `mergeSteeringItems` preserves existing order and drops attention items whose `id` already exists.
- `runDocRefreshPollCycle` never rejects; a held or failed cycle returns `held: true` with the loaded cursor. Stored cursors only advance, and are clamped to one below the oldest pending coalescer cursor.
- `createDocFormation` returns `null` when disabled; otherwise each formed input is consumed under a key derived from the doc event and reference, and a non-ok Nexus receipt throws inside the consumer handler.
- `AndaFake.fetch` handles `GET /` and `POST /kip`, records method, path, authorization presence, and body, and can inject HTTP 500, thrown, or non-JSON failures for a bounded number of requests.
- `runAndaSleepTick` never rejects; it writes a `due` row before settlement and returns `null` without settling if that write fails.
- `createAndaWriteJournal.record` never throws, drops events when the sink is null or the in-flight bound is reached, and reports failures/saturation once per episode until recovery/drain.
- `newEwmaState` throws `RangeError` for invalid `alpha`, `warmup`, or `threshold`; non-finite observations change nothing. `runAnomalyScan` returns `skipped` when disabled, `unavailable` on read/deadline failure, and counts rather than throws publish failures.
- `ArtefactStore.put` is serialized per scope; an existing manifest for the same scope and digest is returned as deduped, quota/total checks reject before writing, and manifests are linked rather than renamed over an existing file. `get` and `reclaim` check that the manifest scope matches the requested scope.
- `verifyAttestation` returns `malformed` before signature verification when `isAttestationShape` fails, including when `key_id` disagrees with the signature header.
- `createAuditUnwrittenAlarm.report` never throws; within a window it only increments the suppressed count, and tool/surface strings are bounded and sanitized by `boundedTool`.

## Connections

- `packages/mcp-server/src/anchor.ts` depends on `@​substrate/ledger`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/greptime-errors.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/planes/nats.ts`, and `packages/mcp-server/src/service.ts` types.
- The Anda files depend on `packages/mcp-server/src/anda/graph-cognition.ts`, `packages/mcp-server/src/anda/port.ts`, `packages/mcp-server/src/anda/session-cognition.ts`, `packages/mcp-server/src/anda/formation.ts`, `packages/mcp-server/src/planes/doc-refresh.ts`, `packages/mcp-server/src/planes/anda.ts`, `packages/mcp-server/src/fabric-consumer.ts`, and `packages/mcp-server/src/fabric-outbox.ts`.
- `packages/mcp-server/src/anomaly-ewma.ts` depends on `@​substrate/observability`, `packages/mcp-server/src/fabric-outbox.ts`, and `packages/mcp-server/src/recall-snapshot.ts`; `packages/mcp-server/src/artefact-store.ts` depends on `packages/mcp-server/src/blob-store.ts`, `packages/mcp-server/src/env-flag.ts`, and `packages/mcp-server/src/repo-scope.ts`.
- `packages/mcp-server/src/attestation.ts` depends on `packages/mcp-server/src/handoff.ts`; `packages/mcp-server/src/backfill-run.ts` depends on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/backfill.ts`, and `packages/mcp-server/src/service.ts`.

## Review notes

- Check any change to anchor ordering, `isHourDataError`, adopt/alarm handling, re-reads via `anchorForPeriod`, and read-back comparison, since these control whether an hour can be sent twice or skipped.
- Check scoring/order changes in `anda-attention.ts`, cursor clamping in `anda-docs-producer.ts`, and the `due`-before-settlement write in `anda-sleep.ts`.
- Check scope isolation, quota accounting, index invalidation, and reclaim blob deletion in `artefact-store.ts`; a manifest/scope mismatch must remain indistinguishable from absence in `get`.
- Check `AndaFake` command handling against the wire shapes its `fetch` and `run` methods accept, and check attestation shape/signature coupling before changing field names or key handling.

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

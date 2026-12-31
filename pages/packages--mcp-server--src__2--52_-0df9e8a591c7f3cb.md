<!-- openwiki:v1 {"module":"packages/mcp-server/src (2/52)","sourcesHash":"0fe7066d5f16f70b81e22e9833161b37e2b87e60c168c63fdb7c0ebc03d0aec1","sourceSha":"b14b18ce2e37e24a2d55bf30a3853ac187e2e986","sources":["packages/mcp-server/src/anchor.ts","packages/mcp-server/src/anda-attention.ts","packages/mcp-server/src/anda-docs-producer.ts","packages/mcp-server/src/anda-docs.ts","packages/mcp-server/src/anda-fake.ts","packages/mcp-server/src/anda-playbook.ts","packages/mcp-server/src/anda-sleep.test-support.ts","packages/mcp-server/src/anda-sleep.ts","packages/mcp-server/src/anda-write-journal.ts","packages/mcp-server/src/anomaly-ewma.ts","packages/mcp-server/src/artefact-store.ts","packages/mcp-server/src/attestation.ts","packages/mcp-server/src/audit-alarm.ts","packages/mcp-server/src/backfill-run.ts"]} -->
# packages/mcp-server/src (2/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements Solana hourly anchoring, Anda/Nexus cognition integrations, artefact and attestation support, anomaly and audit alerting, and a Notion backfill loader.

## Interface

- `packages/mcp-server/src/anchor.ts`: exports `DEVNET_GENESIS_HASH`, `MAX_HOURS_PER_RUN`, `ANCHOR_LOOKBACK_MS`, `ADDRESS_MEMO_LIMIT`, `REQUIRED_BALANCE_LAMPORTS`, `AnchorFailReason`, `ANCHOR_SENT_SUBJECT`, `ANCHOR_FAILED_SUBJECT`, `AnchorFabricPayload`, `AnchorPublish`, `AnchorPlaneOptions`, `anchorPlaneOptions`, `startAnchorPlane`, `AnchorPlane`, `runOnAnchorPlane`, `anchorDedupeKey`, `AnchorEnv`, `AnchorDeps`, `AnchorCliOptions`, `ANCHOR_USAGE`, `UsageError`, `parseAnchorArgs`, `AnchorResult`, `ChainMember`, `HourHeads`, `buildGraphHeads`, `readHourHeads`, `anchorMemo`, and `runAnchorJob`. `runAnchorJob` is called by an entry point that supplies `AnchorDeps`; `parseAnchorArgs` parses `--period` and `--dry-run`.
- `packages/mcp-server/src/anda-attention.ts`: exports `ATTENTION_DIRECTIVE_PREFIX`, `ATTENTION_DUE_SCORE`, `ATTENTION_COMMITMENT_SCORE`, `ScoredAttentionDirective`, `AttentionSteeringOptions`, `GraphObservation`, `attentionScore`, `orderByScore`, `attentionSteering`, `observeGraphState`, and `mergeSteeringItems` over a `NexusPort`.
- `packages/mcp-server/src/anda-docs-producer.ts`: exports `DOC_REFRESH_JOB_NAME`, `DOC_REFRESH_POLL_INTERVAL_MS`, `DocRefreshPollOutcome`, `DocRefreshCycleDeps`, `DocRefreshProducerDeps`, `runDocRefreshPollCycle`, `runDocRefreshPollOnce`, and `registerDocRefreshProducer`.
- `packages/mcp-server/src/anda-docs.ts`: exports `DOC_FORMATION_SUBJECT`, `DOC_FORMATION_CONSUMER`, `DocFormationDeps`, `DocFormationResult`, `DocFormation`, `docEventKey`, and `createDocFormation`.
- `packages/mcp-server/src/anda-fake.ts`: exports `AndaRecordedRequest`, `AndaFailMode`, and `AndaFake` with `requests`, `failNext`, `provision`, `seed`, `seedCommitment`, and `fetch`.
- `packages/mcp-server/src/anda-playbook.ts`: exports `LaneClaim`, `LaneSettlement`, and `settleLaneOutcome`.
- `packages/mcp-server/src/anda-sleep.test-support.ts`: exports `BRAIN_ENV`, `GreptimeRecorder`, `recordingScheduler`, `substrateOver`, and `freshRecorder` for tests.
- `packages/mcp-server/src/anda-sleep.ts`: exports `ANDA_SLEEP_JOB_NAME`, `ANDA_SLEEP_INTERVAL_MS`, `ANDA_SLEEP_READ_DEADLINE_MS`, `ANDA_SLEEP_JOURNAL_WINDOW_LINES`, `ANDA_SLEEP_FORMED_CAP`, `AndaSleepLedger`, `AndaSleepHistory`, `JobRegistration`, `JobScheduler`, `AndaSleepJobDeps`, `AndaSleepTickDeps`, `INTERVAL_JOB_SCHEDULER`, `runAndaSleepTick`, `registerAndaSleepJob`, `AndaSleepInputDeps`, and `readAndaSleepInput`.
- `packages/mcp-server/src/anda-write-journal.ts`: exports `ANDA_JOURNAL_HOST_WRITER`, `ANDA_JOURNAL_UNBOUND_WRITER`, `ANDA_JOURNAL_MAX_IN_FLIGHT`, `ANDA_JOURNAL_MAX_ACTOR_LENGTH`, `surfaceOfSpace`, `eventKind`, `writerOf`, `andaWriteJournalRow`, `AndaWriteJournalSink`, `AndaWriteJournal`, and `createAndaWriteJournal`.
- `packages/mcp-server/src/anomaly-ewma.ts`: exports `ANOMALY_SERIES_AGGREGATE`, `ANOMALY_SUBJECT`, EWMA defaults and floor, `EwmaOptions`, `EwmaState`, `EwmaStep`, `newEwmaState`, `observe`, `AnomalyMetric`, `SourceMetricRow`, `SeriesReadResult`, `SeriesReader`, `AnomalyAlert`, `AnomalyStateOptions`, `AnomalyState`, `newAnomalyState`, `AnomalyScanResult`, and `runAnomalyScan`.
- `packages/mcp-server/src/artefact-store.ts`: exports artefact size/list/index constants, `ArtefactSettings`, `ArtefactManifest`, `parseArtefactSettings`, `PutInput`, `parsePut`, `PutOutcome`, `ArtefactStore` (`put`, `get`, `list`, `manifests`, `reclaim`), and re-exports `BlobStoreError`.
- `packages/mcp-server/src/attestation.ts`: exports `ATTESTATION_VERSION`, `TRACK_RECORD_LATEST`, `TrackRecordSection`, `TrackRecord`, `RECEIPTS_WINDOW`, `IdentityAttestation`, `summarizeIds`, `buildTrackRecord`, `buildAttestation`, `signAttestation`, `isAttestationShape`, and `verifyAttestation`.
- `packages/mcp-server/src/audit-alarm.ts`: exports `AuditUnwrittenInfo`, `AUDIT_ALARM_WINDOW_MS`, `AUDIT_ALARM_TOOL_MAX`, `AuditAlarm`, and `createAuditUnwrittenAlarm`.
- `packages/mcp-server/src/backfill-run.ts`: exports nothing; it reads `process.argv[2]`, loads rows from file or stdin, calls `Substrate.registerGraph`, and exits 0, 1, or 2 by outcome.

## Contracts

- `packages/mcp-server/src/anchor.ts`: `runAnchorJob` returns `{code, anchored, adopted, failed}`; it skips empty and already-anchored hours, caps candidates at `MAX_HOURS_PER_RUN`, re-checks `anchorForPeriod` before sending when the sweep map says absent, and stops before the next send on systemic `SystemicError`, non-hour-data store failures, lost `anchor.failed` warnings, and lost `anchor.written` notes. `isHourDataError` treats only `InvalidEventError` and `GreptimeError` messages starting `hour member ` as per-hour data errors. Adopt requires matching period, payer, signature, null error, root, and count; differing root/count takes the alarm path and returns `root-mismatch`. Sends require absolute keypair path, matching pubkey, devnet genesis, and `REQUIRED_BALANCE_LAMPORTS`, then read-back matching period, root, count, heads root, payer, signature flag, and null error. `anchorDedupeKey` prefixes failures with `failed:`; `runOnAnchorPlane` closes the plane in `finally` and swallows close rejection. `readHourHeads` throws on missing members or conflicting duplicate rows and returns `null` when no records exist; `storeAnchor` inserts leaves before the anchor row.
- `packages/mcp-server/src/anda-attention.ts`: `attentionSteering` returns `[]` for no space, thrown reads, or non-ok reads; `orderByScore` sorts score descending then id by code unit; `mergeSteeringItems` preserves existing order and drops attention ids already present.
- `packages/mcp-server/src/anda-docs-producer.ts`: `runDocRefreshPollCycle` never rejects; held polls and unexpected errors return `held: true` with zero counts. The stored cursor advances only above the loaded cursor and is clamped to one below `oldestPendingCursor()`. `registerDocRefreshProducer` returns `null` when disabled, prevents overlapping ticks, and flushes the coalescer on cancel with errors swallowed.
- `packages/mcp-server/src/anda-docs.ts`: `createDocFormation` returns `null` when disabled; `form` consumes each `docObserveInputs` entry under `DOC_FORMATION_CONSUMER` and throws inside the handler when `port.observe` returns non-ok.
- `packages/mcp-server/src/anda-fake.ts`: `AndaFake.fetch` records method, path, authorization presence, and body; `failNext` injects `http500`, `throw`, or `garbage`. Unknown spaces return 404, replayed idempotency keys return stored results only when no result failed, evidence update returns `EvidenceCorrectionRequired`, and unknown commands return `InvalidSyntax`.
- `packages/mcp-server/src/anda-playbook.ts` and `packages/mcp-server/src/anda-attention.ts`: `settleLaneOutcome` and `observeGraphState` return `input-refused` when the observation builder returns `null`, `unavailable` on throw or malformed receipt, otherwise the port reason or `{ok: true}`.
- `packages/mcp-server/src/anda-sleep.ts`: `runAndaSleepTick` never rejects, writes a `due` row before calling `runSleepBridge`, and returns `null` when input is null, no scope is due, or either ledger insert fails. `readAndaSleepInput` returns `null` on error or deadline; `formedInstants` returns `[]` for `ENOENT`, drops a partial first tail line and trailing incomplete line, and throws on corrupt complete lines or resolved lines without a string `at`.
- `packages/mcp-server/src/anda-write-journal.ts`: `record` never throws, drops events when sink is null or `inFlight >= maxInFlight`, and reports saturation and failure once per episode. `writerOf` returns the host writer for null/empty actor, `unbound` for overlong or non-matching actors, else the actor when `spaceForSurface(actor) === event.space`.
- `packages/mcp-server/src/anomaly-ewma.ts`: `newEwmaState` throws `RangeError` for alpha outside `(0,1]`, non-integer or negative warmup, or non-positive threshold. `observe` leaves state unchanged for non-finite values, scores against prior state, alerts only when armed, count reaches warmup, and `|z| >= threshold`, and re-arms below half threshold. `runAnomalyScan` returns `skipped` when disabled, throws `RangeError` for non-positive deadline, returns `unavailable` on read failure, counts publish failures without throwing, and skips buckets at or before `lastBucketMs`.
- `packages/mcp-server/src/artefact-store.ts`: `parseArtefactSettings` rejects non-positive-integer byte settings and enabled mode without an absolute `SUBSTRATE_ARTEFACT_DIR`. `parsePut` rejects bad names, media types, missing/invalid base64, empty decodes, and oversize payloads. `ArtefactStore.put` serializes per scope, dedupes an existing in-scope manifest, enforces per-scope and total quotas, writes the blob before linking the manifest, and returns the first manifest on `EEXIST`; `get` and `reclaim` return `null` for manifests outside the scope.
- `packages/mcp-server/src/attestation.ts`: `isAttestationShape` requires version 1, non-empty surface and `issued_at`, valid sections, and `key_id` agreement with `signature.key_id` or both null; `verifyAttestation` returns `malformed` for bad shape and otherwise delegates to `verifyHandoff`. `summarizeIds` reports full count and newest five ids reversed.
- `packages/mcp-server/src/audit-alarm.ts`: `report` never throws, suppresses repeats inside the window while counting them, truncates tool/surface at `AUDIT_ALARM_TOOL_MAX` with control and surrogate code points replaced, and swallows enqueue throws, rejections, null, and false while restoring the count for the originating window.
- `packages/mcp-server/src/backfill-run.ts`: it exits 2 without a source argument, 1 on JSON parse failure or missing `substrate.index`, 0 when no plans exist or all registrations succeed, and 1 when any registration fails.

## Connections

- `packages/mcp-server/src/anchor.ts` depends on `@​substrate/ledger`, `node:path`, and internal `event.ts`, `greptime.ts`, `greptime-errors.ts`, `redact.ts`, `config.ts`, `planes/nats.ts`, and `service.ts`.
- `packages/mcp-server/src/anda-attention.ts`, `packages/mcp-server/src/anda-docs.ts`, `packages/mcp-server/src/anda-playbook.ts`, and `packages/mcp-server/src/anda-sleep.ts` depend on internal `anda/` modules and `anda/port.ts`; `packages/mcp-server/src/anda-docs.ts` also uses `fabric-consumer.ts`, `fabric-outbox.ts`, and `planes/doc-refresh.ts`.
- `packages/mcp-server/src/anda-docs-producer.ts` depends on `anda-sleep.ts`, `event-dead-letter.ts`, `planes/doc-refresh.ts`, and `redact.ts`; `packages/mcp-server/src/anda-sleep.ts` also uses `greptime.ts` and `node:crypto`/`node:fs/promises`.
- `packages/mcp-server/src/anda-sleep.test-support.ts` depends on `anda-fake.ts`, `anda-sleep.ts`, `config.ts`, and `service.ts`; `packages/mcp-server/src/anda-write-journal.ts` depends on `greptime.ts`, `anda/port.ts`, and `planes/anda.ts`.
- `packages/mcp-server/src/anomaly-ewma.ts` depends on `@​substrate/observability`, `fabric-outbox.ts`, and `recall-snapshot.ts`; `packages/mcp-server/src/artefact-store.ts` depends on `node:crypto`, `node:fs/promises`, `node:path`, `blob-store.ts`, `env-flag.ts`, and `repo-scope.ts`.
- `packages/mcp-server/src/attestation.ts` depends on `handoff.ts` and `types.ts`; `packages/mcp-server/src/audit-alarm.ts` depends on `fabric-outbox.ts`; `packages/mcp-server/src/backfill-run.ts` depends on `config.ts`, `backfill.ts`, and `service.ts`.

## Review notes

- Check `packages/mcp-server/src/anchor.ts` changes against candidate selection, adopt/alarm/send branching, pre-send row re-checks, systemic stop conditions, dedupe-key construction, and the order of leaf insertion, anchor-row insertion, note emission, and fabric announcement.
- Check Anda changes for fail-open versus fail-closed boundaries: thrown port calls, malformed receipts, disabled-feature `null` returns, cursor advancement in `packages/mcp-server/src/anda-docs-producer.ts`, and the pre-settlement `due` write in `packages/mcp-server/src/anda-sleep.ts`.
- Check `packages/mcp-server/src/anda-fake.ts` changes for request recording, idempotency replay conditions, status-code mapping, and command parsing, since other tests use it as the Nexus stand-in.
- Check storage changes for scope isolation: manifest scope re-checks in `packages/mcp-server/src/artefact-store.ts`, quota/total accounting on dedupe and failure, writer attribution rules in `packages/mcp-server/src/anda-write-journal.ts`, and shape checks before signature verification in `packages/mcp-server/src/attestation.ts`.
- Check alerting changes for suppression and retry semantics in `packages/mcp-server/src/audit-alarm.ts`, deadline handling and per-series bucket tracking in `packages/mcp-server/src/anomaly-ewma.ts`, and exit-code paths in `packages/mcp-server/src/backfill-run.ts`.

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
- `packages/mcp-server/src/anda-sleep.test-support.ts`
- `packages/mcp-server/src/anda-sleep.ts`
- `packages/mcp-server/src/anda-write-journal.ts`
- `packages/mcp-server/src/anomaly-ewma.ts`
- `packages/mcp-server/src/artefact-store.ts`
- `packages/mcp-server/src/attestation.ts`
- `packages/mcp-server/src/audit-alarm.ts`
- `packages/mcp-server/src/backfill-run.ts`

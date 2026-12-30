<!-- openwiki:v1 {"module":"packages/mcp-server/src (2/52)","sourcesHash":"4c491a1a7ca834e60d36414c6e1ab031f847d1a48d02504c71ae5aca73b4ec78","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/anchor.ts","packages/mcp-server/src/anda-attention.ts","packages/mcp-server/src/anda-docs-producer.ts","packages/mcp-server/src/anda-docs.ts","packages/mcp-server/src/anda-fake.ts","packages/mcp-server/src/anda-playbook.ts","packages/mcp-server/src/anda-sleep.test-support.ts","packages/mcp-server/src/anda-sleep.ts","packages/mcp-server/src/anda-write-journal.ts","packages/mcp-server/src/anomaly-ewma.ts","packages/mcp-server/src/artefact-store.ts","packages/mcp-server/src/attestation.ts","packages/mcp-server/src/audit-alarm.ts","packages/mcp-server/src/backfill-run.ts"]} -->
# packages/mcp-server/src (2/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements hourly Solana anchoring, Anda/Nexus cognition jobs, and supporting artefact storage, anomaly detection, attestation, and audit alarming.

## Interface

- `packages/mcp-server/src/anchor.ts`: exports `DEVNET_GENESIS_HASH`, `MAX_HOURS_PER_RUN`, `ANCHOR_LOOKBACK_MS`, `ADDRESS_MEMO_LIMIT`, `REQUIRED_BALANCE_LAMPORTS`, `ANCHOR_SENT_SUBJECT`, `ANCHOR_FAILED_SUBJECT`, `ANCHOR_USAGE`, `UsageError`, `anchorPlaneOptions`, `startAnchorPlane`, `runOnAnchorPlane`, `anchorDedupeKey`, `parseAnchorArgs`, `buildGraphHeads`, `readHourHeads`, `anchorMemo`, and `runAnchorJob`, plus `AnchorDeps`, `AnchorEnv`, `AnchorCliOptions`, `AnchorResult`, `AnchorPublish`, `AnchorPlane`, `ChainMember`, and `HourHeads` types. Internal helpers include `checkPreconditions`, `checkAdopt`, `storeAnchor`, `emitWritten`, and `emitFailed`; no external caller is shown in the given source.
- `packages/mcp-server/src/anda-attention.ts`: exports `ATTENTION_DIRECTIVE_PREFIX`, `ATTENTION_DUE_SCORE`, `ATTENTION_COMMITMENT_SCORE`, `attentionScore`, `orderByScore`, `attentionSteering`, `observeGraphState`, and `mergeSteeringItems`.
- `packages/mcp-server/src/anda-docs-producer.ts`: exports `DOC_REFRESH_JOB_NAME`, `DOC_REFRESH_POLL_INTERVAL_MS`, `runDocRefreshPollCycle`, `runDocRefreshPollOnce`, and `registerDocRefreshProducer`.
- `packages/mcp-server/src/anda-docs.ts`: exports `DOC_FORMATION_SUBJECT`, `DOC_FORMATION_CONSUMER`, `docEventKey`, and `createDocFormation`.
- `packages/mcp-server/src/anda-fake.ts`: exports `AndaFake` with `fetch`, `failNext`, `provision`, `seed`, and `seedCommitment`, and `AndaRecordedRequest` and `AndaFailMode` types.
- `packages/mcp-server/src/anda-playbook.ts`: exports `LaneClaim`, `LaneSettlement`, and `settleLaneOutcome`.
- `packages/mcp-server/src/anda-sleep.ts`: exports `ANDA_SLEEP_JOB_NAME`, `ANDA_SLEEP_INTERVAL_MS`, `ANDA_SLEEP_READ_DEADLINE_MS`, `ANDA_SLEEP_JOURNAL_WINDOW_LINES`, `ANDA_SLEEP_FORMED_CAP`, `INTERVAL_JOB_SCHEDULER`, `runAndaSleepTick`, `registerAndaSleepJob`, and `readAndaSleepInput`.
- `packages/mcp-server/src/anda-sleep.test-support.ts`: exports `BRAIN_ENV`, `GreptimeRecorder`, `recordingScheduler`, `substrateOver`, and `freshRecorder` for tests.
- `packages/mcp-server/src/anda-write-journal.ts`: exports `ANDA_JOURNAL_HOST_WRITER`, `ANDA_JOURNAL_UNBOUND_WRITER`, `ANDA_JOURNAL_MAX_IN_FLIGHT`, `ANDA_JOURNAL_MAX_ACTOR_LENGTH`, `surfaceOfSpace`, `eventKind`, `writerOf`, `andaWriteJournalRow`, and `createAndaWriteJournal`.
- `packages/mcp-server/src/anomaly-ewma.ts`: exports `ANOMALY_SERIES_AGGREGATE`, `ANOMALY_SUBJECT`, EWMA defaults, `newEwmaState`, `observe`, `newAnomalyState`, and `runAnomalyScan`.
- `packages/mcp-server/src/artefact-store.ts`: exports artefact limits, `parseArtefactSettings`, `parsePut`, `ArtefactStore` with `put`, `get`, `list`, `manifests`, and `reclaim`, and re-exports `BlobStoreError`.
- `packages/mcp-server/src/attestation.ts`: exports `ATTESTATION_VERSION`, `TRACK_RECORD_LATEST`, `RECEIPTS_WINDOW`, `summarizeIds`, `buildTrackRecord`, `buildAttestation`, `signAttestation`, `isAttestationShape`, and `verifyAttestation`.
- `packages/mcp-server/src/audit-alarm.ts`: exports `AUDIT_ALARM_WINDOW_MS`, `AUDIT_ALARM_TOOL_MAX`, `AuditUnwrittenInfo`, `AuditAlarm`, and `createAuditUnwrittenAlarm`.
- `packages/mcp-server/src/backfill-run.ts`: shown as an executable script reading `process.argv[2]`, file or stdin input, and calling `Substrate` methods; it exports nothing.

## Contracts

- `packages/mcp-server/src/anchor.ts`: `parseAnchorArgs` throws `UsageError` for missing, non-whole-hour, or unknown `--period` arguments. `runAnchorJob` returns `code: 1` on coverage/anchor read failure, hour-data or store failures, systemic precondition/adopt/send failures, root mismatch, and lost `anchor.failed` or `anchor.written` notes; systemic paths return before processing further hours. Adoption requires a confirmed transaction memo with matching period, payer equal to `env.pubkey`, `payerSigned`, and `err === null`; matching root and count adopts, differing root/count alarms. Before sending, it re-reads `anchorForPeriod`. After sending, read-back must match period, root, count, heads root, payer, signing, and error state. `storeAnchor` inserts chain leaves before the anchor row. `buildGraphHeads` skips members with null `graph_id`, groups by graph and session, sorts members by id, and throws on an empty chain.
- `packages/mcp-server/src/anda-attention.ts`: `attentionSteering` returns `[]` for no space, a thrown read, or a non-`ok` read. `mergeSteeringItems` preserves existing order and appends only attention ids not already present.
- `packages/mcp-server/src/anda-docs-producer.ts`: `runDocRefreshPollCycle` catches unexpected failures and returns a held outcome with the loaded cursor; it stores a cursor only when greater than the loaded value and caps it at one below the oldest pending coalescer cursor. `runDocRefreshPollOnce` returns held cycles unchanged and otherwise flushes the coalescer.
- `packages/mcp-server/src/anda-docs.ts`: `createDocFormation` returns `null` when disabled; its handler throws when `port.observe` returns non-`ok`.
- `packages/mcp-server/src/anda-sleep.ts`: `runAndaSleepTick` catches input-read errors, returns `null` for null input or no due scope, writes a `due` row before `runSleepBridge`, and returns `null` if that write fails. `formedInstants` returns `[]` for `ENOENT`, throws on other read errors, malformed resolved lines, or unreadable instants, and `readAndaSleepInput` converts errors or deadline expiry to `null`.
- `packages/mcp-server/src/anda-write-journal.ts`: `writerOf` returns the host writer for null/empty actor, the unbound writer for over-length or space-mismatched actor, and the actor only when `spaceForSurface(actor) === event.space`. `createAndaWriteJournal.record` drops events when sink is null or `maxInFlight` is reached, catches synchronous insert errors, and reports failures or saturation once per episode until success or drain.
- `packages/mcp-server/src/anomaly-ewma.ts`: `newEwmaState` throws `RangeError` for invalid alpha, warmup, or threshold; `observe` leaves state unchanged for non-finite values, alerts only when armed, count reaches warmup, and |z| reaches threshold, and re-arms below half threshold. `runAnomalyScan` returns `skipped` when disabled, throws `RangeError` for non-positive deadline, returns `unavailable` for failed/late/non-rows reads, skips null metrics and buckets at or before the last folded bucket, and counts publish failures without throwing.
- `packages/mcp-server/src/artefact-store.ts`: `parseArtefactSettings` and `parsePut` return `{ ok: false, problem }` for invalid numbers, directory, name, media type, base64, or size. `ArtefactStore.put` serializes per scope, returns the prior manifest on same-scope dedupe, enforces per-scope and total quotas, uses hard-link creation that preserves an existing manifest on `EEXIST`, and rolls back the total reservation when no manifest is stored. `get` and `reclaim` return `null` when the manifest is absent or its scope differs.
- `packages/mcp-server/src/attestation.ts`: `isAttestationShape` rejects wrong version, empty surface or issued time, malformed sections, unsigned bodies with a key id, and signed bodies whose `key_id` differs from `signature.key_id`; `verifyAttestation` returns `malformed` for those shapes and otherwise delegates to `verifyHandoff`.
- `packages/mcp-server/src/audit-alarm.ts`: `createAuditUnwrittenAlarm.report` suppresses reports inside the current window, bounds and sanitizes tool and surface names, JSON-encodes them in the stderr line, swallows enqueue and stderr failures, and restores suppressed counts when an enqueue for the current window fails.

## Connections

- `packages/mcp-server/src/anchor.ts` depends on `@​substrate/ledger`, `node:path`, and local `event.ts`, `greptime.ts`, `greptime-errors.ts`, `redact.ts`, `config.ts`, `planes/nats.ts`, and `service.ts` types.
- Anda files depend on local `anda/graph-cognition.ts`, `anda/port.ts`, `anda/session-cognition.ts`, `anda/formation.ts`, `anda-sleep.ts`, `event-dead-letter.ts`, `planes/doc-refresh.ts`, `fabric-consumer.ts`, `fabric-outbox.ts`, `greptime.ts`, `redact.ts`, and `planes/anda.ts`.
- `packages/mcp-server/src/anomaly-ewma.ts` depends on `@​substrate/observability`, local `fabric-outbox.ts` types, and `recall-snapshot.ts`.
- `packages/mcp-server/src/artefact-store.ts` depends on `node:crypto`, `node:fs/promises`, `node:path`, and local `blob-store.ts`, `env-flag.ts`, and `repo-scope.ts` types.
- `packages/mcp-server/src/attestation.ts` depends on local `handoff.ts` and `types.ts`; `packages/mcp-server/src/audit-alarm.ts` depends on local `fabric-outbox.ts` types; `packages/mcp-server/src/backfill-run.ts` depends on local `config.ts`, `backfill.ts`, and `service.ts`.

## Review notes

- Check changes to anchor limits, genesis hash, balance requirement, memo formats, dedupe keys, adopt/alarm branching, and the order of leaf insertion, anchor-row insertion, note emission, publishing, and `onAnchored`.
- Check Anda scoring weights and ordering, fail-open return paths, cursor advancement and flush behaviour, consumer dedupe keys, sleep `due`-before-settlement ordering, journal actor binding, in-flight bounds, and fake idempotency, purge, search, and required-attribute handling.
- Check EWMA warmup, hysteresis, variance floor, bucket de-duplication, and deadline handling; artefact scope hashing, quota accounting, index eviction, and reclaim blob retention; attestation shape and key-id checks; and audit alarm window, count restoration, and name bounding.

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

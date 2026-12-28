<!-- openwiki:v1 {"module":"packages/mcp-server/src (2/50)","sourcesHash":"5a373d285db41e99395a1961441e2e610608a4019e96cc5ea1b090696d5eea9c","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/anchor.ts","packages/mcp-server/src/anda-attention.ts","packages/mcp-server/src/anda-docs-producer.ts","packages/mcp-server/src/anda-docs.ts","packages/mcp-server/src/anda-fake.ts","packages/mcp-server/src/anda-playbook.ts","packages/mcp-server/src/anda-sleep.ts","packages/mcp-server/src/anda-write-journal.ts","packages/mcp-server/src/anomaly-ewma.ts","packages/mcp-server/src/artefact-store.ts","packages/mcp-server/src/attestation.ts","packages/mcp-server/src/audit-alarm.ts","packages/mcp-server/src/backfill-run.ts","packages/mcp-server/src/backfill.ts"]} -->
# packages/mcp-server/src (2/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements hourly ledger anchoring, Anda/Nexus cognition jobs, scoped artefact storage, identity attestation, anomaly and audit signalling, and Notion backfill mapping.

## Interface

- `packages/mcp-server/src/anchor.ts`: `runAnchorJob`, `parseAnchorArgs`/`UsageError`/`ANCHOR_USAGE`, `anchorPlaneOptions`, `startAnchorPlane`, `runOnAnchorPlane`, `anchorDedupeKey`, `buildGraphHeads`, `readHourHeads`, `anchorMemo`, plus `DEVNET_GENESIS_HASH`, `MAX_HOURS_PER_RUN`, `ANCHOR_LOOKBACK_MS`, `ADDRESS_MEMO_LIMIT`, `REQUIRED_BALANCE_LAMPORTS`, `ANCHOR_SENT_SUBJECT`, `ANCHOR_FAILED_SUBJECT` and the `AnchorDeps`/`AnchorEnv`/`AnchorResult`/`AnchorPlane` types. `packages/mcp-server/src/backfill-run.ts` is a non-exporting executable using `backfill.ts` and `service.ts`.
- `packages/mcp-server/src/anda-attention.ts`: `attentionScore`, `orderByScore`, `attentionSteering`, `observeGraphState`, `mergeSteeringItems`, `ATTENTION_*` constants. `packages/mcp-server/src/anda-playbook.ts`: `settleLaneOutcome`. `packages/mcp-server/src/anda-docs.ts`: `createDocFormation`, `docEventKey`, `DOC_FORMATION_*`. `packages/mcp-server/src/anda-docs-producer.ts`: `runDocRefreshPollCycle`, `runDocRefreshPollOnce`, `registerDocRefreshProducer`, `DOC_REFRESH_*`. `packages/mcp-server/src/anda-sleep.ts`: `runAndaSleepTick`, `registerAndaSleepJob`, `readAndaSleepInput`, `INTERVAL_JOB_SCHEDULER`, `ANDA_SLEEP_*`. `packages/mcp-server/src/anda-write-journal.ts`: `createAndaWriteJournal`, `andaWriteJournalRow`, `surfaceOfSpace`, `eventKind`, `writerOf`, `ANDA_JOURNAL_*`.
- `packages/mcp-server/src/anda-fake.ts`: `AndaFake` with `fetch`, `provision`, `seed`, `seedCommitment`, `failNext`. `packages/mcp-server/src/anomaly-ewma.ts`: `newEwmaState`, `observe`, `newAnomalyState`, `runAnomalyScan`, `ANOMALY_*`. `packages/mcp-server/src/artefact-store.ts`: `parseArtefactSettings`, `parsePut`, `ArtefactStore`, `ARTEFACT_*`, re-exported `BlobStoreError`. `packages/mcp-server/src/attestation.ts`: `buildTrackRecord`, `summarizeIds`, `buildAttestation`, `signAttestation`, `verifyAttestation`, `isAttestationShape`, `ATTESTATION_VERSION`, `TRACK_RECORD_LATEST`, `RECEIPTS_WINDOW`. `packages/mcp-server/src/audit-alarm.ts`: `createAuditUnwrittenAlarm`, `AUDIT_ALARM_*`. `packages/mcp-server/src/backfill.ts`: `mapNotionRows`, `toSurface`, `toNodeState`, `nodeIdFromTitle`, `identifierFromLinearUrl`.

## Contracts

- `anchor.ts` processes closed hours ascending, at most 24 non-empty candidates in a 7-day lookback; empty hours consume no budget. `isHourDataError` distinguishes `InvalidEventError` and `hour member ` `GreptimeError`s, which emit `digest-failed` and continue, from other digest errors, which emit `store-failed` and return. Systemic failures via `SystemicError` (`wrong-cluster`, `signer-mismatch`, `unfunded`, `rpc-unreadable`, `send-failed`, `store-failed`) return before the next send. Adoption requires confirmed memo, payer, signature, no error, matching period, and genesis check; equal root/count adopts, differing root/count writes unless already anchored then emits `root-mismatch`. Send path re-reads `anchorForPeriod` when the sweep map says absent, re-checks preconditions once, verifies read-back fields including `headsRootHex`, stores leaves before the anchor row via `storeAnchor`, and only then emits `anchor.written`; lost notes become `store-failed` without resending. `dryRun` sends and writes nothing. `anchorDedupeKey` prefixes failures with `failed:`.
- `anda-attention.ts` scores due as 2 and commitment as 1, sorts score descending then `id` by code unit; `attentionSteering` returns `[]` for no space, thrown, or non-ok reads; `mergeSteeringItems` preserves existing order and drops duplicate ids. `anda-playbook.ts` and `observeGraphState` map null-formed inputs to `input-refused`, thrown port calls to `unavailable`.
- `anda-docs-producer.ts` cycles never reject; held polls leave the cursor untouched, stored cursor is capped to one below the oldest pending cursor and never moves backwards. `anda-docs.ts` returns null when disabled, consumes each distinct reference under `doc-refresh:<​docKey>:<​cursor>|<​reference key>`, and throws inside the handler when `port.observe` is not ok. `anda-sleep.ts` writes a `due` row before settlement and returns null if that insert fails; ticks never reject, journal tail is bounded by `ANDA_SLEEP_JOURNAL_WINDOW_LINES` and formed count by `ANDA_SLEEP_FORMED_CAP`. `anda-write-journal.ts` drops events at `ANDA_JOURNAL_MAX_IN_FLIGHT`, reports saturation/failure once per episode, and attributes non-matching or over-long actors as `unbound`.
- `anomaly-ewma.ts` validates options with `RangeError`, ignores non-finite values, scores before updating, floors variance at `1e-9`, alerts only after warmup, and re-arms below half threshold; disabled scans return `skipped`, failed reads return `unavailable`, failed publishes are counted. `artefact-store.ts` validates settings and put inputs, bounds base64 before decoding, serialises puts per scope, counts quota and store total before writing, uses `link` so an existing `(scope, digest)` manifest stands, and `get` returns null for another scope's digest. `attestation.ts` rejects shapes whose `key_id` disagrees with the signature or whose signed body lacks a key id, otherwise delegates to `verifyHandoff`. `audit-alarm.ts` alarms at most once per window, carries suppressed counts forward, and swallows enqueue and stderr failures. `backfill.ts` skips rows without Graph ID or node id, synthesises nodes for orphan steps, and maps unknown surfaces/states to null.

## Connections

`anchor.ts` depends on `@​substrate/ledger`, `event.ts`, `greptime.ts`, `greptime-errors.ts`, `redact.ts`, `config.ts`, `planes/nats.ts` types, and `service.ts` types. Anda files depend on `anda/graph-cognition.ts`, `anda/session-cognition.ts`, `anda/port.ts`, `anda/formation.ts`, `fabric-consumer.ts`, `fabric-outbox.ts`, `planes/doc-refresh.ts`, `planes/anda.ts`, `anda-sleep.ts`, and `event-dead-letter.ts`. `anomaly-ewma.ts` uses `@​substrate/observability`, `fabric-outbox.ts`, and `recall-snapshot.ts`. `artefact-store.ts` uses `blob-store.ts`, `env-flag.ts`, `repo-scope.ts`. `attestation.ts` uses `handoff.ts` and `types.ts`; `backfill.ts` uses `types.ts`; `backfill-run.ts` uses `config.ts` and `service.ts`.

## Review notes

Check changes to dedupe keys, cursor arithmetic, per-scope serialisation and quota accounting, fail-open versus fail-closed branches, code-unit ordering, bounded inputs and redacted error text, the leaves-before-row write in `storeAnchor`, the note-before-envelope order in `anchor.ts`, and shape checks that run before signature verification in `attestation.ts`.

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

<!-- openwiki:v1 {"module":"packages/mcp-server/src (2/49)","sourcesHash":"9aa460b992b70308de9a69ffbb496cdc46472502e7df2a6e8a4c5985c7e66abb","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/anchor.ts","packages/mcp-server/src/anda-attention.ts","packages/mcp-server/src/anda-docs-producer.ts","packages/mcp-server/src/anda-docs.ts","packages/mcp-server/src/anda-fake.ts","packages/mcp-server/src/anda-playbook.ts","packages/mcp-server/src/anda-sleep.ts","packages/mcp-server/src/anda-write-journal.ts","packages/mcp-server/src/anomaly-ewma.ts","packages/mcp-server/src/artefact-store.ts","packages/mcp-server/src/attestation.ts","packages/mcp-server/src/audit-alarm.ts","packages/mcp-server/src/backfill-run.ts","packages/mcp-server/src/backfill.ts"]} -->
# packages/mcp-server/src (2/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements hourly ledger anchoring, Anda/Nexus cognition integrations, and supporting stores, detectors, attestations, alarms, and Notion backfill.

## Interface

- `packages/mcp-server/src/anchor.ts`: `runAnchorJob(deps)`, `parseAnchorArgs(argv)`, `anchorPlaneOptions(settings)`, `startAnchorPlane`, `runOnAnchorPlane`, `anchorDedupeKey`, `buildGraphHeads`, `readHourHeads`, `anchorMemo`, plus constants `MAX_HOURS_PER_RUN`, `ANCHOR_LOOKBACK_MS`, `ADDRESS_MEMO_LIMIT`, `REQUIRED_BALANCE_LAMPORTS`, `DEVNET_GENESIS_HASH`, subjects, and types `AnchorDeps`, `AnchorResult`, `AnchorFailReason`. `parseAnchorArgs` throws `UsageError`.
- `packages/mcp-server/src/anda-attention.ts`: `attentionSteering`, `observeGraphState`, `mergeSteeringItems`, `attentionScore`, `orderByScore`, `ATTENTION_DUE_SCORE`, `ATTENTION_COMMITMENT_SCORE`, `ATTENTION_DIRECTIVE_PREFIX`.
- `packages/mcp-server/src/anda-docs-producer.ts`: `runDocRefreshPollCycle`, `runDocRefreshPollOnce`, `registerDocRefreshProducer`, `DOC_REFRESH_JOB_NAME`, `DOC_REFRESH_POLL_INTERVAL_MS`.
- `packages/mcp-server/src/anda-docs.ts`: `createDocFormation` returning `DocFormation|null`, `docEventKey`, `DOC_FORMATION_CONSUMER`.
- `packages/mcp-server/src/anda-fake.ts`: class `AndaFake` with `fetch`, `failNext`, `provision`, `seed`, `seedCommitment`, and `requests`.
- `packages/mcp-server/src/anda-playbook.ts`: `settleLaneOutcome`. `packages/mcp-server/src/anda-sleep.ts`: `runAndaSleepTick`, `registerAndaSleepJob`, `readAndaSleepInput`, `INTERVAL_JOB_SCHEDULER`, and its limit constants. `packages/mcp-server/src/anda-write-journal.ts`: `createAndaWriteJournal`, `andaWriteJournalRow`, `surfaceOfSpace`, `writerOf`, `eventKind`.
- `packages/mcp-server/src/anomaly-ewma.ts`: `newEwmaState`, `observe`, `newAnomalyState`, `runAnomalyScan`. `packages/mcp-server/src/artefact-store.ts`: `parseArtefactSettings`, `parsePut`, class `ArtefactStore` with `list`, `put`, `get`, and re-exported `BlobStoreError`. `packages/mcp-server/src/attestation.ts`: `summarizeIds`, `buildTrackRecord`, `buildAttestation`, `signAttestation`, `isAttestationShape`, `verifyAttestation`. `packages/mcp-server/src/audit-alarm.ts`: `createAuditUnwrittenAlarm`. `packages/mcp-server/src/backfill.ts`: `mapNotionRows`, `toSurface`, `toNodeState`, `nodeIdFromTitle`, `identifierFromLinearUrl`; `packages/mcp-server/src/backfill-run.ts` is an executable that reads JSON from a file or stdin, calls `mapNotionRows`, and calls `Substrate.registerGraph` per plan.

## Contracts

- `packages/mcp-server/src/anchor.ts`: candidates are closed, ascending, at most 24 non-empty peeked hours in the 7-day window. `isHourDataError` distinguishes `InvalidEventError` and `hour member ` `GreptimeError` (report `digest-failed`, continue if the warning was stored) from other failures (`store-failed`, return). `checkPreconditions` runs once before the first send and throws `SystemicError` for relative keypair path, signer mismatch, wrong genesis, unreadable RPC, or balance below `REQUIRED_BALANCE_LAMPORTS`. `checkAdopt` returns `none`, `adopt` on equal root/count after payer/signature/error and cluster checks, or `alarm` on differing root/count. Before sending, code re-reads `anchorForPeriod` and skips if present; after sending it verifies the read-back memo, payer, signature, error, and heads root before `storeAnchor`, which inserts chain leaves before the anchor row. If `emitWritten` does not report `stored`, it reports `store-failed` and returns without resending. `announce` runs once per hour, only after that check, and deletes the announced mark if publish is not `ok`. Dry-run candidates only log.
- `packages/mcp-server/src/anda-attention.ts`: `attentionScore` adds 2 if due and 1 if commitment; `orderByScore` sorts by score descending then `id` by code-unit. `attentionSteering` returns `[]` for no space, thrown read, or non-`ok` read. `mergeSteeringItems` preserves existing order and drops attention items whose `id` already exists.
- `packages/mcp-server/src/anda-docs-producer.ts`: `runDocRefreshPollCycle` catches unexpected errors and returns `held:true`; held polls return the loaded cursor. The stored cursor is capped to `oldestPendingCursor()-1` when present and only stored when greater than the loaded value. `registerDocRefreshProducer` returns `null` when disabled and suppresses overlapping ticks.
- `packages/mcp-server/src/anda-sleep.ts`: `runAndaSleepTick` returns `null` on thrown input read, null input, or no scope; it inserts a `due` row before `runSleepBridge` and returns `null` without settling if that insert throws. `formedInstants` reads only a bounded tail, drops the trailing partial line, and throws on corrupt complete lines or missing instants, which `readAndaSleepInput` converts to `null`.
- `packages/mcp-server/src/anda-write-journal.ts`: `record` returns silently with no sink, drops events at `maxInFlight` (default 64), and reports failure or saturation once per episode. `writerOf` returns `ANDA_JOURNAL_UNBOUND_WRITER` when actor length exceeds 64 or `spaceForSurface(actor) !== event.space`.
- `packages/mcp-server/src/anomaly-ewma.ts`: `newEwmaState` throws `RangeError` for invalid alpha, warmup, or threshold. `observe` leaves state unchanged for non-finite values, scores against the prior state, alerts only when armed, at/after warmup, and `|z|>=threshold`, and re-arms below `threshold/2`. `runAnomalyScan` returns `skipped` before reading when disabled, `unavailable` on deadline/read failure, skips buckets at or before `lastBucketMs`, and counts publish failures instead of throwing.
- `packages/mcp-server/src/artefact-store.ts`: `parsePut` rejects missing/invalid name, media type, or base64 and checks encoded and decoded sizes against `maxBytes`. `ArtefactStore.put` serialises per scope, returns the existing manifest on dedupe, checks quota and total before writing, links the manifest so `EEXIST` preserves the first manifest, and subtracts the total reservation if no manifest was stored. `get` returns `null` unless the manifest scope matches.
- `packages/mcp-server/src/attestation.ts`: `summarizeIds` reports full count and the last 5 ids reversed. `isAttestationShape` requires version 1, sections with non-negative integer counts and string ids, and `key_id` matching `signature.key_id` or both nullish. `packages/mcp-server/src/audit-alarm.ts`: `report` suppresses within `windowMs`, bounds tool/surface to 128 code points replacing controls and surrogates, and restores the suppressed count after a failed enqueue only while the same window is current. `packages/mcp-server/src/backfill.ts`: rows without `Graph ID` are skipped, non-Task rows without a node id are skipped, and steps create missing node entries.

## Connections

- `packages/mcp-server/src/anchor.ts` depends on `@​substrate/ledger`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/service.ts`, and the `startNatsPlane` type from `packages/mcp-server/src/planes/nats.ts`.
- Anda files depend on `packages/mcp-server/src/anda/port.ts`, `packages/mcp-server/src/anda/graph-cognition.ts`, `packages/mcp-server/src/anda/session-cognition.ts`, `packages/mcp-server/src/anda/formation.ts`, `packages/mcp-server/src/fabric-consumer.ts`, `packages/mcp-server/src/fabric-outbox.ts`, `packages/mcp-server/src/planes/doc-refresh.ts`, `packages/mcp-server/src/planes/anda.ts`, `packages/mcp-server/src/anda-sleep.ts`, and `packages/mcp-server/src/event-dead-letter.ts`.
- `packages/mcp-server/src/anomaly-ewma.ts` depends on `@​substrate/observability` and `packages/mcp-server/src/recall-snapshot.ts`; `packages/mcp-server/src/artefact-store.ts` on `packages/mcp-server/src/blob-store.ts`; `packages/mcp-server/src/attestation.ts` on `packages/mcp-server/src/handoff.ts`; `packages/mcp-server/src/backfill-run.ts` on `packages/mcp-server/src/config.ts` and `packages/mcp-server/src/service.ts`.

## Review notes

- Check changes to failure classification, budget counting, and re-reads in `packages/mcp-server/src/anchor.ts` against duplicate-send, lost-row, and lost-note cases; verify `anchorDedupeKey`, adopt/alarm handling, and read-back comparisons together.
- Check any scoring, dedupe, cursor, deadline, or cap change in the Anda, anomaly, and sleep files for effects on ordering, redelivery, and fail-open returns.
- Check writer attribution, scope checks, quota/total accounting, and manifest-link handling when touching `packages/mcp-server/src/anda-write-journal.ts` or `packages/mcp-server/src/artefact-store.ts`.
- Check shape validation and key-id consistency in `packages/mcp-server/src/attestation.ts`, window/count restoration in `packages/mcp-server/src/audit-alarm.ts`, and row-skipping/state mapping in `packages/mcp-server/src/backfill.ts`.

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

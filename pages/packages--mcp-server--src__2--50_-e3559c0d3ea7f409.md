<!-- openwiki:v1 {"module":"packages/mcp-server/src (2/50)","sourcesHash":"9a06ea45ca14a533abbdd06e3eb9b1e116e66750684a34e56164a8ea014e980f","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/anchor.ts","packages/mcp-server/src/anda-attention.ts","packages/mcp-server/src/anda-docs-producer.ts","packages/mcp-server/src/anda-docs.ts","packages/mcp-server/src/anda-fake.ts","packages/mcp-server/src/anda-playbook.ts","packages/mcp-server/src/anda-sleep.ts","packages/mcp-server/src/anda-write-journal.ts","packages/mcp-server/src/anomaly-ewma.ts","packages/mcp-server/src/artefact-store.ts","packages/mcp-server/src/attestation.ts","packages/mcp-server/src/audit-alarm.ts","packages/mcp-server/src/backfill-run.ts","packages/mcp-server/src/backfill.ts"]} -->
# packages/mcp-server/src (2/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` contains the hourly Solana anchoring job, Anda/Nexus cognition helpers, and supporting stores, detectors, attestations, alarms, and Notion backfill mapping.

## Interface

- `packages/mcp-server/src/anchor.ts` exports `runAnchorJob`, `parseAnchorArgs`/`UsageError`/`ANCHOR_USAGE`, `anchorPlaneOptions`, `startAnchorPlane`, `runOnAnchorPlane`, `anchorDedupeKey`, `buildGraphHeads`, `readHourHeads`, `anchorMemo`, constants `DEVNET_GENESIS_HASH`, `MAX_HOURS_PER_RUN`, `ANCHOR_LOOKBACK_MS`, `ADDRESS_MEMO_LIMIT`, `REQUIRED_BALANCE_LAMPORTS`, subjects, and `AnchorDeps`/`AnchorResult`/`AnchorFailReason` types. `anchor-run.ts` is named as its entry point.
- `packages/mcp-server/src/anda-attention.ts` exports `attentionScore`, `orderByScore`, `attentionSteering`, `observeGraphState`, `mergeSteeringItems`, and score/prefix constants.
- `packages/mcp-server/src/anda-docs-producer.ts` exports `runDocRefreshPollCycle`, `runDocRefreshPollOnce`, `registerDocRefreshProducer`, `DOC_REFRESH_JOB_NAME`, `DOC_REFRESH_POLL_INTERVAL_MS`.
- `packages/mcp-server/src/anda-docs.ts` exports `createDocFormation`, `docEventKey`, `DOC_FORMATION_CONSUMER`.
- `packages/mcp-server/src/anda-fake.ts` exports `AndaFake` with `fetch`, `failNext`, `provision`, `seed`, `seedCommitment`, plus `AndaRecordedRequest`/`AndaFailMode`.
- `packages/mcp-server/src/anda-playbook.ts` exports `settleLaneOutcome`; `packages/mcp-server/src/anda-sleep.ts` exports `runAndaSleepTick`, `registerAndaSleepJob`, `readAndaSleepInput`, `INTERVAL_JOB_SCHEDULER`, and sleep constants.
- `packages/mcp-server/src/anda-write-journal.ts` exports `surfaceOfSpace`, `eventKind`, `writerOf`, `andaWriteJournalRow`, `createAndaWriteJournal`, and journal constants.
- `packages/mcp-server/src/anomaly-ewma.ts` exports `newEwmaState`, `observe`, `newAnomalyState`, `runAnomalyScan`, aggregate/subject/default constants.
- `packages/mcp-server/src/artefact-store.ts` exports `parseArtefactSettings`, `parsePut`, `ArtefactStore`, re-exports `BlobStoreError`, and size/index constants.
- `packages/mcp-server/src/attestation.ts` exports `summarizeIds`, `buildTrackRecord`, `buildAttestation`, `signAttestation`, `isAttestationShape`, `verifyAttestation`.
- `packages/mcp-server/src/audit-alarm.ts` exports `createAuditUnwrittenAlarm` and window/tool constants.
- `packages/mcp-server/src/backfill.ts` exports `toSurface`, `nodeIdFromTitle`, `identifierFromLinearUrl`, `toNodeState`, `mapNotionRows`; `packages/mcp-server/src/backfill-run.ts` is an executable loader using them.

## Contracts

`runAnchorJob` processes closed non-empty unanchored hours ascending, capped at 24 per run within 7 days, returns `{code,anchored,adopted,failed}`; bad-hour digests are skipped after `anchor.failed`, while systemic/store failures stop before further sends. Adoption requires confirmed signer-checked memo matching root/count; send path re-reads stored row, checks preconditions once, verifies read-back memo/payer/error/heads root, writes leaves before the anchor row, and only then emits/announces. `parseAnchorArgs` accepts only `--dry-run` and whole-hour `--period`.

`attentionSteering` returns `[]` for no space or refused/throwing reads; `mergeSteeringItems` preserves existing order and drops duplicate attention ids. `observeGraphState`/`settleLaneOutcome` map null input to `input-refused`, throws/non-objects to `unavailable`, otherwise propagate nexus reason.

Doc-refresh cycles never reject: held/failed polls leave cursor untouched; stored cursor is monotonic and clamped to `oldestPending-1`. Disabled `createDocFormation`/`registerDocRefreshProducer`/`registerAndaSleepJob` return `null` and register nothing. Sleep tick writes `due` before settlement and returns `null` if that write fails.

`AndaFake.fetch` records method/path/auth-presence/body, injects configured failures, serves only `GET /` and `POST /kip`, replays successful idempotency keys, and refuses evidence updates.

EWMA `observe` ignores non-finite values, scores against prior state, alerts only after warmup at threshold, and re-arms below half threshold. Anomaly scan returns `skipped` when disabled, `unavailable` on failed/late/non-rows reads, never re-feeds buckets at/below `lastBucketMs`, and counts publish failures without throwing.

`ArtefactStore.put` serializes per scope, dedupes by `(scope,digest)` with first manifest standing via `link`, enforces per-scope and total quotas, and rolls back total reservation when no manifest is stored; `get` returns `null` for another scope's digest. `verifyAttestation` returns `malformed` for bad shape or `key_id` mismatch, otherwise delegates to `verifyHandoff`. Audit alarm throttles to one window, bounds/sanitizes names, and swallows enqueue/stderr failures. `mapNotionRows` skips rows without Graph ID, skips non-Task rows without node id, synthesizes missing nodes for steps, and sorts nodes numerically.

## Connections

`anchor.ts` depends on `@​substrate/ledger`, `./event.ts`, `./greptime.ts`, `./greptime-errors.ts`, `./redact.ts`, `./config.ts`, `./planes/nats.ts`, `./service.ts`. Anda files depend on `./anda/graph-cognition.ts`, `./anda/port.ts`, `./anda/session-cognition.ts`, `./anda/formation.ts`, `./fabric-consumer.ts`, `./fabric-outbox.ts`, `./planes/doc-refresh.ts`, `./planes/anda.ts`. `anomaly-ewma.ts` uses `@​substrate/observability` and `./recall-snapshot.ts`; `artefact-store.ts` uses `./blob-store.ts`, `./env-flag.ts`, `./repo-scope.ts`; `attestation.ts` uses `./handoff.ts`; `backfill-run.ts` uses `./config.ts` and `./service.ts`.

## Review notes

Check changes to anchor failure classification, dedupe keys, memo versions, heads ordering/batching, and publish-after-note ordering. Check cursor monotonicity, non-overlapping ticks, sleep `due`-before-settle ordering, and journal tail/deadline bounds. Check artefact scope hashing, quota accounting on dedupe/failure, manifest `EEXIST` handling, and index eviction. Check attestation signed-field coverage, EWMA state mutation via caller-owned maps, Anda fake grammar against client commands, and backfill precedence when multiple Task rows set plan fields.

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

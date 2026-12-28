<!-- openwiki:v1 {"module":"packages/mcp-server/src (2/48)","sourcesHash":"9aa460b992b70308de9a69ffbb496cdc46472502e7df2a6e8a4c5985c7e66abb","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/anchor.ts","packages/mcp-server/src/anda-attention.ts","packages/mcp-server/src/anda-docs-producer.ts","packages/mcp-server/src/anda-docs.ts","packages/mcp-server/src/anda-fake.ts","packages/mcp-server/src/anda-playbook.ts","packages/mcp-server/src/anda-sleep.ts","packages/mcp-server/src/anda-write-journal.ts","packages/mcp-server/src/anomaly-ewma.ts","packages/mcp-server/src/artefact-store.ts","packages/mcp-server/src/attestation.ts","packages/mcp-server/src/audit-alarm.ts","packages/mcp-server/src/backfill-run.ts","packages/mcp-server/src/backfill.ts"]} -->
# packages/mcp-server/src (2/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` implements hourly ledger anchoring, Anda/Nexus cognition adapters, scheduled background jobs, and scoped storage, identity, audit, and backfill helpers.

## Interface

- `packages/mcp-server/src/anchor.ts`: exports `DEVNET_GENESIS_HASH`, `MAX_HOURS_PER_RUN`, `ANCHOR_LOOKBACK_MS`, `ADDRESS_MEMO_LIMIT`, `REQUIRED_BALANCE_LAMPORTS`, `ANCHOR_SENT_SUBJECT`, `ANCHOR_FAILED_SUBJECT`, `anchorPlaneOptions`, `startAnchorPlane`, `runOnAnchorPlane`, `anchorDedupeKey`, `parseAnchorArgs`, `UsageError`, `buildGraphHeads`, `readHourHeads`, `anchorMemo`, and `runAnchorJob`; `AnchorDeps` injects Greptime, substrate, runner, RPC, environment, clock, options, `onAnchored`, and `publish`.
- `packages/mcp-server/src/anda-attention.ts`: exports `ATTENTION_DIRECTIVE_PREFIX`, `ATTENTION_DUE_SCORE`, `ATTENTION_COMMITMENT_SCORE`, `attentionScore`, `orderByScore`, `attentionSteering`, `observeGraphState`, and `mergeSteeringItems`.
- `packages/mcp-server/src/anda-docs-producer.ts`: exports `DOC_REFRESH_JOB_NAME`, `DOC_REFRESH_POLL_INTERVAL_MS`, `runDocRefreshPollCycle`, `runDocRefreshPollOnce`, and `registerDocRefreshProducer`.
- `packages/mcp-server/src/anda-docs.ts`: exports `DOC_FORMATION_CONSUMER`, `docEventKey`, and `createDocFormation`, which returns `null` when disabled or a `DocFormation` whose `form` consumes each distinct reference.
- `packages/mcp-server/src/anda-fake.ts`: exports `AndaFake` with `fetch`, `failNext`, `provision`, `seed`, `seedCommitment`, and recorded `requests`.
- `packages/mcp-server/src/anda-playbook.ts`: exports `settleLaneOutcome`; `packages/mcp-server/src/anda-sleep.ts` exports `ANDA_SLEEP_*` constants, `INTERVAL_JOB_SCHEDULER`, `runAndaSleepTick`, `registerAndaSleepJob`, and `readAndaSleepInput`; `packages/mcp-server/src/anda-write-journal.ts` exports `ANDA_JOURNAL_*` constants, `surfaceOfSpace`, `eventKind`, `writerOf`, `andaWriteJournalRow`, and `createAndaWriteJournal`.
- `packages/mcp-server/src/anomaly-ewma.ts`: exports `ANOMALY_*` constants, `newEwmaState`, `observe`, `newAnomalyState`, and `runAnomalyScan`.
- `packages/mcp-server/src/artefact-store.ts`: exports `ARTEFACT_*` constants, `parseArtefactSettings`, `parsePut`, `ArtefactStore` with `list`, `put`, and `get`, and re-exports `BlobStoreError`.
- `packages/mcp-server/src/attestation.ts`: exports `ATTESTATION_VERSION`, `TRACK_RECORD_LATEST`, `RECEIPTS_WINDOW`, `summarizeIds`, `buildTrackRecord`, `buildAttestation`, `signAttestation`, `isAttestationShape`, and `verifyAttestation`.
- `packages/mcp-server/src/audit-alarm.ts`: exports `AUDIT_ALARM_WINDOW_MS`, `AUDIT_ALARM_TOOL_MAX`, and `createAuditUnwrittenAlarm`.
- `packages/mcp-server/src/backfill.ts`: exports `toSurface`, `nodeIdFromTitle`, `identifierFromLinearUrl`, `toNodeState`, and `mapNotionRows`; `packages/mcp-server/src/backfill-run.ts` is an executable loader that parses argv/stdin or a file, maps rows, registers graphs, and sets exit codes.

## Contracts

`runAnchorJob` processes only non-empty digests, caps candidates at 24, distinguishes data errors via `isHourDataError`, stops on systemic or store failures, re-checks stored anchors before sending, verifies sent memos against digest and heads root, and makes dry runs write and send nothing. `parseAnchorArgs` accepts only `--dry-run` and whole-hour `--period` values, otherwise throwing `UsageError`. `buildGraphHeads` groups by graph/session, sorts members by ID, derives chain order, and emits deterministic records and leaves; `readHourHeads` throws if returned member count differs from requested IDs.

`attentionSteering` returns `[]` for an unmapped surface or failed/refused read; `mergeSteeringItems` preserves existing order and drops attention IDs already present. `observeGraphState` and `settleLaneOutcome` map invalid input to `input-refused`, exceptions or malformed receipts to `unavailable`, and otherwise return the Nexus reason. Doc-refresh cycles never reject, leave the cursor unchanged on held polls, never move it backwards, and clamp it before the oldest pending coalescer event. Sleep ticks record `due` before settlement and return `null` when input is unavailable or that insert fails.

`newEwmaState` throws `RangeError` for invalid alpha, warmup, or threshold; `observe` ignores non-finite values, scores against prior state, and re-arms only below half threshold. Disabled anomaly scans return `skipped` without reading or publishing; failed reads return `unavailable`, and publish failures are counted.

`ArtefactStore.put` serializes puts per scope, deduplicates by scope/digest, enforces per-scope and total quotas, and creates manifests with `link`, returning the existing manifest on `EEXIST`; `get` re-checks manifest scope and delegates digest verification to the blob store. Attestation shape checks require version, surface, timestamp, valid sections, and matching `key_id`/signature key; unsigned attestations must have both fields null. The audit alarm allows one alarm per window, carries suppressed counts forward, and swallows enqueue and stderr failures.

## Connections

`packages/mcp-server/src/anchor.ts` depends on `@​substrate/ledger`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/planes/nats.ts`, and `packages/mcp-server/src/service.ts`. Anda modules depend on `packages/mcp-server/src/anda/graph-cognition.ts`, `packages/mcp-server/src/anda/port.ts`, `packages/mcp-server/src/anda/formation.ts`, `packages/mcp-server/src/anda/session-cognition.ts`, `packages/mcp-server/src/fabric-consumer.ts`, `packages/mcp-server/src/fabric-outbox.ts`, `packages/mcp-server/src/planes/doc-refresh.ts`, and `packages/mcp-server/src/greptime.ts`. Anomaly code uses `@​substrate/observability` and `packages/mcp-server/src/recall-snapshot.ts`; artefacts use `packages/mcp-server/src/blob-store.ts`; attestations use `packages/mcp-server/src/handoff.ts`; backfill uses `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/config.ts`, and `packages/mcp-server/src/service.ts`.

## Review notes

Check anchor failure classification, dedupe keys, adopt/alarm branching, cursor and sleep-journal monotonicity, deterministic ordering, quota accounting after failed puts, scope re-checks on every artefact read/list path, bounded tool/actor strings, and that new Nexus writes preserve idempotency keys and fail-open or fail-closed behaviour matching neighbouring functions.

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

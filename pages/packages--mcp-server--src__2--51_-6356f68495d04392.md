<!-- openwiki:v1 {"module":"packages/mcp-server/src (2/51)","sourcesHash":"4c491a1a7ca834e60d36414c6e1ab031f847d1a48d02504c71ae5aca73b4ec78","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/anchor.ts","packages/mcp-server/src/anda-attention.ts","packages/mcp-server/src/anda-docs-producer.ts","packages/mcp-server/src/anda-docs.ts","packages/mcp-server/src/anda-fake.ts","packages/mcp-server/src/anda-playbook.ts","packages/mcp-server/src/anda-sleep.test-support.ts","packages/mcp-server/src/anda-sleep.ts","packages/mcp-server/src/anda-write-journal.ts","packages/mcp-server/src/anomaly-ewma.ts","packages/mcp-server/src/artefact-store.ts","packages/mcp-server/src/attestation.ts","packages/mcp-server/src/audit-alarm.ts","packages/mcp-server/src/backfill-run.ts"]} -->
# packages/mcp-server/src (2/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements hourly ledger anchoring, Anda/Nexus cognition jobs, and supporting substrate stores, detectors, and attestations in `packages/mcp-server/src`.

## Interface

`packages/mcp-server/src/anchor.ts` exports `runAnchorJob`, `parseAnchorArgs`, `UsageError`, `buildGraphHeads`, `readHourHeads`, `anchorMemo`, `anchorPlaneOptions`, `startAnchorPlane`, `runOnAnchorPlane`, and `anchorDedupeKey`, plus limits such as `MAX_HOURS_PER_RUN`, `ANCHOR_LOOKBACK_MS`, and `REQUIRED_BALANCE_LAMPORTS`; its types describe injected Greptime, substrate, runner, RPC, clock, and publish ports. `packages/mcp-server/src/anda-attention.ts` exports `attentionScore`, `orderByScore`, `attentionSteering`, `observeGraphState`, and `mergeSteeringItems`. `packages/mcp-server/src/anda-docs-producer.ts` exports `runDocRefreshPollCycle`, `runDocRefreshPollOnce`, and `registerDocRefreshProducer`; `packages/mcp-server/src/anda-docs.ts` exports `createDocFormation` and `docEventKey`. `packages/mcp-server/src/anda-playbook.ts` exports `settleLaneOutcome`, `packages/mcp-server/src/anda-sleep.ts` exports `runAndaSleepTick`, `registerAndaSleepJob`, `readAndaSleepInput`, and `INTERVAL_JOB_SCHEDULER`, and `packages/mcp-server/src/anda-write-journal.ts` exports `surfaceOfSpace`, `eventKind`, `writerOf`, `andaWriteJournalRow`, and `createAndaWriteJournal`. `packages/mcp-server/src/anda-fake.ts` exports `AndaFake` with an injectable `fetch`, `provision`, `seed`, `seedCommitment`, and `failNext`. `packages/mcp-server/src/anomaly-ewma.ts` exports `newEwmaState`, `observe`, `newAnomalyState`, and `runAnomalyScan`. `packages/mcp-server/src/artefact-store.ts` exports `parseArtefactSettings`, `parsePut`, and `ArtefactStore`. `packages/mcp-server/src/attestation.ts` exports `summarizeIds`, `buildTrackRecord`, `buildAttestation`, `signAttestation`, `isAttestationShape`, and `verifyAttestation`. `packages/mcp-server/src/audit-alarm.ts` exports `createAuditUnwrittenAlarm`. `packages/mcp-server/src/anda-sleep.test-support.ts` exports test helpers `substrateOver`, `recordingScheduler`, and `freshRecorder`. `packages/mcp-server/src/backfill-run.ts` is a top-level executable that reads rows from a file or stdin and calls `Substrate.registerGraph`.

## Contracts

`runAnchorJob` returns `{code, anchored, adopted, failed}`; it processes closed hours in ascending order, caps candidates at 24, skips empty or already-anchored hours, re-reads `anchorForPeriod` before sending, and stops after systemic failures. Adoption requires a confirmed memo matching period, root, count, payer, signature, and null error; a different root or count takes the alarm path. Sends require absolute keypair path, matching pubkey, devnet genesis hash, and at least `REQUIRED_BALANCE_LAMPORTS`, and the sent transaction is read back and compared before `storeAnchor` writes leaves then the anchor row. `attentionSteering` returns `[]` for unknown surfaces or refused/throwing reads, and `mergeSteeringItems` preserves existing order and drops attention ids already present. `runDocRefreshPollCycle` never rejects at its outer boundary, returns `held` on failed polls, and stores a cursor only when it advances and not past `oldestPendingCursor() - 1`. Sleep ticks write a `due` row before calling `runSleepBridge` and return `null` if that write fails. `observe` in `packages/mcp-server/src/anomaly-ewma.ts` ignores non-finite values, scores against the prior state, and re-arms only below half the threshold. `ArtefactStore.put` serializes per scope, returns the first manifest for a repeated digest, checks per-scope and total quotas, and writes manifests by hard link; `get` and `list` filter by the manifest's own `scope`. `isAttestationShape` rejects mismatched `key_id` and signature key ids. `createAndaWriteJournal` drops events beyond the in-flight bound and never throws from `record`.

## Connections

`packages/mcp-server/src/anchor.ts` imports ledger helpers from `@​substrate/ledger` and local ports from `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/service.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/config.ts`, and `packages/mcp-server/src/redact.ts`. Anda files depend on `packages/mcp-server/src/anda/port.ts`, `packages/mcp-server/src/anda/graph-cognition.ts`, `packages/mcp-server/src/anda/formation.ts`, `packages/mcp-server/src/anda/session-cognition.ts`, and `packages/mcp-server/src/planes/doc-refresh.ts`. `packages/mcp-server/src/artefact-store.ts` depends on `packages/mcp-server/src/blob-store.ts`; `packages/mcp-server/src/attestation.ts` depends on `packages/mcp-server/src/handoff.ts`; `packages/mcp-server/src/anomaly-ewma.ts` depends on `@​substrate/observability` and deadline helpers in `packages/mcp-server/src/recall-snapshot.ts`.

## Review notes

Check changes to hour selection, lookback, budget counting, dedupe keys, and the order of transaction send, read-back, leaf write, anchor write, note emit, and publish. Check that refused Nexus reads, refused observes, failed store writes, and failed publishes keep their distinct return or counting behaviour. Check cursor, journal-window, EWMA warm-up, hysteresis, artefact quota accounting, and audit-alarm window suppression against boundary values. Check any change to memo formats, chain ordering in `buildGraphHeads`, or attestation shape against the parsing and verification code in the same files.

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

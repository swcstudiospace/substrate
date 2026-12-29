<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/collectors","sourcesHash":"125d3e3cf3b563f9b8293423b4d572813e33e7ac0fc13a1af03c95a713fd2590","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/collectors/capture.ts","packages/mcp-server/src/dataplane/features/collectors/hosts.ts","packages/mcp-server/src/dataplane/features/collectors/index.ts","packages/mcp-server/src/dataplane/features/collectors/memory.ts","packages/mcp-server/src/dataplane/features/collectors/sessions.ts","packages/mcp-server/src/dataplane/features/collectors/shared.ts","packages/mcp-server/src/dataplane/features/collectors/testkit.ts","packages/mcp-server/src/dataplane/features/collectors/transcripts.ts"]} -->
# packages/mcp-server/src/dataplane/features/collectors

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the collectors surface of the data plane, registering features `CF-COLLECTORS-01` to `CF-COLLECTORS-17` for refused events, rescans, sessions, transcripts, memory forwarding, and host state.

## Interface

`packages/mcp-server/src/dataplane/features/collectors/index.ts` exports `COLLECTORS_MODULES`, aggregating `captureModules`, `sessionModules`, `transcriptModules`, `memoryModules`, and `hostModules`, and re-exports `recallHold`, `suppressedEventIds`, and `withoutSuppressed`. `packages/mcp-server/src/dataplane/features/collectors/capture.ts` exports `REFUSAL_RETENTION_SECONDS`, `RESCAN_DEADLINE_SECONDS`, `LEASE_TTL_SECONDS`, `CHECKPOINT_REPORT`, `RescanData`, and `CheckpointData`. `packages/mcp-server/src/dataplane/features/collectors/sessions.ts` exports `SNAPSHOT_REPORT`, `MISSES_TO_CLOSE`, `OBSERVER_PREFIXES`, `fingerprintOf`, `suppressedEventIds`, and `withoutSuppressed`. `packages/mcp-server/src/dataplane/features/collectors/transcripts.ts` exports `UPLOAD_DEADLINE_SECONDS`, `RETENTION_SECONDS`, `CHUNK_BYTES`, and `divergence`. `packages/mcp-server/src/dataplane/features/collectors/hosts.ts` exports `SEEN_REPORT`, `ATTEST_REPORT`, `BRIEF_REPORT`, `SILENT_SECONDS`, `STALE_SECONDS`, and `expectedHash`. `packages/mcp-server/src/dataplane/features/collectors/memory.ts` exports `SourceEvent` and `recallHold`. `packages/mcp-server/src/dataplane/features/collectors/shared.ts` exports validation schemas `Name`, `Reason`, `Sha`, `RepoName`, `Iso`, `Count`, `Empty`, helpers `sha256`, `short`, `ageSeconds`, `later`, `all`, `events`, `reportsOf`, `append`, `surfaceOrOperator`, `LeaseData`, and `liveLease`. `packages/mcp-server/src/dataplane/features/collectors/testkit.ts` exports `setup`, `planeOf`, `grokFixture`, `toolLine`, and test actors, wiring `COLLECTORS_MODULES` into `testHarness`.

## Contracts

Refused events in `CF-COLLECTORS-01` are held only when `body.surface` equals the actor surface; creation and redrive run `reservedEmitRefusal` and `scopedWriteRefusal`. `validate` and `redrive` re-run `normalizeEvent` on the reconstructed body; `redrive` holds lock `collectors:redrive:<​key>`, checks `delivered()` by idempotency or redrive payload key, appends if absent except for server actors, which throw, and increments `redrives`. `expire` requires age at least `REFUSAL_RETENTION_SECONDS` and a still-invalid body. The sweep every 60s validates, expires, or redrives.

Rescans in `CF-COLLECTORS-02` require operator creation, a non-empty offset range, and a known surface, defaulting `grok` to `grok-build`. `claim` requires event idempotency `accept` or `enforce` and a live lease via `liveLease`; `report` and `unavailable` require the same lease. `report` sets a deadline `RESCAN_DEADLINE_SECONDS` ahead. `verify` refuses when `refused > 0` or ledger keys are missing; `expire` moves `reported` to `incomplete` only after deadline with missing or refused lines; `retry` resets to `requested` retaining only the original request fields.

Checkpoint mirror in `CF-COLLECTORS-03` never lowers a position: `raised()` keeps the larger of stored and reported under numeric-then-string comparison and caps stored sources at 2000. `regress` requires a stored position absent when `fresh` or behind the report; `fetch` requires a live lease; `restore` refuses if any position still regresses; `accept` is operator-only and overwrites. The observer acts only when `writerOf(event)` equals the record owner, comparing against pre-report stored positions.

Leases in `CF-COLLECTORS-04` are acquired from `free` or `expired` under lock `collectors:lease:<​key>`, incrementing `fence` and defaulting TTL to `LEASE_TTL_SECONDS`. `renew` requires matching `holderSurface`, `instanceId`, and `fence` and an unexpired lease; `release` requires the holder; `revoke` is operator-only; a 15s sweep expires held leases past `expiresAt`.

Open sessions in `CF-COLLECTORS-05` are created only for observer-prefixed ids, by the live lease holder, when every `session.start` agrees on collector, host, and reporter and no `session.end` exists. `close` requires server or operator, and for non-operators a live lease and at least `MISSES_TO_CLOSE` consecutive omitting snapshots; it appends a reconciled `session.end` under lock. Links in `CF-COLLECTORS-06` require overlapping spans with equal surface, repo, and branch; server auto-linking requires exactly one candidate. Commit gaps in `CF-COLLECTORS-07` match ledger commits by sha prefix and throw on truncated walks; `backfill` appends under lock after re-checking absence. Duplicates in `CF-COLLECTORS-08` fingerprint events excluding writer and position fields; groups differing in `tool_call_id`, `offset`, `source_position`, or idempotency key are distinguished, and `suppressedEventIds` returns all but `keptEventId` for confirmed groups, with `withoutSuppressed` returning input rows on read error.

Transcript copies in `CF-COLLECTORS-09` require an artefact store; `upload` enforces deadline, chunk bounds, per-chunk and whole-content redaction checks, total byte length, and sha256 before moving to `held`. `expire` and `erase` delete the directory before the state move and refuse when no store is configured. Revisions in `CF-COLLECTORS-10` are created only from held copies; `extend` requires the previous content to be a prefix, `diverge` records the first differing byte.

Forwarded rows in `CF-COLLECTORS-11` require an index entry written by the actor with the given digest; `supersede` and `retract` call `memoryForget` and throw if entries remain in force. Sensitive recalls in `CF-COLLECTORS-12` auto-quarantine on create and reflag; `recallHold` in `packages/mcp-server/src/dataplane/features/collectors/memory.ts` paginates held records and blocks listed ids and later summaries of held sessions. Mappings in `CF-COLLECTORS-13` require a known repo for approval, `claude-code` for `claim`, and index entries per forwarded source for `complete`. Identities in `CF-COLLECTORS-14` reject guest or substrate surfaces on approve and require carried ledger or index evidence for `applied`. Format drift in `CF-COLLECTORS-15` versions rules and rejects stale `ruleVersion` on `applied` and `redetect`. Hooks in `CF-COLLECTORS-16` compare the latest attested hash, via `attestation()`, against `expectedHash`, which returns null when release files are unreadable; records go `silent` after `SILENT_SECONDS` without attestation. Briefs in `CF-COLLECTORS-17` derive state from the latest writer report, age out after `STALE_SECONDS`, and move to `missing` only from `stale` when reported missing.

## Connections

All features depend on `feature`, `creation`, `action`, `query`, `walkLedger`, `walkRecords`, and `writerOf` from the engine, Zod schemas, and catalogue types. `packages/mcp-server/src/dataplane/features/collectors/capture.ts` uses `normalizeEvent`, `InvalidEventError`, and `reservedEmitRefusal`; `packages/mcp-server/src/dataplane/features/collectors/transcripts.ts` uses `redact` and `node:fs/promises`; `packages/mcp-server/src/dataplane/features/collectors/hosts.ts` reads release files with `node:fs/promises` and dynamically imports the projector hook; `packages/mcp-server/src/dataplane/features/collectors/memory.ts` uses `deps.sql` against `memory_entries`, `substrate.memoryForget`, and `isForgetMarker`. Shared ledger access, timestamps, and lease lookup go through `packages/mcp-server/src/dataplane/features/collectors/shared.ts`, which uses `Bun.CryptoHasher` for `sha256`.

## Review notes

Check lock keys on redrive, lease acquire and renew, session close, commit backfill, transcript upload, and revision creation, and that state moves happen only after appends, forgets, or file deletions succeed. Check every `writerOf` and owner comparison in observers and `reportsOf`, lease-holder guards that call `liveLease`, and sweep intervals and guard ordering, especially verify-before-expire for rescans and assess ordering for hooks and briefs. Check pagination loops in `recallHold` and `suppressedEventIds`, fingerprint exclusions in `fingerprintOf`, monotonicity and the 2000-source cap in `raised()`, and redaction and hash checks in transcript upload.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/features/recall/shared.ts`
- `packages/mcp-server/src/dataplane/hooks/collectors.ts`

## Files

- `packages/mcp-server/src/dataplane/features/collectors/capture.ts`
- `packages/mcp-server/src/dataplane/features/collectors/hosts.ts`
- `packages/mcp-server/src/dataplane/features/collectors/index.ts`
- `packages/mcp-server/src/dataplane/features/collectors/memory.ts`
- `packages/mcp-server/src/dataplane/features/collectors/sessions.ts`
- `packages/mcp-server/src/dataplane/features/collectors/shared.ts`
- `packages/mcp-server/src/dataplane/features/collectors/testkit.ts`
- `packages/mcp-server/src/dataplane/features/collectors/transcripts.ts`

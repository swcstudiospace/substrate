<!-- openwiki:v1 {"module":"packages/mcp-server/src (50/51)","sourcesHash":"030da18984d70a9e8fa2bf8d6fd7e077b1dd6690ae534e3d89fc2864afcac470","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/toolcall-verifier.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts"]} -->
# packages/mcp-server/src (50/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides shared types, pure merge and verification helpers, ledger and token registries, and operator and test utilities for the MCP server.

## Interface

- `packages/mcp-server/src/types.ts` exports vocabularies and shared shapes including `SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`, `EVENT_KINDS`, `MEMORY_KINDS`, `MEMORY_SCOPE_CLASSES`, `EventInput`, `SubstrateEvent`, `MemoryEntry`, `MemoryWriteRequest`, `MemoryWriteResult`, `RagStateSnapshot`, plus `selectRetrievalBackend`, `canTransitionRagState`, and `ragStateHash`. No caller is shown inside this file.
- `packages/mcp-server/src/tandem-recall.ts` exports `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`, `DEFAULT_TANDEM_OPTIONS`, `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, `mergeTandem`, and the `Tandem*` and `MergeTandemInput` types.
- `packages/mcp-server/src/teachable.ts` exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, and `teachableEvent`; `packages/mcp-server/src/teachable.fixtures.ts` exports `TeachableFixture`, `ACCEPTED_TEACHABLE`, `REFUSED_TEACHABLE`, `QUARANTINED_TEACHABLE`, `CONFLICT_TEACHABLE`, `FOLD_COLLISION_TEACHABLES`, and `TEACHABLE_FIXTURES`.
- `packages/mcp-server/src/test-support.ts` exports `Stub`, `stub`, `defined`, and `withoutHindsightEnv`.
- `packages/mcp-server/src/timescale-ledger.ts` exports `TRACE_ID_MIGRATION`, re-exported ledger types from `packages/mcp-server/src/greptime.ts`, and `TimescaleLedger` with `migrate`, `expandTraceId`, `reset`, `insertEvent`, `recordIngest`, `mirrored`, `queryEvents`, `cursorPosition`, `latestPosition`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hourLeaves`, `anchorForPeriod`, `insertAnchor`, `capacity`, `databaseBytes`, and `close`.
- `packages/mcp-server/src/token-inventory.ts` exports the token registry and rotation helpers including `TOKEN_CLASSES`, `TOKEN_INVENTORY_VERSION`, `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `isAdmittedSurface`, `tokenForSurface`, `tokenAgeDays`, `staleTokens`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap`, and the error classes `UnregisteredTokensError`, `UnadmittedSurfaceError`, and `UnknownTokenClassError`. Some literal values are redacted in the given source.
- `packages/mcp-server/src/toolcall-verifier.ts` exports envelope, descriptor, skill, and chain APIs including `parseEnvelope`, `canonicaliseJson`, `hashOfValue`, `parseToolDescriptor`, `checkToolCall`, `parseSkillEntry`, `checkSkillArtefact`, `isChainEntry`, `InMemoryVerifierChainStore`, `JsonlVerifierChainStore`, `recordVerifiedCall`, `verifyVerifierChain`, and `recordCallReceipt`, plus limits and `GENESIS_HASH`.
- `packages/mcp-server/src/train-run.ts` is an executable script, not a library export; it dispatches `intake`, `build`, `cite`, and `dry-run` from `process.argv`.
- `packages/mcp-server/src/trust-weight.ts` exports `trustWeightFromEnv`, `TRUST_FACTOR_MIN`, `TRUST_FACTOR_MAX`, `TRUST_RECORD_TTL_MS`, `recordsBySurface`, `trustFactor`, and `applyTrust`.
- `packages/mcp-server/src/ui-cards.ts` exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`; `packages/mcp-server/src/untrusted-content.ts` exports `DEFAULT_MAX_CHARS` and `wrapUntrusted`; `packages/mcp-server/src/vector-collections.ts` exports `VECTOR_SCHEMA_VERSION`, `BANK_PAYLOAD_INDEXES`, `sanitizeBank`, `collectionNameForBank`, and `ensureBankCollections`.

## Contracts

- In `packages/mcp-server/src/tandem-recall.ts`, `parseTandemOptions` treats only `true`, `"on"`, `"true"`, and `"1"` as enabled, and clamps `hindsight_limit` to 1..10 and `budget_ms` to 50..10000 with defaults on non-numeric input. `mergeTandem` clamps `cap` to 0..50, returns 0 items when `cap` is non-finite, deduplicates by SHA-256 of whitespace-collapsed lowercased redacted content, adds reciprocal-rank credit with k=60 to the survivor, orders by fused score then origin then id, caps content at 1200 characters, marks Hindsight items `derived: true`, and when both origins exist reserves up to 2 items per origin within the cap.
- In `packages/mcp-server/src/teachable.ts`, `isTeachable` requires kind `fact` and a non-empty slug after `teachable:` on the normalised subject. `teachableEvent` emits kind `note` with payload `action`, `memory_id`, `subject`, and `content_sha256`, using empty strings when entry fields are absent.
- In `packages/mcp-server/src/toolcall-verifier.ts`, `parseEnvelope` throws `EnvelopeParseError` for input over 1,048,576 UTF-8 bytes, repeated object keys, trailing data, unpaired surrogate escapes, bad escapes, control characters in strings, non-finite numbers, non-zero numbers that underflow to 0, and nesting over 128. `canonicaliseJson` throws on non-finite numbers, nesting over 128, and unsupported types; `checkToolCall` returns the first refusal among `tool-mismatch`, `arguments-not-object`, `missing-argument`, and `argument-kind`; `checkSkillArtefact` checks length before digest. `recordVerifiedCall` throws `ChainStoreError` when the existing chain is broken; `verifyVerifierChain` returns `broken` verdicts for `malformed`, `seq-gap`, `prev-mismatch`, `hash-mismatch`, or `head-mismatch` when an expected head is supplied.
- In `packages/mcp-server/src/timescale-ledger.ts`, `queryEvents` throws when `payloadPair` fails the key or value check, and `hourLeaves` throws on non-numeric ingest times, conflicting stored hashes, missing event rows, and hashes not matching 64 lowercase hex.
- In `packages/mcp-server/src/token-inventory.ts`, `tokenForSurface` throws `UnadmittedSurfaceError` for surfaces outside `SURFACES`, `assertInventoryComplete` throws `UnregisteredTokensError`, `planRotation` throws `UnknownTokenClassError` for classes outside `TOKEN_CLASSES`, `tokenAgeDays` returns `null` when `issuedAtMs` is `null`, and `acceptedRefs` returns old before the window, both inside it, and new at or after `windowEndMs`.
- In `packages/mcp-server/src/trust-weight.ts`, `trustFactor` returns 1 when `n` is 0 and otherwise clamps the smoothed value to `[0.75, 1]`; `applyTrust` keeps every hit, only reorders scored hits among their original slots, and leaves unknown-author hits without reordering effect.
- In `packages/mcp-server/src/untrusted-content.ts`, `wrapUntrusted` strips control characters except tab, newline, and carriage return, truncates with `[truncated]` without leaving a lone high surrogate at the cut, replaces the `<​` in closing-tag leads, and attribute-escapes `&`, `<​`, `>`, and `"`.
- In `packages/mcp-server/src/vector-collections.ts`, `ensureBankCollections` deduplicates banks by sanitized collection name and returns per-bank `created`, `present`, `mismatch`, or `unavailable` entries instead of throwing for plane failures reported as non-ok results.

## Connections

- `packages/mcp-server/src/tandem-recall.ts` depends on `node:crypto` and `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/teachable.ts` depends on `packages/mcp-server/src/memory-policy.ts` and `packages/mcp-server/src/types.ts`; `packages/mcp-server/src/teachable.fixtures.ts` depends only on types from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/timescale-ledger.ts` depends on `bun` `SQL`, `packages/mcp-server/src/greptime.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/token-inventory.ts` depends on the `AuditRecordInput` type from `@​substrate/audit` and `SURFACES` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/toolcall-verifier.ts` depends on `node:crypto` and `node:fs`.
- `packages/mcp-server/src/train-run.ts` depends on `node:fs`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/loop-train.ts`, and `packages/mcp-server/src/service.ts`.
- `packages/mcp-server/src/trust-weight.ts` depends on `packages/mcp-server/src/env-flag.ts`; `packages/mcp-server/src/ui-cards.ts` depends on `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/loop-health.ts`, and `packages/mcp-server/src/steering-messaging.ts`.
- `packages/mcp-server/src/types.ts` depends on the `AdmissionRecord` type from `packages/mcp-server/src/anda/write-admission.ts`; `packages/mcp-server/src/vector-collections.ts` depends on types from `packages/mcp-server/src/planes/qdrant.ts`.

## Review notes

- Check changes to ordering, digest input, redaction order, and cap handling in `packages/mcp-server/src/tandem-recall.ts`, especially duplicate credit transfer and the both-origins floor when `cap` is below 4.
- Check changes to subject normalisation usage in `packages/mcp-server/src/teachable.ts` and fixture outcome or slug drift in `packages/mcp-server/src/teachable.fixtures.ts`.
- Check the strict parser and canonicalisation together in `packages/mcp-server/src/toolcall-verifier.ts`, including surrogate pairs, `__proto__` handling, depth limits, chain serialisation by store key or path, and the single retry behaviour around broken chains.
- Check the `trace_id` probe cache, insert and query retry paths, and hour-boundary batching in `packages/mcp-server/src/timescale-ledger.ts`.
- Check surface-derived token rows, completeness matching by both name and location, and rotation window boundaries in `packages/mcp-server/src/token-inventory.ts`, noting redacted literals in the given source limit what can be verified there.
- Check score-slot reordering and the no-verdict case in `packages/mcp-server/src/trust-weight.ts`, markdown escaping in `packages/mcp-server/src/ui-cards.ts`, truncation and tag escaping in `packages/mcp-server/src/untrusted-content.ts`, and bank sanitization collisions in `packages/mcp-server/src/vector-collections.ts`.
- Check CLI argument validation, exit codes 1 and 2, and the in-memory dry-run path in `packages/mcp-server/src/train-run.ts`.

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

- `packages/mcp-server/src/tandem-recall.ts`
- `packages/mcp-server/src/teachable.fixtures.ts`
- `packages/mcp-server/src/teachable.ts`
- `packages/mcp-server/src/test-support.ts`
- `packages/mcp-server/src/timescale-ledger.ts`
- `packages/mcp-server/src/token-inventory.ts`
- `packages/mcp-server/src/toolcall-verifier.ts`
- `packages/mcp-server/src/train-run.ts`
- `packages/mcp-server/src/trust-weight.ts`
- `packages/mcp-server/src/types.ts`
- `packages/mcp-server/src/ui-cards.ts`
- `packages/mcp-server/src/untrusted-content.ts`
- `packages/mcp-server/src/vector-collections.ts`

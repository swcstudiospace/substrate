<!-- openwiki:v1 {"module":"packages/mcp-server/src (51/52)","sourcesHash":"28ed60363ed47d10896f48db38e52cadb00ebb04f6a77a6d529ef6cd07ff44ae","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/tool-names.ts","packages/mcp-server/src/tool-telemetry.ts","packages/mcp-server/src/toolcall-verifier.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts"]} -->
# packages/mcp-server/src (51/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides shared types and standalone utilities for memory, events, documentation recall, token governance, and tool verification in the MCP server.

### Interface

- `packages/mcp-server/src/types.ts` exports the central vocabulary and shapes: `SURFACES` (including `SWARM_SURFACES` and `GUEST_SURFACES`), `EVENT_KINDS`, `MEMORY_KINDS`, `Surface`, `EventInput`, `SubstrateEvent`, `MemoryEntry`, `MemoryWriteRequest`, `MemoryWriteResult`, `GraphNode`, `GraphEdge`, `RagState`, and helpers `isGuestSurface`, `isSwarmSurface`, `selectRetrievalBackend`, `canTransitionRagState`, and `ragStateHash`.
- `packages/mcp-server/src/tandem-recall.ts` exports `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`, `TandemOptions`, `DEFAULT_TANDEM_OPTIONS`, `parseTandemOptions`, `TandemLightragInput`, `TandemHindsightInput`, `TandemItem`, `TandemMerge`, `normalizeTandemContent`, `tandemDigest`, and `mergeTandem`.
- `packages/mcp-server/src/teachable.ts` exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, and `teachableEvent`; `packages/mcp-server/src/teachable.fixtures.ts` exports `TeachableFixture`, `ACCEPTED_TEACHABLE`, `REFUSED_TEACHABLE`, `QUARANTINED_TEACHABLE`, `CONFLICT_TEACHABLE`, `FOLD_COLLISION_TEACHABLES`, and `TEACHABLE_FIXTURES` for tests.
- `packages/mcp-server/src/test-support.ts` exports `Stub`, `stub`, `defined`, and `withoutHindsightEnv`.
- `packages/mcp-server/src/timescale-ledger.ts` exports `TRACE_ID_MIGRATION`, `TimescaleLedgerOptions`, `TimescaleLedger` with `migrate`, `expandTraceId`, `reset`, `insertEvent`, `recordIngest`, `mirrored`, `queryEvents`, `cursorPosition`, `latestPosition`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hourLeaves`, `anchorForPeriod`, `insertAnchor`, `capacity`, and `databaseBytes`, plus re-exported Greptime types.
- `packages/mcp-server/src/token-inventory.ts` exports `TOKEN_CLASSES`, `TokenInventoryEntry`, `TOKEN_INVENTORY_VERSION`, `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `UnregisteredTokensError`, `UnadmittedSurfaceError`, `isAdmittedSurface`, `tokenForSurface`, `tokenAgeDays`, `staleTokens`, `ROTATION_STEPS`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, and `hasAuthGap`.
- `packages/mcp-server/src/tool-names.ts` exports `SERVED_TOOL_NAMES`; `packages/mcp-server/src/tool-telemetry.ts` exports `TOOL_TELEMETRY_TOPIC`, `TOOL_EVENTS_TABLE`, `TOOL_EVENTS_DDL`, `ToolTelemetryEvent`, `buildToolEvent`, `parseToolEvent`, `toToolRow`, `TOOL_SINK_FEED`, and `publishToolEvent`; `packages/mcp-server/src/toolcall-verifier.ts` exports envelope, descriptor, skill, and hash-chain APIs including `parseEnvelope`, `canonicaliseJson`, `parseToolDescriptor`, `checkToolCall`, `parseSkillEntry`, `checkSkillArtefact`, `VerifierChainStore`, `InMemoryVerifierChainStore`, `JsonlVerifierChainStore`, `recordVerifiedCall`, `verifyVerifierChain`, and `recordCallReceipt`.
- `packages/mcp-server/src/train-run.ts` is an executable entry point with `intake`, `build`, `cite`, and `dry-run` commands; it exports nothing shown.
- `packages/mcp-server/src/trust-weight.ts` exports `trustWeightFromEnv`, `TRUST_FACTOR_MIN`, `TRUST_FACTOR_MAX`, `TRUST_RECORD_TTL_MS`, `recordsBySurface`, `trustFactor`, `TrustBlock`, and `applyTrust`; `packages/mcp-server/src/ui-cards.ts` exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`; `packages/mcp-server/src/untrusted-content.ts` exports `DEFAULT_MAX_CHARS`, `WrapUntrustedOptions`, and `wrapUntrusted`.

### Contracts

- `mergeTandem` in `packages/mcp-server/src/tandem-recall.ts` ranks each input list by score, deduplicates by SHA-256 of normalized content and cross-origin by named LightRAG source URL, adds reciprocal-rank credit for duplicates to the survivor, sorts by fused score then origin then `id`, caps content at `TANDEM_CONTENT_CAP`, redacts fields via imported redaction functions, marks Hindsight items `derived: true`, and preserves `TANDEM_ORIGIN_FLOOR` items per origin when both origins are present and the cap allows selection logic to run. `parseTandemOptions` never throws in the shown code; non-finite or non-numeric limits fall back and clamp.
- `isTeachable` in `packages/mcp-server/src/teachable.ts` returns true only for kind `fact` with a normalized subject starting with `teachable:` and a non-empty remainder; `teachableEvent` emits kind `note` with payload containing `memory_id`, `subject`, and `content_sha256`, not entry text.
- `TimescaleLedger.insertEvent` in `packages/mcp-server/src/timescale-ledger.ts` probes for `trace_id`, retries once without it after a forced reprobe when the cached state said the column existed, and calls `recordIngest` after a successful insert; `queryEvents` validates `payloadPair` against `PAYLOAD_KEY_PATTERN` and `isPayloadValue` and throws on mismatch. `hourLeaves` throws on non-numeric times, duplicate hashes, missing event rows, or hashes not matching 64 lowercase hex characters.
- `tokenForSurface` in `packages/mcp-server/src/token-inventory.ts` throws `UnadmittedSurfaceError` for surfaces outside `SURFACES`; `assertInventoryComplete` throws `UnregisteredTokensError`; `planRotation` throws `UnknownTokenClassError` for classes outside `TOKEN_CLASSES`. `acceptedRefs` returns the old ref before the window, both refs inside it when distinct, and the new ref at or after `windowEndMs`.
- `parseEnvelope` in `packages/mcp-server/src/toolcall-verifier.ts` throws `EnvelopeParseError` for oversize input, repeated keys, trailing data, bad escapes, unpaired surrogates, control characters in strings, non-finite numbers, zero-underflowing numbers, and nesting over `MAX_DEPTH`. `recordVerifiedCall` throws `ChainStoreError` when the existing chain derives as broken; `JsonlVerifierChainStore.list` throws `ChainStoreError` for unparseable or malformed lines; `verifyVerifierChain` converts a `ChainStoreError` from `list` into a broken verdict at sequence 0.
- `parseToolEvent` in `packages/mcp-server/src/tool-telemetry.ts` returns `null` for malformed JSON or invalid fields; `publishToolEvent` catches publish errors and returns `failed`. `wrapUntrusted` in `packages/mcp-server/src/untrusted-content.ts` strips control characters except tab, newline, and carriage return, truncates with `[truncated]` without leaving a lone high surrogate at the cut, escapes the `source` attribute, and replaces the `<​` in any `<​/untrusted-data` sequence inside the body.

### Connections

- `packages/mcp-server/src/tandem-recall.ts` depends on `node:crypto` and `./redact.ts`; `packages/mcp-server/src/teachable.ts` depends on `./memory-policy.ts` and `./types.ts`; `packages/mcp-server/src/timescale-ledger.ts` depends on `bun` `SQL`, `./greptime.ts`, and `./types.ts`.
- `packages/mcp-server/src/token-inventory.ts` depends on `SURFACES` from `./types.ts` and the `AuditRecordInput` type from `@​substrate/audit`; `packages/mcp-server/src/tool-telemetry.ts` depends on `node:crypto`, `./planes/redpanda.ts`, and `./recall-telemetry.ts`; `packages/mcp-server/src/toolcall-verifier.ts` depends on `node:crypto` and `node:fs`.
- `packages/mcp-server/src/train-run.ts` depends on `node:fs`, `./config.ts`, `./greptime.ts`, `./loop-train.ts`, and `./service.ts`; `packages/mcp-server/src/trust-weight.ts` and `packages/mcp-server/src/ui-cards.ts` depend on `./env-flag.ts`, with the latter also using types from `./loop-health.ts` and `./steering-messaging.ts`.

### Review notes

- Check changes to `SURFACES` in `packages/mcp-server/src/types.ts` against derived surface token entries in `packages/mcp-server/src/token-inventory.ts` and names in `packages/mcp-server/src/tool-names.ts`, since several lists are constructed or asserted elsewhere by order or membership.
- Check any change to dedupe, ranking, floor, or cap logic in `packages/mcp-server/src/tandem-recall.ts` for duplicate-credit transfer, deterministic tie-breaking, and provenance fields on both origins.
- Check `packages/mcp-server/src/timescale-ledger.ts` changes for the cached `trace_id` probe, the single-retry paths in `insertEvent` and `queryEvents`, and SQL column lists staying aligned with `EVENT_COLUMNS` imported from `./greptime.ts`.
- Check `packages/mcp-server/src/toolcall-verifier.ts` changes for canonicalisation, `__proto__` handling via `setMember`, per-path and per-store serialisation in `recordVerifiedCall`, and genesis/`prev_hash` handling in chain derivation.
- Check `packages/mcp-server/src/train-run.ts` argument parsing: every flag consumes the next argument as its value, unknown flags exit with usage, and `dry-run` bypasses `loadConfig` and the service while other commands require `SUBSTRATE_PG_URL` and `GREPTIME_URL` through the shown config checks.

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
- `packages/mcp-server/src/tool-names.ts`
- `packages/mcp-server/src/tool-telemetry.ts`
- `packages/mcp-server/src/toolcall-verifier.ts`
- `packages/mcp-server/src/train-run.ts`
- `packages/mcp-server/src/trust-weight.ts`
- `packages/mcp-server/src/types.ts`
- `packages/mcp-server/src/ui-cards.ts`
- `packages/mcp-server/src/untrusted-content.ts`

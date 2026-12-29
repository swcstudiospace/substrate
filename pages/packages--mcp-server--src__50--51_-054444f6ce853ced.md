<!-- openwiki:v1 {"module":"packages/mcp-server/src (50/51)","sourcesHash":"d9385cd733c6dd6ad7f9aaa7b96b3fa68be6e60cc75fb636291927fd9a8e280a","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/tool-names.ts","packages/mcp-server/src/tool-telemetry.ts","packages/mcp-server/src/toolcall-verifier.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts"]} -->
# packages/mcp-server/src (50/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides shared substrate types and standalone helpers for tandem recall merging, teachables, token inventory, tool-call verification, trust weighting, telemetry, UI cards and untrusted text, plus a Timescale ledger mirror and an operator-run release-train CLI.

## Interface

- `packages/mcp-server/src/types.ts`: exports `SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`, `EVENT_KINDS`, `MEMORY_KINDS`, `MEMORY_SCOPE_CLASSES`, `CONFLICT_STRATEGIES`, `RAG_STATES` and related types (`Surface`, `SubstrateEvent`, `EventInput`, `MemoryEntry`, `MemoryWriteRequest`, `MemoryWriteResult`, `GraphNode`), plus `isGuestSurface`, `isSwarmSurface`, `selectRetrievalBackend`, `canTransitionRagState`, `ragStateHash`.
- `packages/mcp-server/src/tandem-recall.ts`: exports `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`, `DEFAULT_TANDEM_OPTIONS`, `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, `mergeTandem` and tandem input/output types.
- `packages/mcp-server/src/teachable.ts`: exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, `teachableEvent`. `packages/mcp-server/src/teachable.fixtures.ts`: exports `TeachableFixture`, `ACCEPTED_TEACHABLE`, `REFUSED_TEACHABLE`, `QUARANTINED_TEACHABLE`, `CONFLICT_TEACHABLE`, `FOLD_COLLISION_TEACHABLES`, `TEACHABLE_FIXTURES`.
- `packages/mcp-server/src/test-support.ts`: exports `Stub`, `stub`, `defined`, `withoutHindsightEnv`.
- `packages/mcp-server/src/timescale-ledger.ts`: exports `TRACE_ID_MIGRATION`, re-exported Greptime types, and class `TimescaleLedger` with `migrate`, `expandTraceId`, `reset`, `insertEvent`, `recordIngest`, `mirrored`, `queryEvents`, cursor/position reads, `hourLeaves`, anchor and capacity methods.
- `packages/mcp-server/src/token-inventory.ts`: exports `TOKEN_CLASSES`, `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `TOKEN_INVENTORY_VERSION`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `UnregisteredTokensError`, `UnadmittedSurfaceError`, `isAdmittedSurface`, `tokenForSurface`, `tokenAgeDays`, `staleTokens`, `ROTATION_STEPS`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap` and rotation errors/types.
- `packages/mcp-server/src/tool-names.ts`: exports `SERVED_TOOL_NAMES`.
- `packages/mcp-server/src/tool-telemetry.ts`: exports `TOOL_TELEMETRY_TOPIC`, `TOOL_EVENTS_TABLE`, `TOOL_EVENTS_DDL`, `buildToolEvent`, `parseToolEvent`, `toToolRow`, `TOOL_SINK_FEED`, `publishToolEvent`.
- `packages/mcp-server/src/toolcall-verifier.ts`: exports envelope/canonicalisation helpers (`parseEnvelope`, `canonicaliseJson`, `hashOfValue`, `sha256Hex`, `isLabel`), descriptor/skill checks (`parseToolDescriptor`, `checkToolCall`, `parseSkillEntry`, `checkSkillArtefact`), chain types/stores (`VerifierChainEntry`, `InMemoryVerifierChainStore`, `JsonlVerifierChainStore`), `recordVerifiedCall`, `verifyVerifierChain`, `recordCallReceipt` and limit constants.
- `packages/mcp-server/src/train-run.ts`: executable CLI with `intake`, `build`, `cite`, `dry-run` commands; no library exports shown.
- `packages/mcp-server/src/trust-weight.ts`: exports `trustWeightFromEnv`, `TRUST_FACTOR_MIN`, `TRUST_FACTOR_MAX`, `TRUST_RECORD_TTL_MS`, `recordsBySurface`, `trustFactor`, `applyTrust`.
- `packages/mcp-server/src/ui-cards.ts`: exports `uiCardsFromEnv`, `loopHealthCard`, `steeringReceiptCard`.
- `packages/mcp-server/src/untrusted-content.ts`: exports `DEFAULT_MAX_CHARS`, `wrapUntrusted`.

## Contracts

- `mergeTandem` in `packages/mcp-server/src/tandem-recall.ts` ranks each list by finite score (non-finite as `0`), dedupes by SHA-256 of whitespace-collapsed lowercase content and, for Hindsight only, by LightRAG source URL, adds duplicate RRF credit (`k=60`) to the survivor, sorts by fused score then origin then id, redacts fields, caps content at 1200 chars, clamps `cap` to `0..50` (non-finite gives `0`), and when both origins remain keeps up to two per origin within the cap. `parseTandemOptions` enables only `true`/`"on"`/`"true"`/`"1"` and clamps limit `1..10` and budget `50..10000` ms with defaults on invalid input.
- `teachableSlug` in `packages/mcp-server/src/teachable.ts` returns non-empty text after `teachable:` on a normalised subject, otherwise `null`; `isTeachable` additionally requires kind `fact`. `teachableEvent` emits `note` with payload `{action, memory_id, subject, content_sha256}` from the result entry.
- `TimescaleLedger` in `packages/mcp-server/src/timescale-ledger.ts` probes `trace_id` presence (cached 30s), reprobes before trace-bearing inserts and retries once without `trace_id` after failure when the cached probe said it existed; `queryEvents` validates `payloadPair` against `PAYLOAD_KEY_PATTERN`/`isPayloadValue` and throws otherwise. `hourLeaves` throws on non-numeric times, duplicate hashes, missing rows or non-64-hex hashes.
- `tokenForSurface` in `packages/mcp-server/src/token-inventory.ts` throws `UnadmittedSurfaceError` outside `SURFACES`; `assertInventoryComplete` throws `UnregisteredTokensError`; `planRotation` throws `UnknownTokenClassError` for unknown classes. `acceptedRefs` returns old before window, both inside `[start,end)`, new at/after end.
- `parseEnvelope` in `packages/mcp-server/src/toolcall-verifier.ts` throws `EnvelopeParseError` on oversize (>1 MiB), repeated keys, trailing data, unpaired surrogates, bad numbers/underflow and depth >128; `canonicaliseJson` throws on non-finite numbers, excess depth and unsupported types. `recordVerifiedCall` refuses to extend a broken chain (`ChainStoreError`); `verifyVerifierChain` returns `broken` with `seq-gap`/`prev-mismatch`/`hash-mismatch`/`malformed`/`head-mismatch`. `recordCallReceipt` returns `off` when disabled, `failed` on store error.
- `parseToolEvent` in `packages/mcp-server/src/tool-telemetry.ts` returns `null` for malformed JSON or fields; `publishToolEvent` maps publish results to `published`/`skipped`/`failed` and catches exceptions as `failed`. `applyTrust` in `packages/mcp-server/src/trust-weight.ts` multiplies scores by a factor clamped to `[0.75,1]`, never drops hits, and only re-sorts scored hits among their original slots. `wrapUntrusted` in `packages/mcp-server/src/untrusted-content.ts` strips control chars except tab/newline/CR, truncates with `[truncated]` avoiding a lone high surrogate, neutralises `<​/untrusted-data` and attribute-escapes `source`.

## Connections

- `packages/mcp-server/src/tandem-recall.ts` depends on `node:crypto` and `./redact.ts`; `packages/mcp-server/src/teachable.ts` on `./memory-policy.ts` and `./types.ts`; fixtures on `./types.ts`.
- `packages/mcp-server/src/timescale-ledger.ts` depends on `bun` `SQL`, `./greptime.ts` and `./types.ts`.
- `packages/mcp-server/src/token-inventory.ts` depends on `@​substrate/audit` types and `SURFACES` from `./types.ts`; `packages/mcp-server/src/trust-weight.ts` and `packages/mcp-server/src/ui-cards.ts` on `./env-flag.ts`, plus loop-health/steering types for the latter.
- `packages/mcp-server/src/tool-telemetry.ts` depends on `./planes/redpanda.ts` and `./recall-telemetry.ts`; `packages/mcp-server/src/toolcall-verifier.ts` on `node:crypto`/`node:fs`.
- `packages/mcp-server/src/train-run.ts` depends on `./config.ts`, `./greptime.ts`, `./loop-train.ts` and `./service.ts`.

## Review notes

- Check any change to `SURFACES` in `packages/mcp-server/src/types.ts` against derived surface token entries and `SERVED_TOOL_NAMES` in `packages/mcp-server/src/token-inventory.ts` and `packages/mcp-server/src/tool-names.ts`.
- Check changes to dedupe keys, RRF, floor or caps in `packages/mcp-server/src/tandem-recall.ts` for ordering determinism and cross-origin-only URL dedupe; sibling LightRAG chunks sharing a URL must remain distinct.
- Check chain field sets in `packages/mcp-server/src/toolcall-verifier.ts`: `entryHashOf` hashes nine named fields; canonicalisation or store serialisation changes alter existing hashes and JSONL readability.
- Check `TRACE_ID_MIGRATION`, column lists and retry paths in `packages/mcp-server/src/timescale-ledger.ts` against Greptime equivalents, and `TOOL_EVENTS_DDL` in `packages/mcp-server/src/tool-telemetry.ts` against its row mapping.
- Check escaping in `packages/mcp-server/src/ui-cards.ts` and `packages/mcp-server/src/untrusted-content.ts` whenever formatting changes, and exit-code/emit-failure handling in `packages/mcp-server/src/train-run.ts`.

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

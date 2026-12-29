<!-- openwiki:v1 {"module":"packages/mcp-server/src (49/50)","sourcesHash":"48feac48aa2f1221287d3c3e3b42cfd57fb9a977c393de636a2ed11adcf3c550","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/toolcall-verifier.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts"]} -->
# packages/mcp-server/src (49/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides shared types, governed-memory helpers, retrieval merging, ledger and verification stores, and operator tooling for the MCP server.

## Interface

- `packages/mcp-server/src/types.ts` exports the closed vocabularies `SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`, `EVENT_KINDS`, `MEMORY_KINDS`, `MEMORY_SCOPE_CLASSES`, `CONFLICT_STRATEGIES`, `RAG_STATES`, core interfaces such as `EventInput`, `SubstrateEvent`, `MemoryEntry`, `MemoryWriteRequest`, and helpers `isGuestSurface`, `isSwarmSurface`, `selectRetrievalBackend`, `canTransitionRagState`, `ragStateHash`.
- `packages/mcp-server/src/tandem-recall.ts` exports `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`, `DEFAULT_TANDEM_OPTIONS`, `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, `mergeTandem`, and the `Tandem*`/`MergeTandemInput` types.
- `packages/mcp-server/src/teachable.ts` exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, `teachableEvent`; `packages/mcp-server/src/teachable.fixtures.ts` exports `TeachableFixture`, `ACCEPTED_TEACHABLE`, `REFUSED_TEACHABLE`, `QUARANTINED_TEACHABLE`, `CONFLICT_TEACHABLE`, `FOLD_COLLISION_TEACHABLES`, `TEACHABLE_FIXTURES`.
- `packages/mcp-server/src/timescale-ledger.ts` exports `TimescaleLedger`, `TimescaleLedgerOptions`, `TRACE_ID_MIGRATION`, and re-exports Greptime row/query types; methods include `migrate`, `expandTraceId`, `reset`, `insertEvent`, `recordIngest`, `queryEvents`, `cursorPosition`, `latestPosition`, `eventIdsAfter`, `eventsByIds`, `hourLeaves`, `anchorForPeriod`, `insertAnchor`, `capacity`.
- `packages/mcp-server/src/token-inventory.ts` exports `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `tokenForSurface`, `tokenAgeDays`, `staleTokens`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap`, and typed errors.
- `packages/mcp-server/src/toolcall-verifier.ts` exports envelope/canonicalisation functions `parseEnvelope`, `canonicaliseJson`, `hashOfValue`, descriptor/skill checks, chain stores `InMemoryVerifierChainStore` and `JsonlVerifierChainStore`, `recordVerifiedCall`, `verifyVerifierChain`, and wiring helper `recordCallReceipt`.
- `packages/mcp-server/src/trust-weight.ts` exports `trustWeightFromEnv`, `recordsBySurface`, `trustFactor`, `applyTrust`; `packages/mcp-server/src/ui-cards.ts` exports `uiCardsFromEnv`, `loopHealthCard`, `steeringReceiptCard`; `packages/mcp-server/src/untrusted-content.ts` exports `wrapUntrusted`; `packages/mcp-server/src/vector-collections.ts` exports `sanitizeBank`, `collectionNameForBank`, `ensureBankCollections`.
- `packages/mcp-server/src/test-support.ts` exports `stub`, `defined`, `withoutHindsightEnv`. `packages/mcp-server/src/train-run.ts` exports nothing; it executes commands `intake`, `build`, `cite`, and `dry-run` from `process.argv`. No external callers are shown in the given sources beyond imports between these files and `train-run.ts` wiring `LoopTrain`, `Substrate`, and `GreptimeClient`.

## Contracts

- `parseTandemOptions` enables only `true`, `"on"`, `"true"`, or `"1"` after trim/case folding; numeric fields fall back when non-finite and otherwise truncate and clamp. `mergeTandem` clamps `cap` to 0–50, returns 0 items for non-finite cap, deduplicates by SHA-256 of whitespace-collapsed lowercased content plus a LightRAG-URL cross-check for Hindsight, keeps the LightRAG candidate on a digest duplicate, adds the duplicate's reciprocal-rank credit, caps content at 1200 characters after `redactValue`, orders by fused score then origin then id, and preserves up to two items per origin when both exist and the cap allows.
- `isTeachable` requires kind `fact` and a non-empty slug after `teachable:` on the normalised subject; `teachableEvent` emits only id, subject, and `entry_hash` fields in its payload.
- `TimescaleLedger.insertEvent` and `queryEvents` reprobe `trace_id` presence and retry once without that column after a failure when the cached state had included it; `queryEvents` throws for a payload-pair key/value failing `PAYLOAD_KEY_PATTERN`/`isPayloadValue`; `hourLeaves` throws on non-numeric ingest times, conflicting hashes, missing event rows, or non-64-hex hashes.
- `tokenForSurface` throws `UnadmittedSurfaceError` for surfaces outside `SURFACES`; `planRotation` throws `UnknownTokenClassError` outside `TOKEN_CLASSES`; `trustFactor` returns 1 for no verdicts and otherwise clamps the computed factor to [0.75, 1]; `applyTrust` retains every hit and only reorders scored hits.
- `parseEnvelope` throws `EnvelopeParseError` for oversize input, repeated keys, trailing data, bad escapes, unpaired surrogates, control characters, and depth over 128; `canonicaliseJson` throws for non-finite numbers, excess depth, and unsupported types. `recordVerifiedCall` throws `ChainStoreError` rather than appending to a broken chain; `recordCallReceipt` converts store failures to `{ outcome: "failed" }`. `JsonlVerifierChainStore.list` throws `ChainStoreError` for unparseable or malformed lines.
- `wrapUntrusted` strips C0/C1/DEL controls except tab/newline/CR, truncates with `[truncated]` without splitting a high surrogate at the cut, escapes the closing-tag lead and source attributes. `ensureBankCollections` reports `mismatch` or `unavailable` entries instead of creating over an existing mismatched collection.

## Connections

- `packages/mcp-server/src/tandem-recall.ts` depends on `node:crypto` and `./redact.ts`; `packages/mcp-server/src/teachable.ts` on `./memory-policy.ts` and `./types.ts`.
- `packages/mcp-server/src/timescale-ledger.ts` depends on `bun` `SQL` and `./greptime.ts`; `packages/mcp-server/src/token-inventory.ts` on `@​substrate/audit` types and `SURFACES`; `packages/mcp-server/src/toolcall-verifier.ts` on `node:crypto` and `node:fs`.
- `packages/mcp-server/src/trust-weight.ts` and `packages/mcp-server/src/ui-cards.ts` depend on `./env-flag.ts`; the latter also on `./loop-health.ts` and `./steering-messaging.ts`. `packages/mcp-server/src/train-run.ts` depends on `./config.ts`, `./greptime.ts`, `./loop-train.ts`, `./service.ts`. `packages/mcp-server/src/vector-collections.ts` depends on `./planes/qdrant.ts` types.

## Review notes

- Check ordering and tie-break changes in `mergeTandem`, `ranked`, `applyTrust`, and `verifyVerifierChain`, since outputs rely on deterministic fused scores, input positions, and hash linkage.
- Check any change to redaction, caps, or `wrapUntrusted` escaping against content-bearing fields; several paths slice or escape after redaction.
- Check `TimescaleLedger` column lists against `EVENT_COLUMNS` and the cached `traceColumn` reprobe/retry paths when altering `TRACE_ID_MIGRATION` or DDL.
- Check token-inventory additions against derivation from `SURFACES` and the name/location matching in `inventoryCompleteness`; entries carry names, holders, locations, and issue times only in the shown code.
- Check chain-store changes for per-path/per-store serialisation, genesis handling, and the expected-head comparison in `verifyVerifierChain`.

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

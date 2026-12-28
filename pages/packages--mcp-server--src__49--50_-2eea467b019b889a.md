<!-- openwiki:v1 {"module":"packages/mcp-server/src (49/50)","sourcesHash":"de1cf5f063c6b1234cbb7a8580246c124f93f97280c478ada4389f8f16ee290d","sourceSha":"44e29eb22ee1f430cb3ec93267b0cfa7efab4663","sources":["packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/toolcall-verifier.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts"]} -->
# packages/mcp-server/src (49/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides shared substrate types and pure helpers for memory, retrieval, trust, verification, and operator tooling, plus persistent ledger and vector-collection adapters.

## Interface

- `packages/mcp-server/src/types.ts` exports the closed vocabularies `SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`, `EVENT_KINDS`, `MEMORY_KINDS`, `TRUST_LEVELS`, `MEMORY_TTLS`, `CONFLICT_STRATEGIES`, `RAG_STATES`, core interfaces including `EventInput`, `SubstrateEvent`, `MemoryEntry`, `MemoryWriteRequest`, `MemoryWriteResult`, `GraphNode`, and `RagLightragResult`, plus `selectRetrievalBackend`, `canTransitionRagState`, and `ragStateHash`.
- `packages/mcp-server/src/tandem-recall.ts` exports `parseTandemOptions`, `mergeTandem`, `normalizeTandemContent`, `tandemDigest`, tandem constants, and input/result types. `packages/mcp-server/src/trust-weight.ts` exports `trustWeightFromEnv`, `recordsBySurface`, `trustFactor`, and `applyTrust`.
- `packages/mcp-server/src/teachable.ts` exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, and `teachableEvent`; `packages/mcp-server/src/teachable.fixtures.ts` exports named `TeachableFixture` rows and `TEACHABLE_FIXTURES`.
- `packages/mcp-server/src/token-inventory.ts` exports `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `tokenForSurface`, `tokenAgeDays`, `staleTokens`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap`, and typed errors.
- `packages/mcp-server/src/toolcall-verifier.ts` exports strict parsing and hashing (`parseEnvelope`, `canonicaliseJson`, `hashOfValue`), descriptor and skill checks (`parseToolDescriptor`, `checkToolCall`, `parseSkillEntry`, `checkSkillArtefact`), chain stores (`InMemoryVerifierChainStore`, `JsonlVerifierChainStore`), and `recordVerifiedCall`, `verifyVerifierChain`, and `recordCallReceipt`.
- `packages/mcp-server/src/timescale-ledger.ts` exports `TimescaleLedger` and `TRACE_ID_MIGRATION`, and re-exports Greptime ledger types. `packages/mcp-server/src/vector-collections.ts` exports `sanitizeBank`, `collectionNameForBank`, `ensureBankCollections`, `VECTOR_SCHEMA_VERSION`, and `BANK_PAYLOAD_INDEXES`.
- `packages/mcp-server/src/ui-cards.ts` exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`; `packages/mcp-server/src/untrusted-content.ts` exports `wrapUntrusted`; `packages/mcp-server/src/test-support.ts` exports `defined` and `withoutHindsightEnv`. `packages/mcp-server/src/train-run.ts` is an executable CLI for `intake`, `build`, `cite`, and `dry-run`, with no shown exports.

## Contracts

`parseTandemOptions` returns defaults for missing or non-numeric values, clamps `hindsight_limit` to 1..10 and `budget_ms` to 50..10000, and enables tandem only for `true`, `"on"`, `"true"`, or `"1"`. `mergeTandem` clamps `cap` to 0..50, treats non-finite `cap` as 0, deduplicates by normalized SHA-256 content and cross-origin source URL, fuses ranks with `k = 60`, caps content at 1200 characters, and preserves up to two items per origin when both origins are present and the cap permits.

`teachableSlug` returns `null` unless the normalized subject starts with `teachable:` and has a non-empty remainder; `isTeachable` additionally requires kind `fact`. `toolcall-verifier.ts` rejects oversized, deeply nested, malformed, duplicate-key, or trailing-data envelopes; canonicalisation rejects non-finite numbers, nesting over 128, and unsupported types. Chain writing refuses to extend a broken chain, while `recordCallReceipt` returns `off`, `recorded`, or `failed` instead of throwing. `TimescaleLedger` retries once after reprobing `trace_id` presence and throws for invalid hour-member times or hashes. `ensureBankCollections` reports `created`, `present`, `mismatch`, or `unavailable` per bank and deduplicates banks by sanitized collection name. `applyTrust` multiplies scores by a factor clamped to [0.75, 1], never removes hits, and leaves unknown-author hits without a factor change.

## Connections

`tandem-recall.ts` depends on `node:crypto` and `./redact.ts`. `teachable.ts` depends on `normalizeSubject` from `./memory-policy.ts` and types from `./types.ts`. `TimescaleLedger` uses Bun `SQL`, constants and types from `./greptime.ts`, and `SubstrateEvent` from `./types.ts`. `token-inventory.ts` derives surface entries from `SURFACES` in `./types.ts` and uses `AuditRecordInput` from `@​substrate/audit`. `vector-collections.ts` depends on `CollectionSpec` and `QdrantPlane` from `./planes/qdrant.ts`. `trust-weight.ts` and `ui-cards.ts` use `./env-flag.ts`; `train-run.ts` wires `./config.ts`, `./greptime.ts`, `./loop-train.ts`, and `./service.ts`.

## Review notes

Check deterministic ordering, tie-breaking, redaction, truncation, and cap/floor behaviour in tandem, trust, and verifier changes. Check that new surfaces, token names, event kinds, and memory kinds remain aligned across `types.ts`, `token-inventory.ts`, and fixtures. For chain changes, verify genesis linking, sequence continuity, `prev_hash`/`entry_hash` derivation, per-key append serialisation, and strict JSONL reads. For ledger changes, verify named-column inserts, `trace_id` expand/contract retries, payload-filter validation, cursor deduplication, and batched hour-leaf queries.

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

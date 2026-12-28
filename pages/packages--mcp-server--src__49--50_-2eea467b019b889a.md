<!-- openwiki:v1 {"module":"packages/mcp-server/src (49/50)","sourcesHash":"15bf488e6a1904260183b8569c3c0b5d3ef03f6694b7f41ce6675831693a39ee","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/toolcall-verifier.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts"]} -->
# packages/mcp-server/src (49/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides shared substrate types, governed-memory helpers, retrieval merging, ledger storage, token and chain verification, and operator-facing utilities.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/types.ts` exports closed vocabularies `SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`, `EVENT_KINDS`, `MEMORY_KINDS`, `MEMORY_SCOPE_CLASSES`, `RAG_STATES`, core event/memory/graph/search types, plus `selectRetrievalBackend`, `canTransitionRagState`, and `ragStateHash`; most other files here import its types/constants.
- `packages/mcp-server/src/tandem-recall.ts` exports `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`, `DEFAULT_TANDEM_OPTIONS`, `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, and `mergeTandem`; callers supply LightRAG and Hindsight hits and receive merged items, counts, and a timestamp.
- `packages/mcp-server/src/teachable.ts` exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, and `teachableEvent`; `packages/mcp-server/src/teachable.fixtures.ts` exports `TeachableFixture`, `ACCEPTED_TEACHABLE`, `REFUSED_TEACHABLE`, `QUARANTINED_TEACHABLE`, `CONFLICT_TEACHABLE`, `FOLD_COLLISION_TEACHABLES`, and `TEACHABLE_FIXTURES` for tests.
- `packages/mcp-server/src/test-support.ts` exports `Stub`, `stub`, `defined`, and `withoutHindsightEnv` for test doubles and environment isolation.
- `packages/mcp-server/src/timescale-ledger.ts` exports `TimescaleLedger` and `TRACE_ID_MIGRATION`, re-exporting ledger types from `packages/mcp-server/src/greptime.ts`.
- `packages/mcp-server/src/token-inventory.ts` exports `TOKEN_CLASSES`, `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `tokenForSurface`, `tokenAgeDays`, `staleTokens`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap`, and typed errors.
- `packages/mcp-server/src/toolcall-verifier.ts` exports envelope/canonicalisation helpers, descriptor and skill checks, chain stores `InMemoryVerifierChainStore` and `JsonlVerifierChainStore`, `recordVerifiedCall`, `verifyVerifierChain`, and `recordCallReceipt`.
- `packages/mcp-server/src/train-run.ts` is an executable script with `intake`, `build`, `cite`, and `dry-run` commands; it exports nothing.
- `packages/mcp-server/src/trust-weight.ts` exports `trustWeightFromEnv`, `recordsBySurface`, `trustFactor`, and `applyTrust`; `packages/mcp-server/src/ui-cards.ts` exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`; `packages/mcp-server/src/untrusted-content.ts` exports `wrapUntrusted`; `packages/mcp-server/src/vector-collections.ts` exports `sanitizeBank`, `collectionNameForBank`, and `ensureBankCollections`.

## Contracts (invariants and failure behaviour the code enforces)

- `mergeTandem` clamps `cap` to 0..50, caps content at 1200 characters after redaction, deduplicates by SHA-256 of normalised content, lets LightRAG survive a cross-origin URL duplicate, ranks by reciprocal rank fusion with k=60, orders deterministically by fused score then origin then id, and preserves at least two items per origin when both exist and the cap allows.
- `parseTandemOptions` never throws in the shown code: `enabled` is true only for `true`, `"on"`, `"true"`, or `"1"`; limits and budgets fall back to defaults and clamp.
- `isTeachable` requires kind `fact` and a non-empty slug after `teachable:`; `teachableEvent` emits `content_sha256` and identifiers, not entry content.
- `TimescaleLedger.migrate` uses idempotent DDL; `insertEvent` and `queryEvents` re-probe `trace_id` presence and retry once without that column when the cached state is stale. `queryEvents` rejects payload filters failing `PAYLOAD_KEY_PATTERN` or `isPayloadValue`.
- `parseEnvelope` rejects oversized input, nesting over `MAX_DEPTH`, repeated keys, trailing data, invalid escapes, unpaired surrogates, non-finite numbers, and non-zero numbers underflowing to 0. `canonicaliseJson` rejects non-finite numbers, excessive depth, and unsupported types. `recordVerifiedCall` refuses to extend a broken chain; `verifyVerifierChain` reports sequence, prev-hash, hash, malformed, and optional head mismatches.
- `tokenForSurface` throws `UnadmittedSurfaceError` for surfaces outside `SURFACES`; `planRotation` throws `UnknownTokenClassError` for unknown classes; `assertInventoryComplete` throws `UnregisteredTokensError` naming unregistered tokens.
- `trustFactor` returns 1 for no verdicts and otherwise clamps to [0.75, 1]; `applyTrust` does not drop hits and reorders only scored hits when a factor differs from 1.
- `wrapUntrusted` strips most control characters, truncates with `[truncated]`, avoids splitting a high surrogate, escapes the `source` attribute, and replaces `<​` in any `<​/untrusted-data` sequence in the body.
- `ensureBankCollections` deduplicates banks by sanitised collection name, reports `created`, `present`, `mismatch`, or `unavailable`, and does not drop mismatched collections.

## Connections (what it depends on)

- `packages/mcp-server/src/tandem-recall.ts` depends on `node:crypto` and `./redact.ts`; `packages/mcp-server/src/teachable.ts` on `./memory-policy.ts` and `./types.ts`; `packages/mcp-server/src/timescale-ledger.ts` on Bun `SQL`, `./greptime.ts`, and `./types.ts`.
- `packages/mcp-server/src/token-inventory.ts` depends on `SURFACES` and the `@​substrate/audit` type; `packages/mcp-server/src/toolcall-verifier.ts` on `node:crypto` and `node:fs`.
- `packages/mcp-server/src/train-run.ts` depends on `./config.ts`, `./greptime.ts`, `./loop-train.ts`, and `./service.ts`; `packages/mcp-server/src/vector-collections.ts` depends on `./planes/qdrant.ts`; UI/trust helpers depend on `./env-flag.ts` and sibling types.

## Review notes (what to check when it changes)

- Check any change to dedupe keys, ranking, floor selection, redaction, or caps in `tandem-recall.ts` against duplicate, tie, empty-side, and small-cap cases.
- Check `teachable.ts` slug normalisation against empty, folded, and non-`fact` subjects, and keep `teachableEvent` free of content bytes.
- Check `timescale-ledger.ts` column lists, parameter ordering, payload-filter validation, and the `trace_id` retry paths after schema changes.
- Check verifier canonicalisation and chain hashing for key ordering, `__proto__` handling, numeric edge cases, store serialisation, and broken-chain refusal.
- Check token-inventory additions against `SURFACES` derivation and names-only handling; check trust weighting for unknown authors and unscored hits; check `train-run.ts` exit codes and emitted-record accounting.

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

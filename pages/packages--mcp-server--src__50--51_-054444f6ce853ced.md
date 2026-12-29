<!-- openwiki:v1 {"module":"packages/mcp-server/src (50/51)","sourcesHash":"4f38009ee0575ae20524b0775bd227108da2272db22692b512e1d5fdb885138c","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/tool-names.ts","packages/mcp-server/src/toolcall-verifier.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts"]} -->
# packages/mcp-server/src (50/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides shared types, recall merging, memory and ledger helpers, token and tool registries, verification, display formatting, and operator utilities for the MCP server.

## Interface

- `packages/mcp-server/src/types.ts` exports surface, event, memory, graph, retrieval, and RAG-state types and constants, including `SURFACES`, `EVENT_KINDS`, `MEMORY_KINDS`, `MemoryWriteRequest`, `MemoryWriteResult`, `selectRetrievalBackend`, and `canTransitionRagState`.
- `packages/mcp-server/src/tandem-recall.ts` exports `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, and `mergeTandem`, plus tandem input, item, provenance, and count types.
- `packages/mcp-server/src/teachable.ts` exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, and `teachableEvent`; `packages/mcp-server/src/teachable.fixtures.ts` exports fixture constants and `TEACHABLE_FIXTURES`.
- `packages/mcp-server/src/test-support.ts` exports `stub`, `defined`, and `withoutHindsightEnv`.
- `packages/mcp-server/src/timescale-ledger.ts` exports `TRACE_ID_MIGRATION` and `TimescaleLedger`, with migration, event, ingest, cursor, anchor, and capacity methods.
- `packages/mcp-server/src/token-inventory.ts` exports the token registry, completeness checks, surface-token lookup, age checks, and rotation-plan helpers.
- `packages/mcp-server/src/tool-names.ts` exports `SERVED_TOOL_NAMES`.
- `packages/mcp-server/src/toolcall-verifier.ts` exports envelope parsing, `canonicaliseJson`, descriptor and skill checks, chain stores, `recordVerifiedCall`, `verifyVerifierChain`, and `recordCallReceipt`.
- `packages/mcp-server/src/train-run.ts` is an executable handling `intake`, `build`, `cite`, and `dry-run` arguments.
- `packages/mcp-server/src/trust-weight.ts` exports `recordsBySurface`, `trustFactor`, and `applyTrust`.
- `packages/mcp-server/src/ui-cards.ts` exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`.
- `packages/mcp-server/src/untrusted-content.ts` exports `wrapUntrusted`; `packages/mcp-server/src/vector-collections.ts` exports collection naming and `ensureBankCollections`.

## Contracts

- `mergeTandem` clamps `cap` to 0–50, deduplicates by normalized-content digest and selected cross-origin URLs, applies reciprocal-rank fusion with `TANDEM_RRF_K = 60`, caps content at 1,200 characters, and preserves up to two items per origin when space permits.
- `parseTandemOptions` does not throw on the shown paths; unrecognized values use defaults or clamped numeric ranges.
- `isTeachable` requires kind `fact` and a non-empty slug after `teachable:`.
- `TimescaleLedger.insertEvent` reprobes for `trace_id` and retries once without it after a relevant failure; `queryEvents` similarly retries without that column after reprobing.
- Token completeness returns sorted unregistered names; `assertInventoryComplete` throws `UnregisteredTokensError` when any are present. `tokenForSurface` throws `UnadmittedSurfaceError` for surfaces absent from `SURFACES`.
- Verifier parsing rejects oversized input, excessive nesting, repeated keys, malformed escapes, unpaired surrogates, and trailing data. Chain verification reports sequence, predecessor, hash, malformed-entry, and expected-head failures. `recordVerifiedCall` refuses to extend a broken chain.
- `applyTrust` retains every hit, only reorders scored hits, and multiplies scores by a factor clamped to 0.75–1.
- `wrapUntrusted` removes selected control characters, truncates to `maxChars`, and escapes the closing-tag lead and source attributes.
- `ensureBankCollections` reports `created`, `present`, `mismatch`, or `unavailable` per collection and does not delete or migrate collections in the shown code.

## Connections

- `packages/mcp-server/src/tandem-recall.ts` depends on `node:crypto` and `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/teachable.ts` depends on `normalizeSubject` from `packages/mcp-server/src/memory-policy.ts` and types from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/timescale-ledger.ts` uses Bun `SQL` and shared query definitions from `packages/mcp-server/src/greptime.ts`.
- `packages/mcp-server/src/token-inventory.ts` uses `SURFACES` and the `AuditRecordInput` type from `@​substrate/audit`.
- `packages/mcp-server/src/toolcall-verifier.ts` uses Node crypto and filesystem APIs.
- `packages/mcp-server/src/train-run.ts` loads configuration through `packages/mcp-server/src/config.ts` and uses `GreptimeClient`, `LoopTrain`, and `Substrate`.
- `packages/mcp-server/src/vector-collections.ts` depends on Qdrant types from `packages/mcp-server/src/planes/qdrant.ts`.

## Review notes

- Check changes to ranking, deduplication, origin floors, redaction, and truncation in `packages/mcp-server/src/tandem-recall.ts` against item order, counts, and provenance.
- Check subject normalization and slug handling together in `packages/mcp-server/src/teachable.ts` and `packages/mcp-server/src/memory-policy.ts`.
- Check SQL column lists, parameter ordering, retry paths, and ingest timestamps in `packages/mcp-server/src/timescale-ledger.ts`.
- Check that token names, locations, holders, and surface derivation remain synchronized in `packages/mcp-server/src/token-inventory.ts`; the shown entries contain names and locations, not token values.
- Check canonicalization, descriptor validation, chain serialization, and receipt failure handling in `packages/mcp-server/src/toolcall-verifier.ts`.
- Check exit codes and emit-failure accounting in `packages/mcp-server/src/train-run.ts`, especially paths where stored records and emitted records can diverge.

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
- `packages/mcp-server/src/toolcall-verifier.ts`
- `packages/mcp-server/src/train-run.ts`
- `packages/mcp-server/src/trust-weight.ts`
- `packages/mcp-server/src/types.ts`
- `packages/mcp-server/src/ui-cards.ts`
- `packages/mcp-server/src/untrusted-content.ts`
- `packages/mcp-server/src/vector-collections.ts`

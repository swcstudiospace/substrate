<!-- openwiki:v1 {"module":"packages/mcp-server/src (50/51)","sourcesHash":"ff0ac5cd2bc70b81f7f3a8f80e758cbe89cc7b22d3d0b4a865d17732a684113b","sourceSha":"9a377cb2f58152251fccc527ba2662fc43de769e","sources":["packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/tool-names.ts","packages/mcp-server/src/tool-telemetry.ts","packages/mcp-server/src/toolcall-verifier.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts"]} -->
# packages/mcp-server/src (50/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides shared types, governed-memory helpers, ledger and telemetry adapters, and pure ranking, verification, and formatting utilities for the MCP server.

## Interface

- `packages/mcp-server/src/types.ts`: exports surface vocabularies (`SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`), event, memory, graph, retrieval, and RAG-state types, plus `isGuestSurface`, `isSwarmSurface`, `selectRetrievalBackend`, `canTransitionRagState`, and `ragStateHash`. No callers are shown in this bundle.
- `packages/mcp-server/src/tandem-recall.ts`: exports `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`, `DEFAULT_TANDEM_OPTIONS`, `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, and `mergeTandem`, with their input, item, provenance, and count types.
- `packages/mcp-server/src/teachable.ts`: exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, and `teachableEvent`. `packages/mcp-server/src/teachable.fixtures.ts` exports `TeachableFixture`, `ACCEPTED_TEACHABLE`, `REFUSED_TEACHABLE`, `QUARANTINED_TEACHABLE`, `CONFLICT_TEACHABLE`, `FOLD_COLLISION_TEACHABLES`, and `TEACHABLE_FIXTURES`.
- `packages/mcp-server/src/test-support.ts`: exports `Stub`, `stub`, `defined`, and `withoutHindsightEnv`.
- `packages/mcp-server/src/timescale-ledger.ts`: exports `TRACE_ID_MIGRATION`, `TimescaleLedgerOptions`, `TimescaleLedger`, and re-exports Greptime ledger types. `TimescaleLedger` provides migration, event, ingest, cursor, anchor, and capacity methods.
- `packages/mcp-server/src/token-inventory.ts`: exports the token inventory, completeness checks, surface admission checks, age and staleness helpers, rotation planning, and window acceptance helpers, including `TOKEN_INVENTORY`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `tokenForSurface`, `planRotation`, `acceptedRefs`, `isTokenAccepted`, and `hasAuthGap`.
- `packages/mcp-server/src/tool-names.ts`: exports `SERVED_TOOL_NAMES`.
- `packages/mcp-server/src/tool-telemetry.ts`: exports topic, table, and DDL constants, `buildToolEvent`, `parseToolEvent`, `toToolRow`, `TOOL_SINK_FEED`, and `publishToolEvent`.
- `packages/mcp-server/src/toolcall-verifier.ts`: exports envelope parsing and canonicalisation, descriptor and skill checks, chain stores, `recordVerifiedCall`, `verifyVerifierChain`, and `recordCallReceipt`, together with their limits and result types.
- `packages/mcp-server/src/train-run.ts`: exports nothing; it parses `intake`, `build`, `cite`, or `dry-run` arguments and runs `main`.
- `packages/mcp-server/src/trust-weight.ts`: exports `trustWeightFromEnv`, trust limits, `recordsBySurface`, `trustFactor`, and `applyTrust`.
- `packages/mcp-server/src/ui-cards.ts`: exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`.
- `packages/mcp-server/src/untrusted-content.ts`: exports `DEFAULT_MAX_CHARS`, `WrapUntrustedOptions`, and `wrapUntrusted`.

## Contracts

`mergeTandem` ranks each input by finite score, deduplicates by normalised-content digest and cross-origin LightRAG URL, sums reciprocal-rank credit into survivors, orders by fused score, origin, then id, caps content and result count, and preserves an origin floor when both origins remain. `parseTandemOptions` enables only `true`, `"on"`, `"true"`, or `"1"`, and clamps numeric options. `teachableSlug` returns null unless a normalised subject has a non-empty suffix after `teachable:`; `isTeachable` also requires kind `fact`.

`parseEnvelope` rejects oversized, deeply nested, malformed, trailing, duplicate-key, unpaired-surrogate, and underflowing-number input. `canonicaliseJson` rejects excessive depth, non-finite numbers, and unsupported types. Descriptor, skill-entry, and chain-entry validators return null or false for invalid shapes; `recordVerifiedCall` refuses to extend a broken chain, and `verifyVerifierChain` reports the first sequence, link, hash, malformed, or expected-head failure.

`TimescaleLedger.insertEvent` and `queryEvents` reprobe and retry once when the cached `trace_id` state disagrees with the database; invalid payload filters and malformed hour members throw. `inventoryCompleteness` matches running names against entry names and locations; `assertInventoryComplete` and `tokenForSurface` throw typed errors. `applyTrust` clamps factors to `[0.75, 1]`, preserves unscored positions, and drops no hits. `parseToolEvent` returns null for malformed records; `publishToolEvent` converts publish exceptions to `"failed"`. `wrapUntrusted` strips most control characters, truncates, escapes the source attribute, and neutralises embedded closing-tag leads.

## Connections

These files depend on `node:crypto`, `node:fs`, and Bun `SQL`; on sibling modules `redact.ts`, `memory-policy.ts`, `greptime.ts`, `env-flag.ts`, `loop-health.ts`, `steering-messaging.ts`, `planes/redpanda.ts`, `recall-telemetry.ts`, `config.ts`, `service.ts`, and `loop-train.ts`; and on `@​substrate/audit` types. `packages/mcp-server/src/train-run.ts` is the only executable entry point shown.

## Review notes

Check deterministic ordering and duplicate-credit changes in tandem merging, strict-parser and canonicalisation boundaries, per-path and per-store chain serialisation, `trace_id` expand/contract retries, inventory derivation from `SURFACES`, telemetry field filtering, trust re-ranking stability, and escaping or truncation in cards and untrusted blocks.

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

<!-- openwiki:v1 {"module":"packages/mcp-server/src (48/49)","sourcesHash":"a9e6e4d408889dd8492c16f78711b33eb7b99f26dc06fd0e17e7063437581e97","sourceSha":"ce04ef39de129ea524fffe4e66d2511cd31bbb80","sources":["packages/mcp-server/src/t0-provenance.ts","packages/mcp-server/src/tailnet-tei-config.ts","packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts","packages/mcp-server/src/verdict-graph.ts"]} -->
# packages/mcp-server/src (48/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides shared substrate types, authorization and provenance checks, recall merging and weighting, storage mirrors, and operator utilities for the MCP server.

## Interface

- `packages/mcp-server/src/types.ts`: exports surface vocabularies (`SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`), event and memory kinds, `EventInput`/`SubstrateEvent`, `MemoryEntry`/`MemoryWriteRequest`/`MemoryWriteResult`, graph, retrieval and RAG-state types, plus `isGuestSurface`, `isSwarmSurface`, `selectRetrievalBackend`, `canTransitionRagState`, and `ragStateHash`. Other modules import these shapes.
- `packages/mcp-server/src/t0-provenance.ts`: exports `T0_KINDS`, `T0Provenance`, `T0Outcome`, `isT0Kind`, `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, and `authorizeT0Supersede` for planes to call on write, read, and supersede paths.
- `packages/mcp-server/src/tailnet-tei-config.ts`: exports `TAILNET_EMBED_MODEL`, `TAILNET_EMBED_DIM`, `isTailnetIpv4`, `parseTailnetTeiConfig`, and `tailnetToTeiConfig`.
- `packages/mcp-server/src/tandem-recall.ts`: exports `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, `mergeTandem`, related input/output types, and constants `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`.
- `packages/mcp-server/src/teachable.ts`: exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, and `teachableEvent`. `packages/mcp-server/src/teachable.fixtures.ts` exports named teachable fixtures and `TEACHABLE_FIXTURES` for tests.
- `packages/mcp-server/src/test-support.ts`: exports `defined` and `withoutHindsightEnv` for tests.
- `packages/mcp-server/src/timescale-ledger.ts`: exports `TimescaleLedger` with migration, event query/cursor, ingest, hour-leaf, anchor, and capacity methods, `TRACE_ID_MIGRATION`, and re-exported Greptime types.
- `packages/mcp-server/src/token-inventory.ts`: exports `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `tokenForSurface`, `tokenAgeDays`, `staleTokens`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap`, and typed errors.
- `packages/mcp-server/src/train-run.ts`: executable CLI with `intake`, `build`, `cite`, and `dry-run` commands; it is run directly, not imported.
- `packages/mcp-server/src/trust-weight.ts`: exports `trustWeightFromEnv`, `recordsBySurface`, `trustFactor`, `applyTrust`, and trust constants.
- `packages/mcp-server/src/ui-cards.ts`: exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`.
- `packages/mcp-server/src/untrusted-content.ts`: exports `DEFAULT_MAX_CHARS` and `wrapUntrusted`.
- `packages/mcp-server/src/vector-collections.ts`: exports `VECTOR_SCHEMA_VERSION`, `BANK_PAYLOAD_INDEXES`, `sanitizeBank`, `collectionNameForBank`, and `ensureBankCollections`.
- `packages/mcp-server/src/verdict-graph.ts`: exports `verdictsFromEnv`, `repoOfPr`, `parseRecord`, `integrityProblem`, `foldVerdicts`, `traceFrom`, `refsFor`, severities, outcomes, and graph types.

## Contracts

- `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, and `authorizeT0Supersede` return `{ok:false, code, reason}` instead of throwing; unknown kinds, missing/non-object provenance, empty required fields, and non-lowercase-hex 64-character `content_hash` are rejected. At least one non-empty `agent` or `session` is required.
- `authorizeT0Read` denies differing exact scope strings unless `sharedScope === true`. `authorizeT0Supersede` first validates provenance, then requires `supersedes === currentHash`.
- `parseTailnetTeiConfig` returns `disabled` when URL and key are both absent/blank, `refused` for half-configuration, unparsable or non-http/https URLs, and http hosts outside IPv4 `100.64.0.0/10`, and `refused-overlap` for loopback hosts on port `8080`. It trims trailing URL slashes; invalid dimension pins are omitted rather than refusing.
- `mergeTandem` deduplicates by normalized-content SHA-256 and by cross-origin source URL, fuses ranks with `1/(60+rank)`, orders by fused score then origin then id, caps content at 1200 characters, caps results at 50, and preserves up to two items per origin when both are present and the cap allows selection. Hindsight items set `derived:true`. `parseTandemOptions` defaults disabled and clamps limit to 1..10 and budget to 50..10000 ms.
- `isTeachable` requires kind `fact` and a normalized `teachable:` subject with non-empty slug. `teachableEvent` emits kind `note` with memory id, subject, and `content_sha256`, not content text.
- `TimescaleLedger.insertEvent` and `queryEvents` probe for the `trace_id` column, cache the probe for 30 seconds, and retry once without that column after a failure when the cached state had included it. `hourLeaves` throws on non-numeric times, missing event rows, duplicate differing hashes, and hashes not matching 64 lowercase hex characters.
- Token inventory entries contain names, classes, scopes, holders, locations, and `issuedAtMs`, with no value field. `tokenForSurface` and `planRotation` throw typed errors for unadmitted surfaces and unknown token classes. `acceptedRefs` returns old before the window, both inside `[windowStartMs, windowEndMs)`, and new at/after the end.
- `applyTrust` multiplies known authors' finite scores by a factor clamped to `[0.75, 1]`, returns factor 1 for no verdicts, never drops hits, and reorders only scored hits among their original slots.
- UI card helpers replace control characters with spaces and escape or replace markdown/HTML metacharacters in interpolated values. `wrapUntrusted` strips C0/DEL/C1 controls except tab/newline/carriage-return, truncates with `[truncated]`, avoids splitting a trailing high surrogate, escapes the source attribute, and replaces `<​` in `<​/untrusted-data` sequences inside the body.
- `ensureBankCollections` deduplicates banks by collection name, reports `created`/`present`/`mismatch`/`unavailable`, compares size, case-insensitive distance, and schema version when present, and does not delete or migrate mismatched collections.
- `parseRecord` enforces bounded refs and per-kind fields; `foldVerdicts` skips rows with wrong action, unparsable payloads, duplicate refs, or integrity failures, deriving finding status from later fix/rereview nodes. `traceFrom` traverses undirected adjacency up to 200 nodes and reports `truncated`.

## Connections

- `packages/mcp-server/src/tailnet-tei-config.ts` imports defaults and `TeiConfig` from `packages/mcp-server/src/config.ts`. `packages/mcp-server/src/tandem-recall.ts` depends on `node:crypto` and `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/teachable.ts` depends on `normalizeSubject` from `packages/mcp-server/src/memory-policy.ts` and types from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/timescale-ledger.ts` uses Bun `SQL` and column/query helpers from `packages/mcp-server/src/greptime.ts`. `packages/mcp-server/src/token-inventory.ts` imports `SURFACES` from `packages/mcp-server/src/types.ts` and `AuditRecordInput` from `@​substrate/audit`.
- `packages/mcp-server/src/train-run.ts` reads JSON files, loads config, constructs `GreptimeClient`, `Substrate`, and `LoopTrain`, and emits substrate `note` events for non-dry-run commands.
- `packages/mcp-server/src/trust-weight.ts`, `packages/mcp-server/src/ui-cards.ts`, and `packages/mcp-server/src/verdict-graph.ts` use `packages/mcp-server/src/env-flag.ts`; UI cards also use loop-health and steering-messaging types, and verdict graph uses `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/vector-collections.ts` depends on Qdrant plane types from `packages/mcp-server/src/planes/qdrant.ts`.

## Review notes

- Check changes to scope, provenance, and supersede comparisons for exact-string, trimming, and error-code compatibility; callers quote returned codes.
- Check tailnet URL parsing against DNS names, IPv4 boundaries `100.64.0.0`–`100.127.255.255`, IPv6/loopback forms, ports, and scheme handling.
- Check tandem dedupe, floor, cap, tie-breaking, redaction, and provenance when either input list is empty or scores are missing/non-finite.
- Check `TimescaleLedger` SQL column lists and parameter ordering when adding columns, especially cached `trace_id` behaviour after expand or contract steps.
- Check token inventory derivation from `SURFACES`, name/location matching in completeness, rotation window boundaries, and that no secret value enters entries, errors, audit args, or note payloads.
- Check teachable slug normalization, trust factor bounds, card escaping, untrusted-content truncation/surrogate handling, collection mismatch reporting, and verdict fold ordering/status transitions.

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

- `packages/mcp-server/src/t0-provenance.ts`
- `packages/mcp-server/src/tailnet-tei-config.ts`
- `packages/mcp-server/src/tandem-recall.ts`
- `packages/mcp-server/src/teachable.fixtures.ts`
- `packages/mcp-server/src/teachable.ts`
- `packages/mcp-server/src/test-support.ts`
- `packages/mcp-server/src/timescale-ledger.ts`
- `packages/mcp-server/src/token-inventory.ts`
- `packages/mcp-server/src/train-run.ts`
- `packages/mcp-server/src/trust-weight.ts`
- `packages/mcp-server/src/types.ts`
- `packages/mcp-server/src/ui-cards.ts`
- `packages/mcp-server/src/untrusted-content.ts`
- `packages/mcp-server/src/vector-collections.ts`
- `packages/mcp-server/src/verdict-graph.ts`

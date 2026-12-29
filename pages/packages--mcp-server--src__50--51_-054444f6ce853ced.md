<!-- openwiki:v1 {"module":"packages/mcp-server/src (50/51)","sourcesHash":"c8d796daee633cfa5d797eb6d64cfbedd1ea11451bd6210cc4f1652aad5dbe02","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/tool-names.ts","packages/mcp-server/src/toolcall-verifier.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts"]} -->
# packages/mcp-server/src (50/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides shared substrate types, pure merge/ranking and verification helpers, test fixtures, and operator-facing stores and registries used by the MCP server.

## Interface

- `packages/mcp-server/src/types.ts`: exports vocabularies and types including `SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`, `EVENT_KINDS`, `MEMORY_KINDS`, `EventInput`, `SubstrateEvent`, `MemoryEntry`, `MemoryWriteRequest`, `MemoryWriteResult`, plus `selectRetrievalBackend`, `canTransitionRagState`, and `ragStateHash`.
- `packages/mcp-server/src/tandem-recall.ts`: exports `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`, `DEFAULT_TANDEM_OPTIONS`, `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, and `mergeTandem` with its input/output types.
- `packages/mcp-server/src/teachable.ts`: exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, and `teachableEvent`; `packages/mcp-server/src/teachable.fixtures.ts` exports `ACCEPTED_TEACHABLE`, `REFUSED_TEACHABLE`, `QUARANTINED_TEACHABLE`, `CONFLICT_TEACHABLE`, `FOLD_COLLISION_TEACHABLES`, and `TEACHABLE_FIXTURES`.
- `packages/mcp-server/src/test-support.ts`: exports `stub`, `defined`, and `withoutHindsightEnv` for tests.
- `packages/mcp-server/src/timescale-ledger.ts`: exports `TRACE_ID_MIGRATION`, re-exported Greptime types, and `TimescaleLedger` with `migrate`, `expandTraceId`, `reset`, `insertEvent`, `recordIngest`, `mirrored`, `queryEvents`, cursor/event reads, `hourLeaves`, anchor methods, `capacity`, and `databaseBytes`.
- `packages/mcp-server/src/token-inventory.ts`: exports `TOKEN_CLASSES`, `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `tokenForSurface`, `tokenAgeDays`, `staleTokens`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap`, and typed errors.
- `packages/mcp-server/src/tool-names.ts`: exports `SERVED_TOOL_NAMES`.
- `packages/mcp-server/src/toolcall-verifier.ts`: exports envelope/canonicalisation helpers (`parseEnvelope`, `canonicaliseJson`, `hashOfValue`, `sha256Hex`, `isLabel`), descriptor/skill checks (`parseToolDescriptor`, `checkToolCall`, `parseSkillEntry`, `checkSkillArtefact`), chain stores (`InMemoryVerifierChainStore`, `JsonlVerifierChainStore`), `recordVerifiedCall`, `verifyVerifierChain`, and `recordCallReceipt`.
- `packages/mcp-server/src/train-run.ts`: executable script with `intake`, `build`, `cite`, and `dry-run` commands; it exports no symbols in the shown source.
- `packages/mcp-server/src/trust-weight.ts`: exports `trustWeightFromEnv`, `recordsBySurface`, `trustFactor`, and `applyTrust`.
- `packages/mcp-server/src/ui-cards.ts`: exports `uiCardsFromEnv`, `loopHealthCard`, and `steeringReceiptCard`.
- `packages/mcp-server/src/untrusted-content.ts`: exports `DEFAULT_MAX_CHARS` and `wrapUntrusted`.
- `packages/mcp-server/src/vector-collections.ts`: exports `VECTOR_SCHEMA_VERSION`, `BANK_PAYLOAD_INDEXES`, `sanitizeBank`, `collectionNameForBank`, and `ensureBankCollections`.

## Contracts

- `mergeTandem` clamps `cap` to 0..`TANDEM_MAX_CAP`, treats non-finite `cap` as 0, deduplicates by normalised-content digest and by cross-origin source URL, keeps the LightRAG candidate on a duplicate while adding the duplicate's reciprocal-rank credit, orders by fused score then origin then `id`, caps content at `TANDEM_CONTENT_CAP`, and preserves up to `TANDEM_ORIGIN_FLOOR` items per origin when both exist and the cap allows.
- `parseTandemOptions` never throws in the shown code: `enabled` is true only for `true`, `"on"`, `"true"`, or `"1"` after trimming/lower-casing; numeric options fall back when non-numeric/non-finite and clamp to stated bounds.
- `isTeachable` requires kind `fact` and a non-null slug; `teachableSlug` returns null for non-prefixed or empty-slug subjects. `teachableEvent` builds a `note` `EventInput` whose payload carries `memory_id`, `subject`, and `content_sha256`, not content text.
- `TimescaleLedger.insertEvent` reprobes for `trace_id` when needed and retries once without that column after a failure when the cached probe had seen it; `queryEvents` similarly retries once without `trace_id`. `hourLeaves` throws on non-numeric times, missing event rows, duplicate differing hashes, or hashes not matching 64 lowercase hex.
- `inventoryCompleteness` matches running names against both entry `name` and `location`; `assertInventoryComplete` throws `UnregisteredTokensError`. `tokenForSurface` throws `UnadmittedSurfaceError` for surfaces outside `SURFACES`. `tokenAgeDays` returns null for null `issuedAtMs` and floors at 0.
- `parseEnvelope` throws `EnvelopeParseError` for oversize input, repeated keys, trailing data, bad escapes, unpaired surrogates, non-finite/underflowing numbers, control characters in strings, and nesting beyond `MAX_DEPTH`. `canonicaliseJson` throws for over-depth, non-finite numbers, and unsupported types. `recordVerifiedCall` refuses to extend a chain that `deriveChain` reports broken; `recordCallReceipt` returns `off`/`recorded`/`failed` instead of throwing.
- `applyTrust` does not drop hits, leaves unknown-author hits unchanged, multiplies only defined scores, and reorders only scored hits among their original slots when some factor differs from 1.
- `wrapUntrusted` strips C0/DEL/C1 controls except tab/newline/CR, truncates with `[truncated]`, avoids splitting a trailing high surrogate at the cut, neutralises an embedded closing-tag lead, and attribute-escapes `source`.
- `ensureBankCollections` de-duplicates banks by sanitised collection name, reports `created`/`present`/`mismatch`/`unavailable`, and does not create over an existing mismatched collection in the shown code.

## Connections

- `packages/mcp-server/src/tandem-recall.ts` depends on `node:crypto` and `packages/mcp-server/src/redact.ts` (`redact`, `redactValue` in the shown import).
- `packages/mcp-server/src/teachable.ts` depends on `normalizeSubject` from `packages/mcp-server/src/memory-policy.ts` and types from `packages/mcp-server/src/types.ts`; fixtures depend only on `MemoryWriteRequest` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/timescale-ledger.ts` depends on `bun` `SQL`, constants/helpers/types from `packages/mcp-server/src/greptime.ts`, and `SubstrateEvent` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/token-inventory.ts` depends on `SURFACES` from `packages/mcp-server/src/types.ts` and the `AuditRecordInput` type from `@​substrate/audit`.
- `packages/mcp-server/src/toolcall-verifier.ts` depends on `node:crypto` and `node:fs` synchronous file APIs.
- `packages/mcp-server/src/train-run.ts` depends on `loadConfig`, `GreptimeClient`, `LoopTrain`/`InMemoryTrainDriver`/`TrainError`, and `Substrate` from sibling modules shown in its imports.
- `packages/mcp-server/src/trust-weight.ts` and `packages/mcp-server/src/ui-cards.ts` depend on `envFlag` from `packages/mcp-server/src/env-flag.ts`; `ui-cards.ts` also imports `LoopHealth` and steering receipt types.
- `packages/mcp-server/src/types.ts` imports only the `AdmissionRecord` type from `packages/mcp-server/src/anda/write-admission.ts` in the shown source.
- `packages/mcp-server/src/vector-collections.ts` depends on `CollectionSpec` and `QdrantPlane` types from `packages/mcp-server/src/planes/qdrant.ts`.

## Review notes

- Check any change to dedupe keys, ranking, floor selection, redaction order, or content slicing in `packages/mcp-server/src/tandem-recall.ts` against provenance, `input_index`, and duplicate-score credit.
- Check `packages/mcp-server/src/types.ts` vocabulary additions for downstream effects, since `packages/mcp-server/src/token-inventory.ts` derives surface token entries from `SURFACES` and `packages/mcp-server/src/tool-names.ts` is a separate literal list.
- Check `packages/mcp-server/src/timescale-ledger.ts` SQL column lists, parameter ordering, the `trace_id` probe cache, and retry paths together; a column added in one query must be handled in reads and inserts.
- Check `packages/mcp-server/src/toolcall-verifier.ts` canonicalisation, strict parsing, descriptor/skill validation, per-path/per-store serialisation, and chain derivation together, because receipts and verification share the same hash inputs.
- Check `packages/mcp-server/src/token-inventory.ts` entries for name/location-only data and for completeness matching by both fields; check rotation window inclusivity at start and exclusivity at end.
- Check escaping/truncation changes in `packages/mcp-server/src/ui-cards.ts` and `packages/mcp-server/src/untrusted-content.ts` for control-character, backtick, markdown, and surrogate-boundary cases.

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

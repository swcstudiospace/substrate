<!-- openwiki:v1 {"module":"packages/mcp-server/src (49/50)","sourcesHash":"aae9c6ec2f7eab745f0da383fc869ecef283db824eb4abcd07d0f82a1315ecb4","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts","packages/mcp-server/src/timescale-ledger.ts","packages/mcp-server/src/token-inventory.ts","packages/mcp-server/src/toolcall-verifier.ts","packages/mcp-server/src/train-run.ts","packages/mcp-server/src/trust-weight.ts","packages/mcp-server/src/types.ts","packages/mcp-server/src/ui-cards.ts","packages/mcp-server/src/untrusted-content.ts","packages/mcp-server/src/vector-collections.ts"]} -->
# packages/mcp-server/src (49/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides shared substrate types, tandem recall merging, teachable detection, a Timescale event mirror, token inventory and rotation logic, a tool-call verifier chain, a release-train CLI, trust-weighted recall ranking, UI cards, untrusted-text wrapping, and Qdrant collection setup.

## Interface

- `packages/mcp-server/src/tandem-recall.ts` exports `TANDEM_RRF_K`, `TANDEM_CONTENT_CAP`, `TANDEM_ORIGIN_FLOOR`, `TANDEM_MAX_CAP`, `DEFAULT_TANDEM_OPTIONS`, `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, `mergeTandem`, and the `Tandem*`/`MergeTandemInput` types.
- `packages/mcp-server/src/teachable.ts` exports `TEACHABLE_SUBJECT_PREFIX`, `isTeachable`, `teachableSlug`, `teachableEvent`; `packages/mcp-server/src/teachable.fixtures.ts` exports `TeachableFixture`, `ACCEPTED_TEACHABLE`, `REFUSED_TEACHABLE`, `QUARANTINED_TEACHABLE`, `CONFLICT_TEACHABLE`, `FOLD_COLLISION_TEACHABLES`, `TEACHABLE_FIXTURES`.
- `packages/mcp-server/src/test-support.ts` exports `Stub`, `stub`, `defined`, `withoutHindsightEnv`.
- `packages/mcp-server/src/timescale-ledger.ts` exports `TRACE_ID_MIGRATION`, `TimescaleLedgerOptions`, `TimescaleLedger` with `migrate`, `expandTraceId`, `reset`, `insertEvent`, `recordIngest`, `mirrored`, `queryEvents`, `cursorPosition`, `latestPosition`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hourLeaves`, `anchorForPeriod`, `insertAnchor`, `capacity`, `databaseBytes`, and re-exports `AnchorRow`, `CursorPosition`, `EventQuery`, `HourLeaf`, `NewAnchor` from `packages/mcp-server/src/greptime.ts`.
- `packages/mcp-server/src/token-inventory.ts` exports `TOKEN_CLASSES`, `TOKEN_INVENTORY`, `TOKEN_INVENTORY_JSON`, `TOKEN_INVENTORY_VERSION`, `tokenByName`, `inventoryCompleteness`, `assertInventoryComplete`, `UnregisteredTokensError`, `UnadmittedSurfaceError`, `isAdmittedSurface`, `tokenForSurface`, `tokenAgeDays`, `staleTokens`, `ROTATION_STEPS`, `planRotation`, `rotationAuditInput`, `rotationNotePayload`, `windowForPlan`, `acceptedRefs`, `isTokenAccepted`, `hasAuthGap`, `UnknownTokenClassError`, and related types.
- `packages/mcp-server/src/toolcall-verifier.ts` exports `MAX_TOOL_NAME`, `MAX_SKILL_ID`, `MAX_ARGUMENTS`, `MAX_ENVELOPE_BYTES`, `MAX_DEPTH`, `GENESIS_HASH`, `sha256Hex`, `isLabel`, `parseEnvelope`, `EnvelopeParseError`, `canonicaliseJson`, `hashOfValue`, `parseToolDescriptor`, `checkToolCall`, `parseSkillEntry`, `checkSkillArtefact`, `VerifierChainEntry`, `isChainEntry`, `ChainStoreError`, `VerifierChainStore`, `InMemoryVerifierChainStore`, `JsonlVerifierChainStore`, `recordVerifiedCall`, `verifyVerifierChain`, `recordCallReceipt`, and descriptor/chain types.
- `packages/mcp-server/src/train-run.ts` is an executable with commands `intake`, `build`, `cite`, `dry-run`; it exports no names in the shown source.
- `packages/mcp-server/src/trust-weight.ts` exports `trustWeightFromEnv`, `TRUST_FACTOR_MIN`, `TRUST_FACTOR_MAX`, `TRUST_RECORD_TTL_MS`, `recordsBySurface`, `trustFactor`, `applyTrust`, `SurfaceRecord`, `TrustBlock`.
- `packages/mcp-server/src/types.ts` exports the surface, event, memory, graph, retrieval, and RAG vocabularies and interfaces, including `SURFACES`, `SWARM_SURFACES`, `GUEST_SURFACES`, `EVENT_KINDS`, `MEMORY_KINDS`, `EventInput`, `SubstrateEvent`, `MemoryEntry`, `MemoryWriteRequest`, `MemoryWriteResult`, `GraphNode`, `GraphEdge`, `RAG_STATES`, `selectRetrievalBackend`, `canTransitionRagState`, `ragStateHash`.
- `packages/mcp-server/src/ui-cards.ts` exports `uiCardsFromEnv`, `loopHealthCard`, `steeringReceiptCard`; `packages/mcp-server/src/untrusted-content.ts` exports `DEFAULT_MAX_CHARS`, `wrapUntrusted`; `packages/mcp-server/src/vector-collections.ts` exports `VECTOR_SCHEMA_VERSION`, `BANK_PAYLOAD_INDEXES`, `sanitizeBank`, `collectionNameForBank`, `ensureBankCollections` and ensure-result types.

No external caller is shown for most exports; internal use shown includes `train-run.ts` invoking `LoopTrain`, `Substrate`, and `GreptimeClient`, and `timescale-ledger.ts` calling its own `ensureMode`.

## Contracts

`parseTandemOptions` clamps `hindsight_limit` to 1–10 and `budget_ms` to 50–10,000, falling back to defaults for non-finite input; `enabled` is true only for `true`, `"on"`, `"true"`, or `"1"` after trim/lowercase. `mergeTandem` clamps `cap` to 0–50, returns 0 items for non-finite `cap`, deduplicates by SHA-256 of normalized redacted content, gives LightRAG the surviving slot on a duplicate while adding the duplicate's reciprocal-rank credit, sorts by fused score then origin then `id`, caps content at 1,200 characters, marks Hindsight items `derived: true`, and preserves up to two items per origin when both origins are present and the cap allows.

`isTeachable` requires kind `fact` and a non-empty slug after `teachable:` on the normalized subject; `teachableEvent` emits kind `note` with payload `{action, memory_id, subject, content_sha256}` and no text field.

`TimescaleLedger.insertEvent` reprobes for `trace_id` when the cached mode lacks the column and the event carries one, retries once without the column after a failure when a forced reprobe shows it absent, and calls `recordIngest` after a successful insert. `queryEvents` throws on a `payloadPair` whose key fails `PAYLOAD_KEY_PATTERN` or whose value fails `isPayloadValue`. `hourLeaves` throws on non-finite ingest/event times, on conflicting stored hashes for one id, on a missing event row, and on a hash that is not 64 lowercase hex.

`tokenForSurface` throws `UnadmittedSurfaceError` for a surface not in `SURFACES`; `assertInventoryComplete` throws `UnregisteredTokensError` listing sorted unregistered names; `planRotation` throws `UnknownTokenClassError` for a class outside `TOKEN_CLASSES`. `acceptedRefs` returns the old ref before the window, both refs inside `[windowStartMs, windowEndMs)` except when identical, and the new ref at or after the end.

`parseEnvelope` throws `EnvelopeParseError` on oversize input, repeated keys, trailing data, bad escapes, unpaired surrogates, control characters in strings, non-finite numbers, zero-underflowing numbers, and nesting over `MAX_DEPTH`. `canonicaliseJson` throws on non-finite numbers, unsupported types, and nesting over `MAX_DEPTH`. `checkToolCall` returns refused verdicts in order `tool-mismatch`, `arguments-not-object`, `missing-argument`, `argument-kind`. `recordVerifiedCall` throws `ChainStoreError` rather than appending to a broken chain; `recordCallReceipt` returns `off` when wiring is absent or disabled, `failed` with the error constructor name on a store error, and `recorded` with the entry otherwise. `JsonlVerifierChainStore.list` throws `ChainStoreError` on an unparseable or misshapen line.

`wrapUntrusted` strips C0/C1/DEL control characters except tab, newline, carriage return, truncates to `maxChars` without leaving a lone high surrogate, appends `[truncated]` on truncation, replaces `<​` in `<​/untrusted-data` sequences, and attribute-escapes the source. `ensureBankCollections` deduplicates banks by collection name, reports `created`/`present`/`mismatch`/`unavailable` per bank, and continues past a failed `getCollection` or `createCollection` result. `applyTrust` keeps every hit, multiplies a scored hit's score by its author's factor in [0.75, 1], re-sorts only scored hits among their original slots, and adds a `trust` block only when the author is non-null.

`train-run.ts` exits 2 on usage errors, exits 1 when an emit fails after a write or when a `TrainError` is caught, and `dry-run` builds with `InMemoryTrainDriver` without constructing `Substrate`.

## Connections

`packages/mcp-server/src/tandem-recall.ts` imports `createHash` from `node:crypto` and `redact`/`redactValue` from `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/teachable.ts` imports `normalizeSubject` from `packages/mcp-server/src/memory-policy.ts` and types from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/timescale-ledger.ts` imports `SQL` from `bun` and constants/types from `packages/mcp-server/src/greptime.ts`. `packages/mcp-server/src/token-inventory.ts` imports `SURFACES` from `packages/mcp-server/src/types.ts` and the `AuditRecordInput` type from `@​substrate/audit`. `packages/mcp-server/src/toolcall-verifier.ts` imports `createHash` from `node:crypto` and filesystem functions from `node:fs`. `packages/mcp-server/src/train-run.ts` imports `loadConfig`, `GreptimeClient`, `LoopTrain`/`InMemoryTrainDriver`/`TrainError`, and `Substrate` from sibling modules. `packages/mcp-server/src/trust-weight.ts` and `packages/mcp-server/src/ui-cards.ts` import `envFlag` from `packages/mcp-server/src/env-flag.ts`. `packages/mcp-server/src/types.ts` imports `AdmissionRecord` from `packages/mcp-server/src/anda/write-admission.ts`. `packages/mcp-server/src/vector-collections.ts` imports `CollectionSpec`/`QdrantPlane` types from `packages/mcp-server/src/planes/qdrant.ts`.

## Review notes

Check any change to `mergeTandem` for ordering determinism independent of input order, for the duplicate-credit transfer to the surviving LightRAG item, for the Hindsight URL lookup against LightRAG URLs, and for content redaction occurring before digest and slicing. Check `parseTandemOptions` string handling for `enabled` and numeric strings against the clamp bounds.

Check `SURFACES` edits in `packages/mcp-server/src/types.ts` against the derived surface token entries in `packages/mcp-server/src/token-inventory.ts`, and check that new inventory rows carry only name, class, scope, holder, location, and `issuedAtMs`. Check rotation changes for the inclusive start and exclusive end in `acceptedRefs` and for audit args remaining name-only fields.

Check verifier changes for `__proto__` handling via `setMember`, for key sorting in `canonicaliseJson`, for the nine-field hash input in `entryHashOf`, and for per-path versus per-instance serialization in `recordVerifiedCall` and `JsonlVerifierChainStore.append`. Check `TimescaleLedger` changes for the cached 30-second mode probe, the forced reprobe paths, and the extra `clock()` call in `recordIngest`.

Check `train-run.ts` argument parsing, which consumes a value after every flag including an unknown one before rejecting it, and the `records_emitted` arithmetic using `emitted.length - emitFailures.length`. Check `ui-cards.ts` escaping in `singleLine`, `plainText`, `codeSpan`, and `safeTime`, and `untrusted-content.ts` truncation before tag neutralization.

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

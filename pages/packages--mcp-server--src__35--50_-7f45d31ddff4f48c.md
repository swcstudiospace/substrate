<!-- openwiki:v1 {"module":"packages/mcp-server/src (35/50)","sourcesHash":"5144ec36100bba17be6c77f0112b8b52156c81761debc87d12b8b913c5fd21d6","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/memory-banks.ts","packages/mcp-server/src/memory-class.ts","packages/mcp-server/src/memory-classify.ts","packages/mcp-server/src/memory-contradiction.ts","packages/mcp-server/src/memory-digest.test-support.ts","packages/mcp-server/src/memory-digest.ts","packages/mcp-server/src/memory-forget-plane.ts","packages/mcp-server/src/memory-forget.ts","packages/mcp-server/src/memory-graph.ts","packages/mcp-server/src/memory-health-port.ts","packages/mcp-server/src/memory-health.ts","packages/mcp-server/src/memory-lineage.ts","packages/mcp-server/src/memory-linkage-audit.ts","packages/mcp-server/src/memory-policy.ts","packages/mcp-server/src/memory-provenance.ts","packages/mcp-server/src/memory-push.ts"]} -->
# packages/mcp-server/src (35/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements governed memory operations in `packages/mcp-server/src`, including bank topology, classification, quarantine, contradiction, digest, forgetting, health, lineage, provenance, policy, and push selection.

## Interface

`packages/mcp-server/src/memory-banks.ts` exports `parseBankName`, `mayFollowEdges`, `operatorOnlyBanks`, `selectNeighbours`, `linkBanks`, and `listTopology`, plus `MemoryBankStore`, `MemoryBank`, `MemoryBankEdge`, `BankPolicy`, and `BankCaller` types. `packages/mcp-server/src/memory-class.ts` exports `classByKind`, `classByText`, `classifyMemory`, `classTag`, `parseRetainClassMode`, and `ClassTally`; `packages/mcp-server/src/memory-classify.ts` exports `classify` and `passesLuhn`. `packages/mcp-server/src/memory-contradiction.ts` exports `parseContradictionMode`, `normalizeAssertion`, `assertionKey`, `detectContradictions`, `supersessionText`, `withContradictionMarks`, and `runContradictionPass`. `packages/mcp-server/src/memory-digest.ts` exports `parseSubscription`, `parseSubscriptionSeed`, `DigestBoard`, `matchesSubscription`, `digestSince`, and `selectDigest`; `packages/mcp-server/src/memory-digest.test-support.ts` exports `DEFAULT_ROW` and `entry`. `packages/mcp-server/src/memory-forget.ts` exports `parseForgetRequest`, `forgetEntries`, `selectForRollback`, `buildForgetEvent`, `parseForgetPayload`, `forgetMarker`, `isForgetMarker`, and `ForgetError`; `packages/mcp-server/src/memory-forget-plane.ts` exports `planeDeleteFor`, `forgetDocumentId`, and `ForgetUnavailableError`. `packages/mcp-server/src/memory-graph.ts` exports `reduceEvent`, `graphLinks`, and `causalChain`. `packages/mcp-server/src/memory-health.ts` exports `scoreBank`, `validateHealthInputs`, `readHealthInputs`, and `memoryHealthScorecard`; `packages/mcp-server/src/memory-health-port.ts` exports `writerOfBank` and `indexHealthPort`. `packages/mcp-server/src/memory-lineage.ts` exports `buildLineage`; `packages/mcp-server/src/memory-linkage-audit.ts` exports `summarizeLinkage`, `scopeLinkageRows`, and `LINKAGE_AUDIT_SQL`. `packages/mcp-server/src/memory-policy.ts` exports `parseScope`, `grantFor`, `allowedForWriter`, `parseGrants`, `conflictPlan`, `resolveTrust`, `resolveActor`, `memoryExpiry`, `grantedToCaller`, and `visibleToCaller`. `packages/mcp-server/src/memory-provenance.ts` exports `memoryProvenance`; `packages/mcp-server/src/memory-push.ts` exports `memoryPushFromEnv`, `pushQuery`, `focusHash`, `selectPush`, and `MemoryPushCache`.

## Contracts

`packages/mcp-server/src/memory-banks.ts` refuses topology writes when mode is `off`, the writer is `guest-*`, or no write grant applies; it rejects self-links, weights outside `0..1` including `NaN`, unknown readers, reader lists over `64`, ungranted repo banks, and non-owner `from_bank`, `to_readers`, or `mission` changes. Neighbour selection is one hop, excludes base banks, requires reader `*` or the surface, applies repository grants when present, sorts by descending weight then names, and caps results at `MAX_NEIGHBOUR_BANKS`; stores cap outgoing edges at `MAX_EDGES_PER_BANK` through `writeMemoryBankLink` returning `false`. `packages/mcp-server/src/memory-classify.ts` checks secret first by comparing `redact(text)` with `text`, then email, phone, SSN, Luhn-checked card, and IBAN as `pii`, then speculative wording only for `decision` and `fact`. `packages/mcp-server/src/memory-contradiction.ts` groups by scope, kind, and normalized subject, lets the newest by `created` then `id` win, and emits one pair per differing older row. `packages/mcp-server/src/memory-forget.ts` validates strict request and payload shapes, caps distinct entries at `200`, derives `fg_` ids from sorted ids and context, marks before plane deletion, never overwrites existing `superseded_by` via the injected `markForgotten` contract, and reports plane or ledger failures in the report instead of throwing after marking. `packages/mcp-server/src/memory-health.ts` returns `null` rates for zero denominators and `no-data` for empty banks; `readHealthInputs` converts timeout, rejection, and invalid readings to `unavailable`. `packages/mcp-server/src/memory-lineage.ts` and `packages/mcp-server/src/memory-provenance.ts` bound supersession walks, detect cycles, report missing links as `dangling`, and lineage never throws from reader failures. `packages/mcp-server/src/memory-policy.ts` denies unknown writers under wildcard grants, requires review for `global`, uses `versioned` for subjectful decisions, `lww` for subjectful todos, and otherwise `append`.

## Connections

`packages/mcp-server/src/memory-banks.ts` depends on `allowedForWriter` and `DEFAULT_GRANTS` from `packages/mcp-server/src/memory-policy.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/memory-forget-plane.ts` depends on `retainDocumentId`, `bankForSurface`, and `deleteDocument` from the Hindsight plane modules. `packages/mcp-server/src/memory-contradiction.ts` depends on `spaceForSurface` and nexus types from `packages/mcp-server/src/anda/port.ts`. `packages/mcp-server/src/memory-health.ts` depends on `withDeadline` and `envFlag`; `packages/mcp-server/src/memory-provenance.ts` depends on `memory-record.ts` and `memory-verify.ts`; `packages/mcp-server/src/memory-push.ts` depends on `DerivedMemoryHit` and `STEERING_AGENT_HAZARD_RE`.

## Review notes

Check changes to caps, sorting, deduplication, guest handling, wildcard surfaces, operator and fan-out ownership, repository-grant predicates, and mode parsing. Verify forget changes preserve mark-first ordering, re-read classification after a missed mark, payload byte limits, and idempotent retry behaviour. Check classifier regex changes against email, phone, card, IBAN, and speculative-order cases. Verify health, lineage, provenance, digest, and push changes keep bounded reads, explicit unavailable or skipped states, and no entry text in provenance hops.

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

- `packages/mcp-server/src/memory-banks.ts`
- `packages/mcp-server/src/memory-class.ts`
- `packages/mcp-server/src/memory-classify.ts`
- `packages/mcp-server/src/memory-contradiction.ts`
- `packages/mcp-server/src/memory-digest.test-support.ts`
- `packages/mcp-server/src/memory-digest.ts`
- `packages/mcp-server/src/memory-forget-plane.ts`
- `packages/mcp-server/src/memory-forget.ts`
- `packages/mcp-server/src/memory-graph.ts`
- `packages/mcp-server/src/memory-health-port.ts`
- `packages/mcp-server/src/memory-health.ts`
- `packages/mcp-server/src/memory-lineage.ts`
- `packages/mcp-server/src/memory-linkage-audit.ts`
- `packages/mcp-server/src/memory-policy.ts`
- `packages/mcp-server/src/memory-provenance.ts`
- `packages/mcp-server/src/memory-push.ts`

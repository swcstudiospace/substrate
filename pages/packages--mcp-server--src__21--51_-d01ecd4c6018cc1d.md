<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/51)","sourcesHash":"11d3f7a3b399694d6ccdb4cf0b468e128e68460bf1eb5360f1e46cc1628bc157","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/greptime.ts","packages/mcp-server/src/guest-mcp.ts","packages/mcp-server/src/guest-tenants.ts","packages/mcp-server/src/handoff.ts","packages/mcp-server/src/hindsight-bank-tree-run.ts","packages/mcp-server/src/hindsight-canary-run.ts"]} -->
# packages/mcp-server/src (21/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides the GreptimeDB ledger client, guest-tenant confinement, signed handoffs, and operator-run Hindsight provisioning and canary checks.

### Interface

- `packages/mcp-server/src/greptime.ts` (part 2 only): ledger reads and writes including `findByIdempotencyKey`, `lastHash`, `queryEvents`, `cursorPosition`, `latestPosition`, `recentIngestLag`, `eventIdsAfter`, `eventsByIds`, `readEvents`, `readRecentEvents`, `hasEvent`, `eventsMentioning`, `hourLeaves`, anchor accessors for `anchors`, `anchors_evm`, `anchors_zk`, and `anchors_soon`, Anda decision/recall/sleep/write-journal rows, graph-chain leaves, ingest lookups, `recentForRepo`, `commitEventsNaming`, `ping`, `writeProbe`, `probeWritable`, `capacity`, `anchorCoverage`, `firstEventMs`, `distinctLiveDays`, `exportWindow`, `recordMetricSamples`, and `readMetricHistory`. It also exports `METRIC_SAMPLES_TABLE`, `MetricWriteResult`, `MetricHistoryQuery`, `MetricHistoryPoint`, `MetricHistoryResult`, `MetricHistoryInputError`, and `MetricSamplesSchemaError`.
- `packages/mcp-server/src/guest-tenants.ts`: exports `GuestTenants`, `NO_GUEST_TENANTS`, `parseGuestTenants`, `guestGraphOwner`, `mayUseGraphRoom`, `GUEST_TOOLS`, `GuestReason`, `GuestRefusal`, `guestRefusal`, `guestRouteRefusal`, `guestMcpRefusal`, `guestRepo`, `GuestCall`, and `guestCall`.
- `packages/mcp-server/src/guest-mcp.ts`: exports `confineGuestTools(server, substrate, guests, surface)`, which mutates the MCP server registry in place.
- `packages/mcp-server/src/handoff.ts`: exports `HANDOFF_VERSION`, `HANDOFF_ALG`, packet and input types, `InvalidHandoffError`, `buildHandoff`, `signHandoff`, `verifyHandoff`, `handoffSummary`, `handoffGaps`, and `isStoredHandoff`.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts`: executable CLI; `plan` calls `planBankTree`, `apply` calls `applyBankTree`, and the process exit code reflects failures.
- `packages/mcp-server/src/hindsight-canary-run.ts`: exports `CANARY_USAGE`, `CanaryUsageError`, `parseCanaryArgs`, `DEFAULT_CANARY_LIMITS`, `realCanaryDeps`, `runCanary`, and related types; its main guard parses arguments, runs the canary, and exits with the outcome code.

### Contracts

- In `packages/mcp-server/src/greptime.ts`, `findByIdempotencyKey` rejects malformed keys, validates returned `id`/`hash`, keyset-pages by `id`, returns `null` only after a short page, and throws after the bounded full-page search or on an unpageable last id. `lastHash` serves `chainTips` cache hits, falls back from a bounded recent read to a full session read, and throws when the read reaches `MAX_SESSION_ROWS`. `queryEvents` builds filters only from named columns, excludes `payload` unless `includePayload` is set, validates `payloadPair`, and applies `(ts, id)` ordering with `queryLimit`. `hourLeaves` requires confirmed `append_mode`, uses first ingest records, and throws for missing event rows, duplicate differing hashes, non-finite times, or non-hex hashes. `recordMetricSamples` validates rows, caps batches, returns drop counts instead of throwing; `readMetricHistory` throws `MetricHistoryInputError` for unknown series, invalid TTL, non-finite windows, or empty windows, and returns empty points only for a missing-table `GreptimeError`.
- In `packages/mcp-server/src/guest-tenants.ts`, `parseGuestTenants` rejects malformed entries, duplicate tenants or surfaces, unknown tenants in shared graphs, invalid graph ids, and invalid retired seats; retired seats are removed from `tenantOf`. `guestMcpRefusal` refuses the whole batch when any message is refused. `guestCall` strips undefined arguments, rejects extra keys for confined tools, forces the tenant repo and `agent:<​surface>` memory scope, prefixes guest session ids, and rejects guest payloads containing an `action` key at any depth.
- In `packages/mcp-server/src/guest-mcp.ts`, tools are removed when the surface has no tenant or the name is not in `GUEST_TOOLS`; allowed `memory_search` and `memory_recall` are routed to `substrate.guestMemorySearch`/`guestMemoryRecall`, not the original handler.
- In `packages/mcp-server/src/handoff.ts`, `buildHandoff` throws `InvalidHandoffError` for a missing goal, missing party surfaces, or invalid `ts`; fields are passed through `line`/`lines` caps and `fitPacket` enforces `MAX_PACKET_BYTES`, recording drops in `truncated`. `signHandoff` returns an unsigned copy when no signer is given. `verifyHandoff` distinguishes unsigned, unknown algorithm, unknown key, no configured keys, malformed, and bad-signature results, using `timingSafeEqual` after a length check. `isStoredHandoff` checks stored shape and separate packet/signature byte budgets without judging signature validity.
- In `packages/mcp-server/src/hindsight-canary-run.ts`, `parseCanaryArgs` accepts only the three named flags, once each. `runCanary` returns code `2` for missing confirmation or configuration, `3` when health/version marks the candidate unreachable, `1` for any failed check, otherwise `0`; the bank is deleted only when this run attempted and still owns it.

### Connections

- `packages/mcp-server/src/greptime.ts` depends on its own `sql`, `q`, `probeDialect`, `cellWhere`, `ensureIngestAppendMode`, configuration, clock, breaker-related errors, and helper functions and constants not shown in this part. It reads and writes Greptime tables including `agent_events`, `event_ingest`, `anchors`, `anchors_evm`, `anchors_zk`, `anchors_soon`, `anda_decision_links`, `anda_recall_runs`, `anda_sleep_runs`, `anda_write_journal`, `graph_chain_leaves`, `substrate_health`, `information_schema` tables, and `metric_samples`.
- `packages/mcp-server/src/guest-mcp.ts` depends on `@​modelcontextprotocol/sdk/server/mcp.js` types, `GUEST_TOOLS`/`guestCall`/`guestRefusal` from `packages/mcp-server/src/guest-tenants.ts`, `Substrate` from `packages/mcp-server/src/service.ts`, and `GuestSurface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/guest-tenants.ts` depends on graph/surface definitions from `packages/mcp-server/src/types.ts` and `isTeachable` from `packages/mcp-server/src/teachable.ts`.
- `packages/mcp-server/src/handoff.ts` depends on Node `crypto`, `canonicalJson` from `packages/mcp-server/src/event.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `Surface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/hindsight-bank-tree-run.ts` depends on `planBankTree`/`applyBankTree`, `IndexStore`, `parseBankName`, Hindsight environment helpers, and `redact`.
- `packages/mcp-server/src/hindsight-canary-run.ts` depends on Hindsight client functions from `packages/mcp-server/src/planes/hindsight.ts` and `DEFAULT_RECALL_BUDGET_MS` from `packages/mcp-server/src/memory-recall.ts`.

### Review notes

- Check every new SQL path in `packages/mcp-server/src/greptime.ts` for quoted values via `q`, bounded limits, stable `(ts, id)` or `(ingested_at, event_id)` ordering, and throw-versus-null behaviour on unreadable rows.
- Check idempotency, chain-tip, export, and hour-leaf changes against duplicate rows, retries sharing an event id, same-millisecond ties, and full-page boundaries.
- Check guest changes for default-deny coverage: new tools, routes, JSON-RPC methods, argument names, graph ownership, shared graphs, and retired seats must not widen access by omission.
- Check `packages/mcp-server/src/guest-mcp.ts` for registry timing: it assumes all tools are already registered and accesses the SDK's `_registeredTools`.
- Check handoff changes for redaction stability before signing, field caps, `fitPacket` loss order, legacy packets without newer fields, and signature verification over the exact stored shape.
- Check Hindsight scripts for secret redaction, candidate-only operation, cleanup ownership, deadline handling, and exit-code mapping.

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

- `packages/mcp-server/src/greptime.ts`
- `packages/mcp-server/src/guest-mcp.ts`
- `packages/mcp-server/src/guest-tenants.ts`
- `packages/mcp-server/src/handoff.ts`
- `packages/mcp-server/src/hindsight-bank-tree-run.ts`
- `packages/mcp-server/src/hindsight-canary-run.ts`

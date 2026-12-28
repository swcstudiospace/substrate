<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/49)","sourcesHash":"2983107c43add8e492ff0f1735c7756a9fe4df6d15408713b9b7a4d5b5f8a9f7","sourceSha":"ce04ef39de129ea524fffe4e66d2511cd31bbb80","sources":["packages/mcp-server/src/server.ts","packages/mcp-server/src/session-context.ts","packages/mcp-server/src/session-events.ts","packages/mcp-server/src/session-registry.ts"]} -->
# packages/mcp-server/src (45/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` exposes substrate state and actions over REST and stateless MCP, and assembles bounded session, checkpoint, and live-session views from ledger and index data.

## Interface

- `packages/mcp-server/src/server.ts`: HTTP dispatch on `req.method`/`url.pathname` to `Substrate` methods. Routes include `POST /events` (continuation only), `POST /events/query`, `GET|POST /events/dead-letters[/replay]`, `GET /events/stream`, `POST /memory` and `/memory/recall`, `POST /handoff`, `GET /handoffs`, `POST /drift` and `/verify`, `POST /docs/search`, `/docs/ingest`, `/docs/lightrag/query`, `/docs/merge-trigger`, `/docs/feedback`, corpus plan/neardup/ingest/reconcile/status/reflect/gaps/root/proof/anchor, cross-repo fanout/status/compensate, insights, `GET /repo-scope/status`, `GET /rag/state`, skills propose/approve/list, steering sessions/directives/queue/acknowledge/wait, `GET /session/context`, and worktree report/claims/list. `POST /mcp` delegates to internal `handleMcp`, which creates a fresh MCP server and `StatelessHttpTransport` per request. `openEventStream` writes SSE frames via `ledgerEventFrame`; overridden `server.close` stops loggers/sweeper, closes steering waiters, and flushes counters.
- `packages/mcp-server/src/session-context.ts`: exports `SESSION_CONTEXT_LIMITS`, `SESSION_CONTEXT_MAX_BYTES` (24,000), `SESSION_CONTEXT_TEXT_MAX` (200), `SESSION_CONTEXT_BUDGET_MS` (2,000), `HANDOFF_READ_LIMIT`, `OPEN_GRAPHS_READ_LIMIT`, `SESSION_CONTEXT_DISABLED[_MESSAGE]`, source/digest types, `assembleSessionContext(request, sources, options)`, `parseSessionContextArgs(args)`, and `planningChangedCount(payload)`.
- `packages/mcp-server/src/session-events.ts`: exports action/trigger/outcome/refusal constants and types, `SessionEventError` (`rule`, `path`), `parseTranscriptRef`, `parseCheckpointPayload`, `parseRollbackPayload`, `parseRefusedPayload`, `parseSessionEventPayload(value, {stored})`, `assertPayloadWithinLedgerCap`, `newCheckpointId`/`newRollbackId(randomBytes)`, `checkpointIdempotencyKey`/`rollbackIdempotencyKey`, and `buildCheckpointEvent`/`buildRollbackEvent`/`buildRollbackRefusedEvent` returning `SessionEventDraft`.
- `packages/mcp-server/src/session-registry.ts`: exports row/entry/snapshot types, `REGISTRY_NODES_MAX`/`BINDINGS_MAX`/`WORKTREES_MAX` (1000/1000/500), `buildSessionRegistry(rows, nowMs, options)`, `detectSessionConflicts(entries)`, `registryTake`/`registryRelease` delegating to lease decisions, `SessionRegistry.current()`, `PgSessionRegistry.snapshot()`, `MemorySessionRegistry` (`seed`, `snapshot`, `reads`), and re-exports lease decisions plus `episodicIndex`/`EpisodicSession`.

## Contracts

- `packages/mcp-server/src/server.ts`: Many routes check `surface === null` → 401 and `!caller.isOperator` → 403 before reading the body or auditing (dead-letters, `/docs/ingest`, corpus routes, `/cross-repo/compensate`, `/skills/approve`, merge-trigger, proposals, worktree report). Writes and reads gate on `auditedRest` under MCP-matching names (`memory_write`, `coord_handoff`, `docs_ingest`, `corpus_ingest`, etc.). Object-only JSON bodies are enforced where checked; dead-letter `limit` must be an integer 1–1000 (400 otherwise). `POST /events` and `/handoff` return 202 if `stored`, else 503. Stream: `streams.acquire` failure → 429 with `retry-after`; cursor is trimmed to 128 chars from `Last-Event-ID` or `?cursor=`; missing Greptime → 503. `handleMcp` allows only POST (405), rejects declared `content-length > DOCS_MAX_BODY_BYTES` with 413 before reading, and refuses batches before audit/admission in guest, undeclared-scope, and budget checks. Top-level handler maps `ZodError`/`SyntaxError`/`InvalidEventError`/`InvalidHandoffError` → 400, `BodyTooLargeError` → 413, `LiveSessionBoundaryError`/`SteeringReadUnavailableError` to their payloads, otherwise 500 with `correlation_id`.
- `packages/mcp-server/src/session-context.ts`: `assembleSessionContext` never throws for a source: null, rejection, or shared-deadline miss yields an empty list plus a `notes` entry. Lists are capped per `SESSION_CONTEXT_LIMITS` and optional `limit` (clamped ≥1), sorted newest-first with id/source tie-breaks, redacted via `redact` and sliced (200 chars for summaries/goals), the caller's own `session_id` is excluded from presence/steering/ledger, `state:"stale"` presence and lapsed-lease claims are dropped, handoff graphs are claims' graphs plus sorted open graphs capped at 10, and `fitBytes` pops oldest items in order events, planning, handoffs, claims, sessions until ≤24,000 bytes, setting `truncated`.
- `packages/mcp-server/src/session-events.ts`: Every payload passes `gate`: plain JSON object, serialised ≤`LEDGER_PAYLOAD_MAX_BYTES` (16,000), recursive rejection of content-shaped keys (exact set plus `_(content|contents|body|text|bytes|diff|patch)` suffix). Strict required/optional key sets, `action` enum match, `ckpt_`/`rb_` + 26 chars, 64-hex hashes, 40/64-hex git ids, opaque ids (`[A-Za-z0-9._:-]+`, ≤128), no control characters, safe integers with minima (`seq ≥ 1`), and `prev_ckpt_id ≠ ckpt_id`. `parseTranscriptRef` requires `surface ∈ SURFACES` and at least one of `entry_id`/`turn_no`. Checkpoint/rollback drafts carry idempotency keys (`ckpt:<​s.|h.token>:<​seq>`, `rb:<​token>:<​rb_id>`); refusal drafts carry none. Stored payloads may drop a trailing `_ik` only with `stored:true`.
- `packages/mcp-server/src/session-registry.ts`: A session is live via an unclosed unexpired binding, a `leaseState === "held"` node, or a worktree seen within TTL; entries are deduplicated by `(session_id, worktree_path, graph_id, node_id)`, sorted by code units, and never include `lease_id`. `detectSessionConflicts` returns `(worktree_path, file)` pairs touched by ≥2 distinct sessions, sorted. `SessionRegistry.current` on store error returns the last snapshot (or empty) with `degraded:true`.

## Connections

- `packages/mcp-server/src/server.ts` depends on `Substrate` (emit/query/memory/handoff/docs/corpus/cross-repo/skills/steering/worktree/scope methods), `GreptimeClient` (`cursorPosition`, `latestPosition`, `eventIdsAfter`, `eventsByIds`), `EventBus.subscribe`, `ragMachine` admission/transitions, `Observability`/`auditedRest`, config (`allowAnonymous`, `vmGuest`, `docsBackend`, `ragMachine`, steering/insight flags), and helpers for attribution, reserved actions, loop fanout, sync lag, and redaction. `StatelessHttpTransport` wraps `StreamableHTTPServerTransport` from the MCP SDK.
- `packages/mcp-server/src/session-context.ts` depends on `sharedDeadline` (`deadline.ts`), `normalizeIdentifier`/`scopeRepoId` (`event.ts`), `SESSION_ID_RE` (`planning/presence.ts`), and `redact`.
- `packages/mcp-server/src/session-events.ts` depends on `node:crypto` `createHash`, `IDEMPOTENCY_KEY_PATTERN` (`event.ts`), and `SURFACES`/`EventInput`/`EventKind`/`Surface` (`types.ts`); it performs no I/O, clock, or service calls itself.
- `packages/mcp-server/src/session-registry.ts` depends on Bun `SQL`, `DEFAULT_WORKTREE_REGISTRY_TTL_S`, `decideClaim`/`decideRelease`/`leaseState` (`lease.ts`), `Surface`, and `episodicIndex` (`fabric/episodic.ts`); `PgSessionRegistry` runs three bounded SQL reads under an injected `RunUnderGate`.

## Review notes

- In `packages/mcp-server/src/server.ts`, check any new route for: surface/operator refusal ordering relative to body read and audit, audit name matching its MCP counterpart, body-shape validation before the service call, scoped-write/graph refusals, and status mapping (especially 202/503 on stored, 400 on caller input, 503 on ledger/plane). For `/events/stream`, check slot release on `close`, cursor resolution before headers, and backlog/idle handling in `openEventStream`.
- In `packages/mcp-server/src/session-context.ts`, check new sources or lists against per-list caps, byte-cap drop order, `truncated` propagation (count cap, byte cap, and pre-cut sources), redaction/length slicing, and own-session/stale filtering.
- In `packages/mcp-server/src/session-events.ts`, check new payload fields against the strict key allowlists, content-key rejection at all depths, pattern/length bounds, and whether an idempotency key should exist.
- In `packages/mcp-server/src/session-registry.ts`, check SQL column selection stays bounded and `lease_id`-free, liveness predicates match binding/lease/worktree readers, and sort/dedup keys remain deterministic.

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

- `packages/mcp-server/src/server.ts`
- `packages/mcp-server/src/session-context.ts`
- `packages/mcp-server/src/session-events.ts`
- `packages/mcp-server/src/session-registry.ts`

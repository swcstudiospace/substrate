<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (3/4)","sourcesHash":"d8eebfe1684be4a0de67124c389b81389908ffebd31028342fcbb13686bd48c6","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/planning/session-state.ts","packages/mcp-server/src/planning/states.ts","packages/mcp-server/src/planning/steering-delivery.ts","packages/mcp-server/src/planning/steering-idempotency.ts","packages/mcp-server/src/planning/steering-injection.ts","packages/mcp-server/src/planning/steering-rest.ts","packages/mcp-server/src/planning/steering-sessions-store.ts","packages/mcp-server/src/planning/steering-store.ts","packages/mcp-server/src/planning/steering-subscriptions.ts"]} -->
# packages/mcp-server/src/planning (3/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements live steering for planning sessions, covering queued directives, acknowledgements, session-state movement, session views, event-driven injection, REST projection, subscriptions, and durable audit and session stores.

## Interface

- `packages/mcp-server/src/planning/session-state.ts` exports `STEERING_ACKNOWLEDGE_VIA`, `STEERING_SESSION_ENDED_ACTION`, `steeringSessionEvent`, `LiveSessionStatePortDeps`, and `LiveSessionStatePort`, which implements `SessionStatePort.applyTransition` for `operator-ack` operations.
- `packages/mcp-server/src/planning/states.ts` exports `SESSION_STATES`, `SessionState`, `SessionClassification`, `SessionViewInput`, `SessionViewState`, and pure `deriveSessionState`.
- `packages/mcp-server/src/planning/steering-delivery.ts` exports `steeringNoticeFor`, `sessionStateForAcknowledgement`, `steeringQueuedEvent`, `SteeringHintAnnouncer`, `SteeringExpirySweeper`, notice limits and framing, `SESSION_STATE_NAMES`, and the `SessionStatePort`, transition-result, checkpoint-hint, and acknowledgement-reply types.
- `packages/mcp-server/src/planning/steering-idempotency.ts` exports `keyedDirectiveId`, `queueFingerprint`, `acknowledgeFingerprint`, their field types, `STEERING_IDEMPOTENCY_MAX_ENTRIES`, and `SteeringIdempotency` with `serialize`, `recall`, and `remember`.
- `packages/mcp-server/src/planning/steering-injection.ts` exports `STEERING_INJECTION_SURFACE`, `injectionKey`, body and attempt limits, `INJECTION_ALLOWED_ACTIONS`, result and failure types, `SteeringInjectorDeps`, `SteeringInjector`, and re-exports `STEERING_BODY_MAX`.
- `packages/mcp-server/src/planning/steering-rest.ts` exports query and body parsers (`parseSessionsQuery`, `parseDirectivesQuery`, `parseQueueBody`, `parseAcknowledgeBody`, `parseWaitQuery`), `restDirective`, `listRestDirectives`, `steeringUnavailable`, `SteeringReadUnavailableError`, `steeringHttpStatus`, `steeringRetryAfterS`, and related REST types and limits.
- `packages/mcp-server/src/planning/steering-sessions-store.ts` exports `steeringSessionWithoutSecrets`, live-session caller/access/snapshot/metadata/input/result types, `LiveSessionAuthority`, `EXPIRY_PASS_LIMIT`, and `bunLiveSessionAuthority`.
- `packages/mcp-server/src/planning/steering-store.ts` exports audit row and read-port types, `SteeringAuditSink`, `bunSteeringAuditSql`, `bunSteeringAuditReadSql`, `restoreSteeringInbox`, `restoreSteeringInboxPaged`, `parseOrderedEventId`, `steeringAuditTableEnabled`, audit errors, and restore limits, deadline, and stop reasons.
- `packages/mcp-server/src/planning/steering-subscriptions.ts` exports `SteeringSourceEvent`, `SteeringSubscription`, `matchesSubscription`, and in-memory `SteeringSubscriptions` with `subscribe`, `unsubscribe`, `get`, and `active`.

## Contracts

- `packages/mcp-server/src/planning/session-state.ts`: `applyTransition` returns `not-found` unless `sessionKey =[redacted] context.sessionId` and `operation === "operator-ack"`, returns `session-unavailable` when authority is null or an exception escapes, otherwise reads then transitions through authority; it emits `steeringSessionEvent` only when `previous` differs from the new state, and an emit failure does not change the returned success. `steeringSessionEvent` copies only `directive_id` when it is a string and `via` when it equals `STEERING_ACKNOWLEDGE_VIA`.
- `packages/mcp-server/src/planning/states.ts`: precedence is first-match `ERROR` → `LOADING` → `DEGRADED` → `EMPTY` → `STALE` → `SUCCESS`; blank error, disabled-capability, and write-failure strings are treated as absent; `unknown` sessions are not counted as stale.
- `packages/mcp-server/src/planning/steering-delivery.ts`: `steeringNoticeFor` returns null when no queued records exist, otherwise reports total `count` and at most three entries with non-negative `age_ms` and redacted bodies truncated to 200 characters. `sessionStateForAcknowledgement` maps only `pause`/`applied` to `PAUSED` and `redirect`/`applied` to `CONTEXT_REFRESH`; all other combinations return null. `SteeringHintAnnouncer` deduplicates by directive id in-process, removes the id after `not-stored` or emit failure, evicts the oldest id above 10,000, and reports failures through `report` or stderr. `SteeringExpirySweeper` requires a positive safe-integer interval, shares an in-flight pass, starts no pass after `stop`, and `pass` resolves null rather than rejecting on inbox failure.
- `packages/mcp-server/src/planning/steering-idempotency.ts`: `keyedDirectiveId` is `idem-` plus SHA-256 of `steering.queue.v1`, surface, and key; fingerprints hash canonical JSON with `v: 1` and command name. `serialize` chains runs per `surface\0key`, propagates the run's own result, and stores a non-rejecting lane promise. `recall` and `remember` use `structuredClone`; `remember` replaces an existing key and evicts oldest entries above the bound.
- `packages/mcp-server/src/planning/steering-injection.ts`: `maybeInject` buffers matching events per session, waits `orderHoldMs`, then drains inside a per-session lane ordered by `(occurredAtMs, seq, id)`. `precheck` filters when disabled, when the mapped action is not `annotate` or `redirect`, when the summary matches the hazard regex or contains the injection surface, or when the per-minute rate is reached. Replay through an open inbox record or durable keyed row requires matching fingerprint, otherwise records `idempotency-conflict`; enqueue retries up to `maxAttempts`, `duplicate-directive` counts as injected duplicate, and terminal failures are stored for `retry` with the same key.
- `packages/mcp-server/src/planning/steering-rest.ts`: parsers reject unknown body fields by field name, reject non-object bodies, validate session and directive ids by regex, bound session `limit` to 1–100, clamp wait timeout to `maxMs` after requiring at least 1, and never interpolate submitted values into error strings. `restDirective` redacts body and sets `checkpoint_hint` only when `record.sessionMoved === true`.
- `packages/mcp-server/src/planning/steering-sessions-store.ts`: `bunLiveSessionAuthority` validates lease 1–86,400 seconds; `locked` selects `for update`, then reads `clock_timestamp()`, and returns `not-found` for unauthorized, closed, or expired rows. `transition` accepts only `owner-transition` and `operator-ack`, requires operator for the latter, requires matching repo and optional `previousState`, and renews the lease only for `owner-transition`. `issue` retries id/proof generation four times on collision.
- `packages/mcp-server/src/planning/steering-store.ts`: `SteeringAuditSink` writes audit row plus ordered event through one `insertAbsent` call; a present key with equal `payloadSha256` is `inserted: false`, a different payload is `SteeringAuditConflictError`. Payload hashing omits null `reason`, `deliverySequence`, and idempotency fields. Reads validate limit 1–5,000 and session id; `restoreSteeringInboxPaged` validates `maxPages` and `deadlineMs`, loads entries only after all page reads complete, and reports `page-cap`, `read-failed`, or `no-cursor` stops.

## Connections

These files depend on `../event.ts` for `steeringSessionPayload`, `nextSteeringSession`, `scopeRepoId`, canonical JSON and hashing helpers, `../types.ts` for `EventInput`, `Surface`, and `SURFACES`, and `../redact.ts` for body and free-text redaction. Within the module they use `steering.ts` inbox and directive types, `steering-tools.ts` schemas and write results, `presence.ts` session-id validation, `observer.ts` timer types, `steering-sessions-store.ts` live access types, `steering-store.ts` durable replies, and `steering-subscriptions.ts` matching. `bunLiveSessionAuthority`, `bunSteeringAuditSql`, and `bunSteeringAuditReadSql` take an injected Bun `SQL` handle; `SteeringInjector` takes inbox, subscriptions, clock, and optional durable, lane, sleep, backoff, and rate settings.

## Review notes

Check that new payload fields are not spread into `steeringSessionEvent`, that acknowledgement state mapping stays exhaustive only for `pause` and `redirect`, that fingerprint field changes preserve replay compatibility, and that announcer, idempotency, and injector eviction preserves duplicate detection after restart. Check authorization changes against operator operations, proof comparison, closed/expired handling, and lease renewal. Check audit changes for atomic audit-plus-event writes, hash stability for rows written before nullable columns existed, code-point parsing in `parseOrderedEventId`, and restore behaviour on deadline, page failure, and missing cursor.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/docs/ingest-all.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/docs-allmarkdown.ts`
- `packages/mcp-server/src/docs-datasets.ts`
- `packages/mcp-server/src/docs-index/repo-datasets.ts`
- `packages/mcp-server/src/docs-migrate.ts`
- `packages/mcp-server/src/docs-search.ts`
- `packages/mcp-server/src/index-store.ts`
- `packages/mcp-server/src/index.ts`
- `packages/mcp-server/src/live-session-consumer.test-support.ts`
- `packages/mcp-server/src/loop-gsd-feed.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/memory-push.ts`
- `packages/mcp-server/src/metrics-history.ts`
- `packages/mcp-server/src/room-wake.ts`
- `packages/mcp-server/src/server.ts`
- `packages/mcp-server/src/session-context.ts`
- `packages/mcp-server/src/session-snapshot.ts`
- `packages/mcp-server/src/steering-messaging.ts`
- `packages/mcp-server/src/steering-phase.ts`

## Files

- `packages/mcp-server/src/planning/session-state.ts`
- `packages/mcp-server/src/planning/states.ts`
- `packages/mcp-server/src/planning/steering-delivery.ts`
- `packages/mcp-server/src/planning/steering-idempotency.ts`
- `packages/mcp-server/src/planning/steering-injection.ts`
- `packages/mcp-server/src/planning/steering-rest.ts`
- `packages/mcp-server/src/planning/steering-sessions-store.ts`
- `packages/mcp-server/src/planning/steering-store.ts`
- `packages/mcp-server/src/planning/steering-subscriptions.ts`

<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (3/4)","sourcesHash":"20df5eb52c0d98f7e5842213d85c25631a088758fab0e4b395c8d219c625fb6e","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/planning/session-state.ts","packages/mcp-server/src/planning/states.ts","packages/mcp-server/src/planning/steering-delivery.ts","packages/mcp-server/src/planning/steering-idempotency.ts","packages/mcp-server/src/planning/steering-injection.ts","packages/mcp-server/src/planning/steering-rest.ts","packages/mcp-server/src/planning/steering-sessions-store.ts","packages/mcp-server/src/planning/steering-store.ts","packages/mcp-server/src/planning/steering-subscriptions.ts"]} -->
# packages/mcp-server/src/planning (3/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements live steering for planning sessions: session-state views, directive delivery and acknowledgement, durable audit and session storage, idempotency, event-driven injection, and the pure REST helpers.

## Interface

- `packages/mcp-server/src/planning/states.ts` exports `SESSION_STATES`, `SessionState`, `SessionClassification`, `SessionViewInput`, `SessionViewState`, and `deriveSessionState(input)`, a pure function returning one state and non-blank text.
- `packages/mcp-server/src/planning/session-state.ts` exports `STEERING_ACKNOWLEDGE_VIA`, `STEERING_SESSION_ENDED_ACTION`, `steeringSessionEvent(surface, session, previous, extra)`, `LiveSessionStatePortDeps`, and `LiveSessionStatePort.applyTransition(sessionKey, target, context)`.
- `packages/mcp-server/src/planning/steering-delivery.ts` exports `steeringNoticeFor(inbox, sessionId, nowMs)`, `sessionStateForAcknowledgement(ack)`, `SESSION_STATE_NAMES`, `SessionStatePort`, `SteeringHintAnnouncer.announce(directive)`, `SteeringExpirySweeper.start/stop/idle/pass()`, and the notice, outcome, and event constants.
- `packages/mcp-server/src/planning/steering-idempotency.ts` exports `keyedDirectiveId(surface, key)`, `queueFingerprint(fields)`, `acknowledgeFingerprint(fields)`, and `SteeringIdempotency.serialize/recall/remember(surface, key, ...)`.
- `packages/mcp-server/src/planning/steering-injection.ts` exports `injectionKey(eventId, sessionId)`, `SteeringInjector.maybeInject/retry/revertInjection/failuresFor/failureCountFor/setEnabled`, and injection limits and allowlists.
- `packages/mcp-server/src/planning/steering-subscriptions.ts` exports `matchesSubscription(sub, event)`, `SteeringSubscriptions.subscribe/unsubscribe/get/active`, `SteeringSubscription`, and `SteeringSourceEvent`.
- `packages/mcp-server/src/planning/steering-rest.ts` exports query and body parsers (`parseSessionsQuery`, `parseDirectivesQuery`, `parseQueueBody`, `parseAcknowledgeBody`, `parseWaitQuery`), `restDirective`, `listRestDirectives`, `steeringUnavailable`, `steeringHttpStatus`, and `steeringRetryAfterS`.
- `packages/mcp-server/src/planning/steering-sessions-store.ts` exports `steeringSessionWithoutSecrets(session)`, `bunLiveSessionAuthority(sql, options)`, `LiveSessionAuthority` operations `issue/read/transition/heartbeat/close/listVisible/listMetadata`, and related snapshot, metadata, and failure types.
- `packages/mcp-server/src/planning/steering-store.ts` exports `SteeringAuditSink`, `bunSteeringAuditSql(sql)`, `bunSteeringAuditReadSql(sql)`, `restoreSteeringInbox`, `restoreSteeringInboxPaged`, `parseOrderedEventId`, audit error types, and read and restore limits.

## Contracts

- `deriveSessionState` applies first-match precedence `ERROR`, `LOADING`, `DEGRADED`, `EMPTY`, `STALE`, `SUCCESS`; blank error and write-failure strings are ignored, blank disabled-capability names are ignored, and `unknown` sessions count toward the `SUCCESS` text but never toward `STALE`.
- `LiveSessionStatePort.applyTransition` returns `not-found` unless `sessionKey` equals `context.sessionId` and `operation` is `operator-ack`, returns `session-unavailable` for a null authority or a thrown authority error, otherwise returns the authority error code, and emits an event only when the state changed; an emit failure is swallowed.
- `sessionStateForAcknowledgement` maps only `pause` plus `applied` to `PAUSED` and `redirect` plus `applied` to `CONTEXT_REFRESH`; other combinations return `null`.
- `SteeringHintAnnouncer` remembers each directive id before emitting, deletes it on `not-stored` or failure so a later call can retry, bounds memory at `ANNOUNCED_MAX`, and never throws.
- `SteeringExpirySweeper` throws `RangeError` for a non-positive-integer `intervalMs`, runs at most one pass at a time, returns `null` after `stop`, never restarts after stopping, and converts pass failures to a reported line and a `null` result.
- `SteeringIdempotency` validates `maxEntries`, serializes runs per surface-and-key lane without letting a failed run reject the lane, returns clones from `recall`, stores clones in `remember`, and evicts oldest replies past the bound.
- `SteeringInjector.maybeInject` filters when disabled or unmatched, buffers per session, drains in `(occurredAtMs, seq, id)` order through the per-session lane, and returns `injected`, `filtered`, or `failed-visible` results without throwing; `attempt` replays an open or durable keyed row only when fingerprints match, otherwise records `idempotency-conflict`.
- Injector prechecks filter disallowed actions, summaries matching `INJECTION_HAZARD_RE`, summaries containing `STEERING_INJECTION_SURFACE`, and per-session rate excess; bodies are redacted and truncated to `STEERING_INJECTION_BODY_MAX`.
- REST parsers reject non-object bodies, unknown fields, malformed session, directive, cursor, and limit values, and invalid enum values; `parseWaitQuery` clamps an over-ceiling timeout to `maxMs` instead of rejecting it.
- `bunLiveSessionAuthority` rejects invalid leases, surfaces, states, and repo ids as `session-unavailable` or `not-found`; `transition` accepts only `owner-transition` or operator `operator-ack`, checks repo and optional previous state, and maps state-machine refusal to `invalid-transition`.
- `SteeringAuditSink` throws `TypeError` without an atomic `insertAbsent`, treats a same-key different-hash write as `SteeringAuditConflictError`, returns driver failures as `SteeringAuditError`, validates read limits and cursors, and restores pages by keyset cursor under one deadline.

## Connections

- `packages/mcp-server/src/planning/session-state.ts` depends on `steeringSessionPayload` and session types from `../event.ts`, `EventInput` and `Surface` from `../types.ts`, and the port and authority types from sibling planning modules.
- `packages/mcp-server/src/planning/steering-delivery.ts` depends on `redact` from `../redact.ts`, inbox types from `steering.ts`, timer types from `observer.ts`, and write-result types from `steering-tools.ts`.
- `packages/mcp-server/src/planning/steering-idempotency.ts` depends on `canonicalJson` and `sha256Hex` from `../event.ts`; `packages/mcp-server/src/planning/steering-injection.ts` depends on that module, `steering.ts`, `steering-store.ts`, and `steering-subscriptions.ts`.
- `packages/mcp-server/src/planning/steering-rest.ts` depends on `scopeRepoId`, `redact`, `SESSION_ID_RE`, inbox ordering from `steering.ts`, and tool schemas and wiring from `steering-tools.ts`.
- `packages/mcp-server/src/planning/steering-sessions-store.ts` and `packages/mcp-server/src/planning/steering-store.ts` depend on Bun `SQL`, Node `crypto`, shared redaction and event helpers, and Postgres tables including `live_session_bindings`, `planning_steering_audit`, `planning_steering_movements`, and `ordered_event_log`.

## Review notes

- Check that any new session state, directive action, outcome, or refusal reason is handled in `sessionStateForAcknowledgement`, `SESSION_STATE_NAMES`, the authority transition path, REST status mapping, and stored-outcome parsing.
- Check redaction and truncation at every new body, summary, steering text, or planning-hash path, including fingerprint inputs and failure messages.
- Check idempotency changes against open-row replay, durable keyed replay, fingerprint construction, lane keying, and eviction behaviour.
- Check injector changes for subscription matching, loop filtering, ordering, rate-window updates, duplicate handling, and terminal-failure recording.
- Check SQL changes for locked-row revalidation, expiry and close clearing of free text, cursor ordering, atomic audit-plus-event insertion, and the `-1` event-sequence sentinel.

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

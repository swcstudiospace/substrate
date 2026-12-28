<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (3/4)","sourcesHash":"8774d608febc4ea0e5d40cd03170a4e78f9262f187ab3b567d1caa186a865118","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/planning/session-state.ts","packages/mcp-server/src/planning/states.ts","packages/mcp-server/src/planning/steering-delivery.ts","packages/mcp-server/src/planning/steering-idempotency.ts","packages/mcp-server/src/planning/steering-injection.ts","packages/mcp-server/src/planning/steering-rest.ts","packages/mcp-server/src/planning/steering-sessions-store.ts","packages/mcp-server/src/planning/steering-store.ts","packages/mcp-server/src/planning/steering-subscriptions.ts"]} -->
# packages/mcp-server/src/planning (3/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part implements live steering session state, directive delivery and injection, and their durable session and audit stores.

## Interface

- `packages/mcp-server/src/planning/session-state.ts` exports `STEERING_ACKNOWLEDGE_VIA`, `STEERING_SESSION_ENDED_ACTION`, `steeringSessionEvent`, and `LiveSessionStatePort` implementing `SessionStatePort.applyTransition`; only its own method calls `steeringSessionEvent`.
- `packages/mcp-server/src/planning/states.ts` exports `SESSION_STATES`, `SessionState`, `SessionClassification`, `SessionViewInput`, `SessionViewState`, and pure `deriveSessionState(input)`.
- `packages/mcp-server/src/planning/steering-delivery.ts` exports `STEERING_NOTICE_MAX_ENTRIES`, `STEERING_NOTICE_BODY_MAX`, `STEERING_NOTICE_FRAMING`, `steeringNoticeFor`, `SESSION_STATE_NAMES`, `sessionStateForAcknowledgement`, `SessionStatePort`, `steeringQueuedEvent`, `SteeringHintAnnouncer`, and `SteeringExpirySweeper`. No caller of `steeringNoticeFor` is shown.
- `packages/mcp-server/src/planning/steering-idempotency.ts` exports `STEERING_IDEMPOTENCY_MAX_ENTRIES`, `keyedDirectiveId`, `queueFingerprint`, `acknowledgeFingerprint`, and `SteeringIdempotency` with `serialize`, `recall`, and `remember`. `packages/mcp-server/src/planning/steering-injection.ts` calls `keyedDirectiveId` and `queueFingerprint`.
- `packages/mcp-server/src/planning/steering-injection.ts` exports `STEERING_INJECTION_SURFACE`, `injectionKey`, `STEERING_INJECTION_BODY_MAX`, `INJECTION_ALLOWED_ACTIONS`, `STEERING_INJECTION_MAX_ATTEMPTS`, `InjectionResult`, `InjectionFailure`, and `SteeringInjector` with `setEnabled`, `maybeInject`, `retry`, `revertInjection`, `failuresFor`, and `failureCountFor`; it re-exports `STEERING_BODY_MAX`.
- `packages/mcp-server/src/planning/steering-rest.ts` exports session/directive limits, `parseSessionsQuery`, `restDirective`, `parseDirectivesQuery`, `listRestDirectives`, `steeringUnavailable`, `SteeringReadUnavailableError`, `parseQueueBody`, `parseAcknowledgeBody`, `parseWaitQuery`, `steeringHttpStatus`, and `steeringRetryAfterS`.
- `packages/mcp-server/src/planning/steering-sessions-store.ts` exports `steeringSessionWithoutSecrets`, live-session types, `EXPIRY_PASS_LIMIT`, and `bunLiveSessionAuthority` returning `issue`, `read`, `transition`, `heartbeat`, `close`, `listVisible`, and `listMetadata`.
- `packages/mcp-server/src/planning/steering-store.ts` exports audit row/result types, `SteeringAuditSink`, `bunSteeringAuditSql`, `bunSteeringAuditReadSql`, `restoreSteeringInbox`, `restoreSteeringInboxPaged`, `parseOrderedEventId`, and `steeringAuditTableEnabled`.
- `packages/mcp-server/src/planning/steering-subscriptions.ts` exports `SteeringSourceEvent`, `SteeringSubscription`, `matchesSubscription`, and `SteeringSubscriptions`; `SteeringInjector.maybeInject` calls `matchesSubscription` and `active()`.

## Contracts

- `deriveSessionState` returns first match in code order: non-blank `error`, unloaded, disabled capabilities, non-blank `writeFailure`, empty sessions, any `stale`, otherwise `SUCCESS`; blank strings are trimmed away and `unknown` sessions count only in the `SUCCESS` text.
- `LiveSessionStatePort.applyTransition` returns `not-found` unless `sessionKey =[redacted] context.sessionId` and `operation === "operator-ack"`, returns `session-unavailable` for null authority or thrown errors, propagates `checked.error.code`/`moved.error.code`, and swallows only the `emit` failure after a changed transition.
- `sessionStateForAcknowledgement` returns `PAUSED` only for `pause`/`applied`, `CONTEXT_REFRESH` only for `redirect`/`applied`, otherwise `null`. `steeringNoticeFor` returns `null` when no `queued` record exists, caps entries at 3, clamps `age_ms` at 0, and applies `redact(...).slice(0,200)` to bodies.
- `SteeringHintAnnouncer.announce` deduplicates by directive id, deletes the id on `not-stored` or exception, and never throws. `SteeringExpirySweeper` throws `RangeError` for non-positive-integer `intervalMs`, coalesces concurrent `pass()` calls, returns `null` after `stop()`, and deduplicates identical report lines.
- `SteeringIdempotency` throws `RangeError` for invalid `maxEntries`, chains runs per `${surface}\0${key}` lane without wedging on rejection, clones replies via `structuredClone`, and evicts oldest replies past the bound.
- `SteeringInjector.maybeInject` never throws as coded via `attempt` returning `injected`/`filtered`/`failed-visible`; `precheck` filters disabled, non-allowlisted mapped actions, hazard-regex summaries, summaries containing `steering-injection`, and rate excess. Retries use the same `injectionKey`, stop at `maxAttempts`, and record terminal failures. `revertInjection` acknowledges `declined` and returns `false` on exception.
- `packages/mcp-server/src/planning/steering-rest.ts` parsers reject non-object bodies, unknown fields, invalid session/cursor/directive ids, and out-of-range numbers without echoing values in errors shown; `parseWaitQuery` clamps valid timeouts to `maxMs`. `steeringHttpStatus` maps typed results to 200/400/403/404/409/429/503 as coded.
- `bunLiveSessionAuthority` validates surface, state, repo scope, lease, and binding proof via `timingSafeEqual` against a dummy hash; operators bypass proof only for listed operations, transitions require `owner-transition` or operator `operator-ack`, and driver exceptions become `session-unavailable`. `snapshotOf`/`metadataOf` throw on invalid stored rows inside those guarded calls.
- `SteeringAuditSink` throws `TypeError` without `insertAbsent`, throws audit failures from `append`, returns `AUDIT_CONFLICT` when a saved key holds a different `payloadSha256`, and validates limits, session ids, sequences, and timestamps with `RangeError`/`SteeringAuditReadError`. `bunSteeringAuditSql.insertAbsent` writes audit and ordered-event rows in one transaction and throws on event mismatch or collision.

## Connections

These files depend on `../event.ts`, `../types.ts`, and `../redact.ts`; on sibling `steering.ts`, `steering-tools.ts`, `presence.ts`, `observer.ts`, and `index.ts`; and on `bun:SQL` plus `node:crypto` in the two store files.

## Review notes

Check precedence and blank-string handling in `deriveSessionState`; key/session/operation guards and emit swallowing in `LiveSessionStatePort`; notice caps, announcer eviction, and sweeper stop/coalescing in `steering-delivery.ts`; lane cleanup and clone/eviction in `SteeringIdempotency`; ordering, replay fingerprint comparison, rate windows, and retry keys in `SteeringInjector`; unknown-field and status mapping in `steering-rest.ts`; proof comparison, expiry, and lock/clock ordering in `bunLiveSessionAuthority`; and hash-field inclusion, atomic audit/event insertion, and paged-restore cursor/deadline handling in `steering-store.ts`.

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

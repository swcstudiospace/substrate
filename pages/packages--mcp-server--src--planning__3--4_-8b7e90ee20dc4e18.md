<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (3/4)","sourcesHash":"229c5089496e3ac0b97fba71f882b53cebc3227aa0b4f76540d90ccac61dd10e","sourceSha":"a20810ac2abc4721bb9a1fc55bf84c72b81a6de9","sources":["packages/mcp-server/src/planning/session-state.ts","packages/mcp-server/src/planning/states.ts","packages/mcp-server/src/planning/steering-anonymous-mode.ts","packages/mcp-server/src/planning/steering-anonymous.ts","packages/mcp-server/src/planning/steering-current.ts","packages/mcp-server/src/planning/steering-delivery.ts","packages/mcp-server/src/planning/steering-idempotency.ts","packages/mcp-server/src/planning/steering-injection.ts","packages/mcp-server/src/planning/steering-rest.ts","packages/mcp-server/src/planning/steering-sessions-store.ts","packages/mcp-server/src/planning/steering-store.ts","packages/mcp-server/src/planning/steering-subscriptions.ts"]} -->
# packages/mcp-server/src/planning (3/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements live-session steering for `packages/mcp-server/src/planning`, including session-state transitions, anonymous access gating, directive delivery and injection, idempotent commands, REST projections, and durable session and audit storage.

## Interface

- `packages/mcp-server/src/planning/states.ts`: exports `SESSION_STATES`, `SessionState`, `SessionClassification`, `SessionViewInput`, `SessionViewState`, and `deriveSessionState(input)`, which returns one state and a non-empty text string.
- `packages/mcp-server/src/planning/session-state.ts`: exports `STEERING_ACKNOWLEDGE_VIA`, `STEERING_SESSION_ENDED_ACTION`, `steeringSessionEvent(surface, session, previous, extra)`, and `LiveSessionStatePort`, whose `applyTransition` implements the `SessionStatePort` from `packages/mcp-server/src/planning/steering-delivery.ts`.
- `packages/mcp-server/src/planning/steering-anonymous-mode.ts`: exports `STEERING_ANONYMOUS_ENV`, `STEERING_ANONYMOUS_MODES`, `SteeringAnonymousMode`, and `steeringAnonymousMode(raw)`.
- `packages/mcp-server/src/planning/steering-anonymous.ts`: exports `ANONYMOUS_STEERING_TOOLS`, `ANONYMOUS_STEERING_ROUTES`, `isTailnetRemote(remoteAddress)`, and `isAnonymousSteeringRequest(mode, request)`.
- `packages/mcp-server/src/planning/steering-current.ts`: exports `STEERING_QUEUED_SUBJECT` and `steeringQueuedMessage(record)`, returning an outbox message whose payload contains directive, session, action, priority, author kind, and queue time fields.
- `packages/mcp-server/src/planning/steering-delivery.ts`: exports `steeringNoticeFor`, `sessionStateForAcknowledgement`, `SESSION_STATE_NAMES`, `SessionStatePort`, `SteeringHintAnnouncer`, `SteeringExpirySweeper`, `steeringQueuedEvent`, and related notice, transition, and reply types.
- `packages/mcp-server/src/planning/steering-idempotency.ts`: exports `keyedDirectiveId`, `queueFingerprint`, `acknowledgeFingerprint`, and `SteeringIdempotency` with `serialize`, `recall`, and `remember`.
- `packages/mcp-server/src/planning/steering-injection.ts`: exports `injectionKey`, `SteeringInjector` with `maybeInject`, `retry`, `revertInjection`, `failuresFor`, `failureCountFor`, and `setEnabled`, plus injection limits and result types. `packages/mcp-server/src/planning/steering-subscriptions.ts` exports `matchesSubscription` and `SteeringSubscriptions` with `subscribe`, `unsubscribe`, `get`, and `active`.
- `packages/mcp-server/src/planning/steering-rest.ts`: exports query and body parsers, `restDirective`, `listRestDirectives`, `steeringUnavailable`, `SteeringReadUnavailableError`, `steeringHttpStatus`, and `steeringRetryAfterS`.
- `packages/mcp-server/src/planning/steering-sessions-store.ts`: exports `steeringSessionWithoutSecrets`, `EXPIRY_PASS_LIMIT`, live-session types, and `bunLiveSessionAuthority(sql, options)` with `issue`, `read`, `transition`, `heartbeat`, `close`, `listVisible`, `listMetadata`, and `originOf`.
- `packages/mcp-server/src/planning/steering-store.ts`: exports `SteeringAuditSink`, `bunSteeringAuditSql`, `bunSteeringAuditReadSql`, `restoreSteeringInbox`, `restoreSteeringInboxPaged`, `parseOrderedEventId`, `steeringAuditTableEnabled`, audit error classes, and SQL port types.

## Contracts

- `deriveSessionState` checks in order: non-blank `error`, `loaded`, non-blank disabled capabilities, non-blank `writeFailure`, empty session list, any `stale`, then `SUCCESS`; `unknown` sessions are counted separately in the success text and do not produce `STALE`.
- `steeringSessionEvent` copies only `directive_id` when it is a string and `via` only when it equals `STEERING_ACKNOWLEDGE_VIA` into the payload built by `steeringSessionPayload`.
- `LiveSessionStatePort.applyTransition` returns `not-found` unless `sessionKey` equals `context.sessionId` and `operation` is `operator-ack`; returns `session-unavailable` for a null authority or a thrown error, propagates checked error codes otherwise, and emits an event only when `previous` differs from the new state, swallowing emit failures after the transition.
- `steeringAnonymousMode` maps unset or blank input to `off` and any other non-mode value to `null`. `isAnonymousSteeringRequest` returns false for `off`, any `authorization` or `origin` header, proxied requests, or a remote outside loopback, or outside loopback and the tailnet ranges in `tailnet` mode; it then requires `/mcp` or a listed route.
- `sessionStateForAcknowledgement` returns `PAUSED` only for `pause` plus `applied`, `CONTEXT_REFRESH` only for `redirect` plus `applied`, and `null` otherwise. `SteeringHintAnnouncer.announce` returns `duplicate` for a remembered id, deletes the id on `not-stored` or emit failure, and reports failures through `report` or stderr. `SteeringExpirySweeper` rejects a non-positive-integer `intervalMs`, coalesces concurrent `pass` calls, and returns `null` after `stop`.
- `SteeringIdempotency` rejects a non-positive-integer `maxEntries`, chains runs per `surface\0key` lane without letting a rejected run reject the lane, clones stored replies on `recall` and `remember`, and evicts oldest entries beyond the bound. Queue and acknowledgement fingerprints hash canonical JSON with a version and command field.
- `SteeringInjector.maybeInject` buffers matching events per session, waits `orderHoldMs`, then drains each session inside the lane in `occurredAtMs`, `seq`, `id` order. Its precheck filters disabled state, non-allowlisted mapped actions, hazard-regex summaries, summaries containing the injection surface, and per-minute rate excess. Attempts replay from the inbox or durable keyed queue on fingerprint match, record terminal failures on conflict or exhausted attempts, and treat `duplicate-directive` as injected.
- In `packages/mcp-server/src/planning/steering-sessions-store.ts`, `authorized` compares binding proof hashes with `timingSafeEqual` against a dummy hash when proof or row hash is invalid, allows operators only for listed operations, and otherwise requires owner surface plus proof match. Locked reads reject closed or expired rows as `not-found`. Transitions reject non-`owner-transition` and non-`operator-ack` operations, non-operator `operator-ack`, repo mismatch, and state precondition mismatch.
- In `packages/mcp-server/src/planning/steering-store.ts`, `SteeringAuditSink` requires a function `sql.insertAbsent`. A repeat write returns `inserted: false` only when the stored payload hash matches; a different payload under the same key returns `SteeringAuditConflictError`. Read methods validate limit and session id and return `READ_UNAVAILABLE` without a read port.

## Connections

- `packages/mcp-server/src/planning/session-state.ts` depends on `steeringSessionPayload` and steering session types from `../event.ts`, `EventInput` and `Surface` from `../types.ts`, and the authority types from `packages/mcp-server/src/planning/steering-sessions-store.ts`.
- `packages/mcp-server/src/planning/steering-anonymous.ts` depends on `isLoopbackRemote` and `isProxied` from `../http-io.ts`. `packages/mcp-server/src/planning/steering-delivery.ts`, `packages/mcp-server/src/planning/steering-injection.ts`, and `packages/mcp-server/src/planning/steering-rest.ts` depend on `redact` from `../redact.ts`; delivery also uses timer types from `packages/mcp-server/src/planning/observer.ts`.
- `packages/mcp-server/src/planning/steering-sessions-store.ts` and `packages/mcp-server/src/planning/steering-store.ts` use Bun `SQL` types and injected SQL ports; the audit sink also uses `envFlag`, `SESSION_ID_RE`, and inbox types from sibling planning files. `packages/mcp-server/src/planning/steering-current.ts` depends on `OutboxMessage` from `../fabric-outbox.ts`.

## Review notes

- Check any change to precedence in `deriveSessionState`, acknowledgement mapping, or `LiveSessionStatePort` gating against the exact refusal reasons and the changed-only event emission.
- Check anonymous-mode changes against all of mode, headers, proxy state, remote range, pathname, and the tool and route sets together.
- Check idempotency and injection changes for fingerprint scope, lane keying, eviction, replay from both inbox and durable rows, ordering, and failure recording with the same key.
- Check SQL changes in the session authority and audit sink for row locking, expiry and close handling, hash comparison, atomic audit-plus-event insertion, and validation of stored values before replay.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/docs/ingest-all.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/catalogue/steering.ts`
- `packages/mcp-server/src/dataplane/features/core/planning.ts`
- `packages/mcp-server/src/dataplane/features/core/repo.ts`
- `packages/mcp-server/src/dataplane/features/core/test-support.ts`
- `packages/mcp-server/src/dataplane/features/planning/checkpoints.ts`
- `packages/mcp-server/src/dataplane/features/planning/holds.ts`
- `packages/mcp-server/src/dataplane/features/planning/position.ts`
- `packages/mcp-server/src/dataplane/features/planning/remote.ts`
- `packages/mcp-server/src/dataplane/features/steering/boundary.ts`
- `packages/mcp-server/src/dataplane/features/steering/contention.ts`
- `packages/mcp-server/src/dataplane/features/steering/context.ts`
- `packages/mcp-server/src/dataplane/features/steering/delivery.ts`
- `packages/mcp-server/src/dataplane/features/steering/directive.ts`
- `packages/mcp-server/src/dataplane/features/steering/fanout.ts`
- `packages/mcp-server/src/dataplane/features/steering/lib.ts`
- `packages/mcp-server/src/dataplane/features/steering/liveness.ts`
- `packages/mcp-server/src/dataplane/features/steering/supersede.ts`
- `packages/mcp-server/src/dataplane/features/steering/testkit.ts`

## Files

- `packages/mcp-server/src/planning/session-state.ts`
- `packages/mcp-server/src/planning/states.ts`
- `packages/mcp-server/src/planning/steering-anonymous-mode.ts`
- `packages/mcp-server/src/planning/steering-anonymous.ts`
- `packages/mcp-server/src/planning/steering-current.ts`
- `packages/mcp-server/src/planning/steering-delivery.ts`
- `packages/mcp-server/src/planning/steering-idempotency.ts`
- `packages/mcp-server/src/planning/steering-injection.ts`
- `packages/mcp-server/src/planning/steering-rest.ts`
- `packages/mcp-server/src/planning/steering-sessions-store.ts`
- `packages/mcp-server/src/planning/steering-store.ts`
- `packages/mcp-server/src/planning/steering-subscriptions.ts`

<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (3/4)","sourcesHash":"b818f6ff5f5b7fd9c7eab236d4d11ffb9a3bcad568920a4e6dc15d727ad98d34","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["packages/mcp-server/src/planning/session-state.ts","packages/mcp-server/src/planning/states.ts","packages/mcp-server/src/planning/steering-delivery.ts","packages/mcp-server/src/planning/steering-idempotency.ts","packages/mcp-server/src/planning/steering-injection.ts","packages/mcp-server/src/planning/steering-rest.ts","packages/mcp-server/src/planning/steering-sessions-store.ts","packages/mcp-server/src/planning/steering-store.ts","packages/mcp-server/src/planning/steering-subscriptions.ts"]} -->
# packages/mcp-server/src/planning (3/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements live steering for planning sessions, including session-state derivation, directive delivery and acknowledgement, event-driven injection, REST projection, and durable session and audit storage.

## Interface

- `packages/mcp-server/src/planning/states.ts`: exports `SESSION_STATES`, `SessionState`, `SessionClassification`, `SessionViewInput`, `SessionViewState`, and `deriveSessionState(input)`, which returns one state and a text line.
- `packages/mcp-server/src/planning/session-state.ts`: exports `STEERING_ACKNOWLEDGE_VIA`, `STEERING_SESSION_ENDED_ACTION`, `steeringSessionEvent(surface, session, previous, extra)`, and `LiveSessionStatePort`, which implements `SessionStatePort.applyTransition`.
- `packages/mcp-server/src/planning/steering-delivery.ts`: exports `steeringNoticeFor`, `sessionStateForAcknowledgement`, `steeringQueuedEvent`, `SteeringHintAnnouncer`, `SteeringExpirySweeper`, `SESSION_STATE_NAMES`, `SessionStatePort`, `SessionTransitionContext`, `SessionTransitionResult`, and related reply and outcome types.
- `packages/mcp-server/src/planning/steering-idempotency.ts`: exports `keyedDirectiveId`, `queueFingerprint`, `acknowledgeFingerprint`, and `SteeringIdempotency`, providing per-key serialization via `serialize` and reply storage via `recall` and `remember`.
- `packages/mcp-server/src/planning/steering-injection.ts`: exports `injectionKey`, `SteeringInjector` with `maybeInject`, `retry`, `revertInjection`, `failuresFor`, `failureCountFor`, and `setEnabled`, plus `InjectionResult` and `InjectionFailure`.
- `packages/mcp-server/src/planning/steering-rest.ts`: exports query and body parsers `parseSessionsQuery`, `parseDirectivesQuery`, `parseQueueBody`, `parseAcknowledgeBody`, `parseWaitQuery`, projections `restDirective` and `listRestDirectives`, and `steeringUnavailable`, `steeringHttpStatus`, and `steeringRetryAfterS`.
- `packages/mcp-server/src/planning/steering-sessions-store.ts`: exports `steeringSessionWithoutSecrets`, `bunLiveSessionAuthority`, `EXPIRY_PASS_LIMIT`, and the `LiveSessionAuthority` interface with `issue`, `read`, `transition`, `heartbeat`, `close`, `listVisible`, `listMetadata`, and `originOf`.
- `packages/mcp-server/src/planning/steering-store.ts`: exports `SteeringAuditSink`, `bunSteeringAuditSql`, `bunSteeringAuditReadSql`, `restoreSteeringInbox`, `restoreSteeringInboxPaged`, `parseOrderedEventId`, `steeringAuditTableEnabled`, and audit error classes.
- `packages/mcp-server/src/planning/steering-subscriptions.ts`: exports `SteeringSourceEvent`, `SteeringSubscription`, `matchesSubscription`, and `SteeringSubscriptions` with `subscribe`, `unsubscribe`, `get`, and `active`.

## Contracts

- `deriveSessionState` in `packages/mcp-server/src/planning/states.ts` checks in order: non-blank `error`, `loaded === false`, non-blank disabled capabilities, non-blank `writeFailure`, zero sessions, any `stale` session, otherwise `SUCCESS`; `unknown` classifications count only in the final `SUCCESS` text.
- `sessionStateForAcknowledgement` in `packages/mcp-server/src/planning/steering-delivery.ts` returns `PAUSED` only for `pause` plus `applied`, `CONTEXT_REFRESH` only for `redirect` plus `applied`, and `null` for `annotate` and for any non-`applied` outcome.
- `LiveSessionStatePort.applyTransition` in `packages/mcp-server/src/planning/session-state.ts` returns `{ ok: false, reason: "not-found" }` when `sessionKey !== context.sessionId` or `context.operation !== "operator-ack"`, and `{ ok: false, reason: "session-unavailable" }` when `authority` is `null` or an authority call throws; it emits `steeringSessionEvent` only when the returned previous state differs from the new state, and an `emit` throw is caught without changing the returned result.
- `steeringSessionEvent` copies only `directive_id` when it is a string and `via` only when it equals `STEERING_ACKNOWLEDGE_VIA` from `extra` into the payload.
- `SteeringHintAnnouncer.announce` in `packages/mcp-server/src/planning/steering-delivery.ts` returns `duplicate` for an already-remembered id; on `emit` returning false or throwing, it deletes the id from its set and returns `not-stored` or `failed`. Its set evicts the oldest id above `ANNOUNCED_MAX` (10,000).
- `SteeringExpirySweeper` in the same file throws `RangeError` unless `intervalMs` is a positive safe integer; `start` returns false if already started or stopped, `pass` returns the in-flight promise if one exists and resolves `null` after `stop`, and `passOnce` catches inbox errors and returns `null`.
- `SteeringIdempotency` in `packages/mcp-server/src/planning/steering-idempotency.ts` throws `RangeError` unless `maxEntries` is a positive safe integer; `serialize` chains runs on the lane promise and stores a settled promise that swallows rejection for lane purposes while returning the run's own promise; `recall` and `remember` use `structuredClone`; `remember` evicts oldest entries above the bound.
- `SteeringInjector.maybeInject` in `packages/mcp-server/src/planning/steering-injection.ts` returns `filtered` with reason `kill-switch` for every matched subscription when disabled, buffers events per session, waits `orderHoldMs`, then drains per session inside `SteeringIdempotency.serialize` sorted by `occurredAtMs`, `seq`, then `id`. `attempt` returns `duplicate: true` when the key is in its `applied` set, when `inbox.get(id)` returns a record with a matching fingerprint, or when the durable saved queue matches; a fingerprint mismatch records a failure with reason `idempotency-conflict`. `precheck` filters on disabled state, hazard-regex match on `summary`, `summary` containing `STEERING_INJECTION_SURFACE`, and per-session rate; `bodyFor` redacts and truncates to `STEERING_INJECTION_BODY_MAX` (1,024).
- In `packages/mcp-server/src/planning/steering-sessions-store.ts`, `authorized` compares `bindingHash(sessionId, proof)` to the stored hash with `timingSafeEqual` against a dummy hash when inputs are malformed; operators pass for operations in `OPERATOR_OPERATIONS`, otherwise `owner_surface` must equal the caller surface and the proof must match. `locked` returns `not-found` for unauthorized, closed, or expired rows. `transition` returns `not-found` unless the operation is `owner-transition` or `operator-ack`, requires `isOperator` for `operator-ack`, checks `repoId` against the stored session, and returns `invalid-transition` when the state is invalid, `previousState` mismatches, or `nextSteeringSession` rejects.
- In `packages/mcp-server/src/planning/steering-store.ts`, `SteeringAuditSink.writeAuditRow` treats an existing row with equal `payloadSha256` as `inserted: false` and a differing hash as `SteeringAuditConflictError`; `recoverOrFail` re-reads the saved row after a write error and reports `inserted: false` only on hash equality. `readPage` rejects limits outside 1..`STEERING_READ_LIMIT_MAX` (5,000) and invalid session ids. `restoreSteeringInboxPaged` validates `maxPages` and `deadlineMs`, races page reads against `withDeadline`, and loads into the inbox only after all reads complete.

## Connections

- `packages/mcp-server/src/planning/session-state.ts` depends on `steeringSessionPayload`, `SteeringSession`, and `SteeringSessionState` from `../event.ts`, on `EventInput` and `Surface` from `../types.ts`, and on the port and store types from sibling planning files.
- `packages/mcp-server/src/planning/steering-delivery.ts` depends on `redact` from `../redact.ts` and on `SteeringInbox`, directive types, timer types from `./observer.ts`, and `LiveSessionAccess` from `./steering-sessions-store.ts`.
- `packages/mcp-server/src/planning/steering-injection.ts` depends on `SteeringIdempotency` helpers, `SteeringInbox`, subscription matching from `./steering-subscriptions.ts`, and `SteeringDurableReplies` from `./steering-store.ts`.
- `packages/mcp-server/src/planning/steering-rest.ts` depends on `scopeRepoId` from `../event.ts`, `SESSION_ID_RE` from `./presence.ts`, `compareDirectives` from `./steering.ts`, and input schemas from `./steering-tools.ts`.
- `packages/mcp-server/src/planning/steering-sessions-store.ts` and `packages/mcp-server/src/planning/steering-store.ts` take injected `SQL`/`TransactionSQL` from `bun` and use `node:crypto`; the store also uses `envFlag`, `errnoCode` from `./index.ts`, and canonical JSON hashing over redacted bodies.

## Review notes

- Check any change to precedence in `deriveSessionState`, to the acknowledgement mapping in `sessionStateForAcknowledgement`, or to the `changed` calculation in `LiveSessionStatePort`, since callers receive these as typed results.
- Check that new fields added to `QueueRequestFields`, `AcknowledgeRequestFields`, or audit rows are included in the fingerprint or `payloadSha256` inputs in `packages/mcp-server/src/planning/steering-idempotency.ts` and `packages/mcp-server/src/planning/steering-store.ts`; omitted fields are not distinguished by those hashes.
- Check eviction and cloning behaviour in `SteeringIdempotency`, deduplication in `SteeringHintAnnouncer`, and buffer draining in `SteeringInjector.drainSession` when ordering or duplicate handling changes.
- Check that `authorized`, `locked`, and listing predicates in `packages/mcp-server/src/planning/steering-sessions-store.ts` still gate on surface, proof, `closed_at`, and expiry before any mutation or return, and that `bunSteeringAuditSql.insertAbsent` still writes the audit row and ordered event in one transaction and validates the derived event against `orderedEventOf`.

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
- `packages/mcp-server/src/planning/steering-delivery.ts`
- `packages/mcp-server/src/planning/steering-idempotency.ts`
- `packages/mcp-server/src/planning/steering-injection.ts`
- `packages/mcp-server/src/planning/steering-rest.ts`
- `packages/mcp-server/src/planning/steering-sessions-store.ts`
- `packages/mcp-server/src/planning/steering-store.ts`
- `packages/mcp-server/src/planning/steering-subscriptions.ts`

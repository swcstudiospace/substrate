<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (3/4)","sourcesHash":"8cc3361cf062e50eaba8ce9c95d43cdc7e14f10016c4f60530bfcbd3750d5c4b","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/planning/session-state.ts","packages/mcp-server/src/planning/states.ts","packages/mcp-server/src/planning/steering-anonymous-mode.ts","packages/mcp-server/src/planning/steering-anonymous.ts","packages/mcp-server/src/planning/steering-delivery.ts","packages/mcp-server/src/planning/steering-idempotency.ts","packages/mcp-server/src/planning/steering-injection.ts","packages/mcp-server/src/planning/steering-rest.ts","packages/mcp-server/src/planning/steering-sessions-store.ts","packages/mcp-server/src/planning/steering-store.ts","packages/mcp-server/src/planning/steering-subscriptions.ts"]} -->
# packages/mcp-server/src/planning (3/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/planning` implements live steering delivery, session-state views, anonymous access gating, idempotency, event injection, REST projection, and durable session and audit storage.

## Interface

- `packages/mcp-server/src/planning/session-state.ts`: exports `STEERING_ACKNOWLEDGE_VIA`, `STEERING_SESSION_ENDED_ACTION`, `steeringSessionEvent`, `LiveSessionStatePortDeps`, and `LiveSessionStatePort.applyTransition`, which implements `SessionStatePort` for operator acknowledgements.
- `packages/mcp-server/src/planning/states.ts`: exports `SESSION_STATES`, `SessionState`, `SessionClassification`, `SessionViewInput`, `SessionViewState`, and pure function `deriveSessionState`.
- `packages/mcp-server/src/planning/steering-anonymous-mode.ts`: exports `STEERING_ANONYMOUS_ENV`, `STEERING_ANONYMOUS_MODES`, `SteeringAnonymousMode`, and `steeringAnonymousMode`.
- `packages/mcp-server/src/planning/steering-anonymous.ts`: exports `ANONYMOUS_STEERING_TOOLS`, `ANONYMOUS_STEERING_ROUTES`, `isTailnetRemote`, `AnonymousSteeringRequest`, and `isAnonymousSteeringRequest`.
- `packages/mcp-server/src/planning/steering-delivery.ts`: exports `STEERING_NOTICE_MAX_ENTRIES`, `STEERING_NOTICE_BODY_MAX`, `STEERING_NOTICE_FRAMING`, `steeringNoticeFor`, `SESSION_STATE_NAMES`, `SessionStateName`, `sessionStateForAcknowledgement`, `SessionStatePort`, `SessionTransitionContext`, `SessionTransitionResult`, `SteeringCheckpointHint`, `SteeringAcknowledgeReply`, `STEERING_QUEUED_ACTION`, `steeringQueuedEvent`, `SteeringHintAnnouncer`, `ANNOUNCED_MAX`, and `SteeringExpirySweeper`.
- `packages/mcp-server/src/planning/steering-idempotency.ts`: exports `STEERING_IDEMPOTENCY_MAX_ENTRIES`, `keyedDirectiveId`, `queueFingerprint`, `acknowledgeFingerprint`, and `SteeringIdempotency` with `serialize`, `recall`, and `remember`.
- `packages/mcp-server/src/planning/steering-injection.ts`: exports `STEERING_INJECTION_SURFACE`, `injectionKey`, `STEERING_INJECTION_BODY_MAX`, `INJECTION_ALLOWED_ACTIONS`, `STEERING_INJECTION_MAX_ATTEMPTS`, `InjectionResult`, `InjectionFailure`, `SteeringInjectorDeps`, and `SteeringInjector` with `setEnabled`, `maybeInject`, `retry`, `revertInjection`, `failuresFor`, and `failureCountFor`; it also re-exports `STEERING_BODY_MAX`.
- `packages/mcp-server/src/planning/steering-rest.ts`: exports session/directive/wait query parsers, queue/acknowledge body parsers, `restDirective`, `listRestDirectives`, `steeringUnavailable`, `SteeringReadUnavailableError`, `steeringHttpStatus`, `steeringRetryAfterS`, and related REST types and limits.
- `packages/mcp-server/src/planning/steering-sessions-store.ts`: exports `steeringSessionWithoutSecrets`, live-session caller/access/snapshot/metadata/result types, `LiveSessionAuthority`, `EXPIRY_PASS_LIMIT`, and `bunLiveSessionAuthority`.
- `packages/mcp-server/src/planning/steering-store.ts`: exports audit row/result/error types, `SteeringAuditSink`, `bunSteeringAuditSql`, `bunSteeringAuditReadSql`, `restoreSteeringInbox`, `restoreSteeringInboxPaged`, `parseOrderedEventId`, `steeringAuditTableEnabled`, and restore/read limits and timeout constants.
- `packages/mcp-server/src/planning/steering-subscriptions.ts`: exports `SteeringSourceEvent`, `SteeringSubscription`, `matchesSubscription`, and in-memory registry `SteeringSubscriptions`.

## Contracts

- `deriveSessionState` applies first-match precedence `ERROR`, `LOADING`, `DEGRADED`, `EMPTY`, `STALE`, `SUCCESS`; blank error/write-failure/capability strings are treated as absent, `unknown` sessions do not produce `STALE`, and every branch returns non-empty text.
- `steeringAnonymousMode` maps unset/blank input to `off`, accepts only `off`, `local`, or `tailnet` after trim/lowercase, and returns `null` otherwise. `isAnonymousSteeringRequest` rejects `off`, any `authorization` or `origin` header, proxied requests, and non-loopback peers except Tailscale `100.64.0.0/10` or `fd7a:115c:a1e0::/48` peers in `tailnet` mode; the path must be `/mcp` or a listed route.
- `sessionStateForAcknowledgement` maps only `pause`+`applied` to `PAUSED` and `redirect`+`applied` to `CONTEXT_REFRESH`; other actions and non-`applied` outcomes return `null`.
- `LiveSessionStatePort.applyTransition` accepts only matching `sessionKey`/`context.sessionId` with `operation: "operator-ack"`, returns `not-found` otherwise, `session-unavailable` for null authority or thrown errors, propagates authority error codes, and swallows only the post-commit `emit` failure.
- `SteeringHintAnnouncer.announce` deduplicates by directive id in a set bounded by `ANNOUNCED_MAX`, removes the id on `not-stored` or thrown emit, reports failures through `report` or stderr, and returns `announced`, `duplicate`, `not-stored`, or `failed`.
- `SteeringExpirySweeper` requires a positive safe-integer `intervalMs`, runs at most one concurrent pass, does nothing after `stop`, never rejects from `passOnce`, and suppresses repeated identical report lines.
- `SteeringIdempotency` derives keyed ids and fingerprints with SHA-256 over namespaced canonical JSON, serializes runs per `surface\0key` lane without letting a failed run reject the lane, clones stored replies, and evicts oldest replies beyond its bound.
- `SteeringInjector.maybeInject` never throws at the outer level shown, filters by kill-switch, subscription match, allowlisted action, hazard regex, loop guard, and per-session rate window, retries enqueue up to `maxAttempts`, records terminal failures in memory, and treats inbox/durable/`duplicate-directive` hits as duplicate injections.
- `bunLiveSessionAuthority` collapses most failures to `session-unavailable` or `not-found`, validates lease `1..86400`, surface, state, scoped repo, session/proof formats, operator/owner authorization with timing-safe proof-hash comparison, expiry/closed state under row lock, and state preconditions; issuance retries id/proof generation up to four attempts.
- `SteeringAuditSink` requires `insertAbsent`, hashes canonical stored fields, treats same-key same-hash writes as non-inserted, returns conflict for same-key different-hash, validates sequence/atMs values, bounds reads to `1..5000`, and paged restore enforces page/deadline validation and a 10-second default deadline.

## Connections

These files depend on `../event.ts` for session payloads, canonical JSON, hashing, scoping, and next-state validation; `../types.ts` for `EventInput` and `Surface`; `../redact.ts` for body/text redaction; `../http-io.ts` for loopback/proxy checks; `./presence.ts`, `./steering.ts`, `./steering-tools.ts`, `./observer.ts`, and `./steering-sessions-store.ts` for session ids, inbox types, tool inputs, timers, and live-access types; Node `node:crypto`, `node:http`, and Bun `SQL`/`TransactionSQL` types for hashing, headers, and database access.

## Review notes

- Check any change to state precedence, acknowledgement-to-state mapping, anonymous tools/routes, or injection allowlists against all parallel lists in these files.
- Check proof, operator-operation, expiry, and listing predicates in `packages/mcp-server/src/planning/steering-sessions-store.ts` together; public metadata queries select only metadata columns in the shown SQL.
- Check audit hash field inclusion/omission, ordered-event id code-point length parsing, delivery-sequence sentinel handling, and restore cursor/deadline behaviour when changing `packages/mcp-server/src/planning/steering-store.ts`.
- Check redaction and length caps where directive bodies, session free text, error lines, and REST projections cross a boundary.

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
- `packages/mcp-server/src/planning/steering-delivery.ts`
- `packages/mcp-server/src/planning/steering-idempotency.ts`
- `packages/mcp-server/src/planning/steering-injection.ts`
- `packages/mcp-server/src/planning/steering-rest.ts`
- `packages/mcp-server/src/planning/steering-sessions-store.ts`
- `packages/mcp-server/src/planning/steering-store.ts`
- `packages/mcp-server/src/planning/steering-subscriptions.ts`

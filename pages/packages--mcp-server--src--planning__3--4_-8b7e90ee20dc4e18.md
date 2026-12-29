<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (3/4)","sourcesHash":"3fca3dd17a3b62a366425946d84809a3e9951020af4827b304536fbdabd3e09e","sourceSha":"b32fdc53b2ec56832fc8cfc4c26c0a9d0dbee1e6","sources":["packages/mcp-server/src/planning/session-state.ts","packages/mcp-server/src/planning/states.ts","packages/mcp-server/src/planning/steering-anonymous-mode.ts","packages/mcp-server/src/planning/steering-anonymous.ts","packages/mcp-server/src/planning/steering-current.ts","packages/mcp-server/src/planning/steering-delivery.ts","packages/mcp-server/src/planning/steering-idempotency.ts","packages/mcp-server/src/planning/steering-injection.ts","packages/mcp-server/src/planning/steering-rest.ts","packages/mcp-server/src/planning/steering-sessions-store.ts","packages/mcp-server/src/planning/steering-store.ts","packages/mcp-server/src/planning/steering-subscriptions.ts"]} -->
# packages/mcp-server/src/planning (3/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part implements live steering for planning sessions: view state, anonymous access, directive delivery and acknowledgement, idempotency, event injection, REST projection, and durable session and audit storage.

## Interface

- `packages/mcp-server/src/planning/states.ts` exports `SESSION_STATES`, `SessionState`, `SessionClassification`, `SessionViewInput`, `SessionViewState`, and `deriveSessionState`.
- `packages/mcp-server/src/planning/steering-anonymous-mode.ts` exports `STEERING_ANONYMOUS_ENV`, `STEERING_ANONYMOUS_MODES`, `SteeringAnonymousMode`, and `steeringAnonymousMode`; `packages/mcp-server/src/planning/steering-anonymous.ts` exports `ANONYMOUS_STEERING_TOOLS`, `ANONYMOUS_STEERING_ROUTES`, `isTailnetRemote`, and `isAnonymousSteeringRequest`.
- `packages/mcp-server/src/planning/session-state.ts` exports `STEERING_ACKNOWLEDGE_VIA`, `STEERING_SESSION_ENDED_ACTION`, `steeringSessionEvent`, `LiveSessionStatePortDeps`, and `LiveSessionStatePort`, which implements `SessionStatePort.applyTransition` from `packages/mcp-server/src/planning/steering-delivery.ts`.
- `packages/mcp-server/src/planning/steering-delivery.ts` exports `steeringNoticeFor`, `sessionStateForAcknowledgement`, `SESSION_STATE_NAMES`, `steeringQueuedEvent`, `SteeringHintAnnouncer`, and `SteeringExpirySweeper`, plus transition, notice, outcome, and hint types.
- `packages/mcp-server/src/planning/steering-current.ts` exports `STEERING_QUEUED_SUBJECT` and `steeringQueuedMessage`.
- `packages/mcp-server/src/planning/steering-idempotency.ts` exports `keyedDirectiveId`, `queueFingerprint`, `acknowledgeFingerprint`, and `SteeringIdempotency`; `packages/mcp-server/src/planning/steering-injection.ts` exports `injectionKey`, `SteeringInjector`, and its result and failure types; `packages/mcp-server/src/planning/steering-subscriptions.ts` exports `matchesSubscription` and `SteeringSubscriptions`.
- `packages/mcp-server/src/planning/steering-rest.ts` exports query and body parsers, `listRestDirectives`, `restDirective`, `steeringUnavailable`, `steeringHttpStatus`, and `steeringRetryAfterS`.
- `packages/mcp-server/src/planning/steering-sessions-store.ts` exports `steeringSessionWithoutSecrets`, `bunLiveSessionAuthority`, and live-session types; `packages/mcp-server/src/planning/steering-store.ts` exports `SteeringAuditSink`, SQL adapters, restore functions, `parseOrderedEventId`, audit errors, and row types. No callers outside these files are shown except cross-calls among them.

## Contracts

- `deriveSessionState` applies precedence `ERROR`, `LOADING`, `DEGRADED`, `EMPTY`, `STALE`, then `SUCCESS`; blank error, write-failure, and capability strings are trimmed and ignored, and text is always non-empty in the shown branches.
- `steeringAnonymousMode` maps unset or blank input to `off` and any other non-mode to `null`. `isAnonymousSteeringRequest` returns false for `off`, any `authorization` or `origin` header, proxied requests, non-loopback peers except tailnet peers in `tailnet` mode, and paths outside `/mcp` plus `ANONYMOUS_STEERING_ROUTES`. `isTailnetRemote` accepts `fd7a:115c:a1e0:` prefixes and IPv4 `100.64.0.0`–`100.127.255.255` after stripping `::ffff:`.
- `LiveSessionStatePort.applyTransition` returns `not-found` when `sessionKey` differs from `context.sessionId` or operation is not `operator-ack`, `session-unavailable` when authority is null or an exception occurs, otherwise the authority error code; it emits only when state changed and ignores emit failures.
- `sessionStateForAcknowledgement` maps only `pause`/`applied` to `PAUSED` and `redirect`/`applied` to `CONTEXT_REFRESH`; all other combinations return `null`. `steeringNoticeFor` returns null when no unheld queued records exist, caps entries at three, clamps `age_ms` at zero, and redacts then truncates bodies to 200 characters.
- `SteeringHintAnnouncer.announce` deduplicates by directive id in a set bounded to 10,000 entries, removes the id after `not-stored` or thrown emit failures, and returns `duplicate`, `announced`, `not-stored`, or `failed`. `SteeringExpirySweeper` rejects non-positive-integer intervals, refuses restart after stop, shares an in-flight pass, catches pass failures into reports, and suppresses repeated identical report lines.
- `SteeringIdempotency.serialize` chains runs per `surface\0key`, keeps the lane non-rejecting, returns cloned replies, and evicts oldest replies past the bound. `SteeringInjector` filters disabled, non-allowlisted, hazard-regex-matching, loop-naming, and rate-limited events; retries enqueue failures up to `maxAttempts`, records terminal failures, treats duplicate or replayed fingerprints as duplicates, and records fingerprint mismatches as `idempotency-conflict`.
- `bunLiveSessionAuthority` validates lease range, surface, state, and scoped repo; authorization uses a hashed binding proof compared with `timingSafeEqual`, operator operations bypass owner matching only for listed operations, closed or expired rows return `not-found`, transitions require matching repo and optional previous-state equality, and driver exceptions become `session-unavailable` except expiry-before-issue failures, which are logged and ignored.
- `SteeringAuditSink` requires `insertAbsent`, hashes canonical stored fields, returns conflict when the same transition key holds a different hash, checks the saved row after write failures, validates read limits and cursors, and throws or returns typed read errors. REST parsers reject unknown fields by truncated name only, expose field paths without values, clamp wait timeouts to the supplied maximum, and map typed results to HTTP statuses in `steeringHttpStatus`.

## Connections

- These files depend on `../event.ts` for session payloads, canonical JSON, hashing and repo scoping, `../types.ts` for surfaces and events, `../redact.ts`, `../http-io.ts` for loopback and proxy checks, `../fabric-outbox.ts`, `../env-flag.ts`, and sibling planning modules `steering.ts`, `steering-tools.ts`, `presence.ts`, and `observer.ts`.
- `packages/mcp-server/src/planning/steering-sessions-store.ts` and `packages/mcp-server/src/planning/steering-store.ts` use Bun `SQL` types and transactions; the latter also uses Node `crypto` hashing. `packages/mcp-server/src/planning/steering-anonymous.ts` uses Node HTTP header types only as data.

## Review notes

- Check precedence order in `deriveSessionState`, allowlist changes in anonymous tools, routes and injection actions, and any change to acknowledgement-to-state mapping, since each directly changes visible or applied state.
- Check redaction and truncation points, payload-hash field inclusion, code-point length prefixing in ordered event ids, `-1` sequence sentinel handling, and fingerprint fields, since changes can alter replay, conflict, or duplicate behaviour.
- Check transaction locking, `clock_timestamp()` use, expiry and close clearing, cursor pagination, restore deadline handling, and per-key lanes or hold-back ordering when touching storage, injection, or restore code.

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

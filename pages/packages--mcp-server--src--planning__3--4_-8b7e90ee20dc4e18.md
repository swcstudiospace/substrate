<!-- openwiki:v1 {"module":"packages/mcp-server/src/planning (3/4)","sourcesHash":"d6c57dc11c1bc82a48443a9c35340ec662f0c6b3fffebda6560f6e499ebcd858","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/planning/session-state.ts","packages/mcp-server/src/planning/states.ts","packages/mcp-server/src/planning/steering-delivery.ts","packages/mcp-server/src/planning/steering-idempotency.ts","packages/mcp-server/src/planning/steering-injection.ts","packages/mcp-server/src/planning/steering-rest.ts","packages/mcp-server/src/planning/steering-sessions-store.ts","packages/mcp-server/src/planning/steering-store.ts","packages/mcp-server/src/planning/steering-subscriptions.ts"]} -->
# packages/mcp-server/src/planning (3/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part implements live steering for planning: deriving session-view state, delivering and expiring directives, injecting event-driven directives, exposing steering over REST, and storing live sessions and the steering audit durably.

## Interface

- `packages/mcp-server/src/planning/states.ts`: `SESSION_STATES`, `SessionState`, `SessionClassification`, `SessionViewInput`, `SessionViewState`, `deriveSessionState(input)`.
- `packages/mcp-server/src/planning/session-state.ts`: `STEERING_ACKNOWLEDGE_VIA`, `STEERING_SESSION_ENDED_ACTION`, `steeringSessionEvent(surface, session, previous, extra)`, `LiveSessionStatePortDeps`, `LiveSessionStatePort.applyTransition(sessionKey, target, context)`. `applyTransition` is the only internal caller of `steeringSessionEvent` in the given source.
- `packages/mcp-server/src/planning/steering-delivery.ts`: `STEERING_NOTICE_MAX_ENTRIES` (3), `STEERING_NOTICE_BODY_MAX` (200), `STEERING_NOTICE_FRAMING`, `SteeringNotice`, `steeringNoticeFor(inbox, sessionId, nowMs)`, `SESSION_STATE_NAMES`, `sessionStateForAcknowledgement(ack)`, `SessionStatePort`, `SessionStateOutcome`, `SteeringAcknowledgeReply`, `STEERING_QUEUED_ACTION`, `steeringQueuedEvent(directive)`, `SteeringHintAnnouncer.announce(directive)`, `SteeringExpirySweeper.start/stop/idle/pass`.
- `packages/mcp-server/src/planning/steering-idempotency.ts`: `STEERING_IDEMPOTENCY_MAX_ENTRIES` (10,000), `keyedDirectiveId(surface, key)`, `queueFingerprint(fields)`, `acknowledgeFingerprint(fields)`, `SteeringIdempotency.serialize/recall/remember`.
- `packages/mcp-server/src/planning/steering-injection.ts`: `STEERING_INJECTION_SURFACE`, `injectionKey(eventId, sessionId)`, `STEERING_INJECTION_BODY_MAX` (1,024), `INJECTION_ALLOWED_ACTIONS`, `STEERING_INJECTION_MAX_ATTEMPTS` (3), `SteeringInjector.maybeInject/retry/revertInjection/failuresFor/failureCountFor/setEnabled`, re-exported `STEERING_BODY_MAX`. It calls `keyedDirectiveId` and `queueFingerprint`.
- `packages/mcp-server/src/planning/steering-subscriptions.ts`: `SteeringSourceEvent`, `SteeringSubscription`, `matchesSubscription(sub, event)`, `SteeringSubscriptions.subscribe/unsubscribe/get/active`.
- `packages/mcp-server/src/planning/steering-rest.ts`: `parseSessionsQuery`, `restDirective`, `parseDirectivesQuery`, `listRestDirectives`, `SteeringReadUnavailableError`, `steeringUnavailable`, `parseQueueBody`, `parseAcknowledgeBody`, `parseWaitQuery`, `steeringHttpStatus`, `steeringRetryAfterS`, plus limit/status constants.
- `packages/mcp-server/src/planning/steering-sessions-store.ts`: `steeringSessionWithoutSecrets`, `LiveSessionAuthority` (`issue/read/transition/heartbeat/close/listVisible/listMetadata`), `bunLiveSessionAuthority(sql, {leaseSeconds, randomBytes})`, `EXPIRY_PASS_LIMIT` (100).
- `packages/mcp-server/src/planning/steering-store.ts`: `SteeringAuditSink` (`append/savedAtMs/readAcknowledgement/savedKeyedQueue/savedKeyedAcknowledgement/recordSessionOutcome/readOpenDirectives/readRecent/readSequenceFloor(s)/maxDeliverySequenceFor/targetSessionOf/record`), `bunSteeringAuditSql`, `bunSteeringAuditReadSql`, `restoreSteeringInbox`, `restoreSteeringInboxPaged`, `parseOrderedEventId`, `steeringAuditTableEnabled`, error types `SteeringAuditError`, `SteeringAuditConflictError`, `SteeringAuditReadError`.

## Contracts

- `deriveSessionState` checks in order: non-blank `error` → `ERROR`; `!loaded` → `LOADING`; non-blank `disabledCapabilities` or non-blank `writeFailure` → `DEGRADED`; no sessions → `EMPTY`; any `stale` → `STALE`; otherwise `SUCCESS`, counting non-`active` sessions as unclassified in the text. Blank strings are treated as absent.
- `LiveSessionStatePort.applyTransition` returns `{ok:false, reason:"not-found"}` unless `sessionKey =[redacted] context.sessionId` and `context.operation === "operator-ack"`; returns `session-unavailable` when `authority` is `null` or any thrown error occurs; propagates `checked.error.code`/`moved.error.code` as `reason`; emits via `steeringSessionEvent` only when `moved.previous` differs from the new state, and swallows emit errors. `steeringSessionEvent` sets `kind:"warning"` only for `PAUSED`, and copies only `directive_id` (string) and `via === STEERING_ACKNOWLEDGE_VIA` from `extra`.
- `sessionStateForAcknowledgement` returns `PAUSED` for `pause`+`applied`, `CONTEXT_REFRESH` for `redirect`+`applied`, and `null` otherwise. `steeringNoticeFor` returns `null` when no `queued` records exist, caps entries at 3, clamps `age_ms` at 0, and redacts then truncates bodies to 200.
- `SteeringHintAnnouncer.announce` returns `duplicate` for an id already in its set (bounded at `ANNOUNCED_MAX` 10,000, oldest evicted), `announced`/`not-stored` from the `emit` boolean, and `failed` on throw after removing the id and reporting a redacted, 200-char message. `SteeringExpirySweeper` throws `RangeError` for non-positive-integer `intervalMs`; `start` returns `false` if already started or stopped; `pass` shares an in-flight promise, returns `null` after `stop`, and never rejects.
- `SteeringIdempotency` throws `RangeError` for invalid `maxEntries`; `serialize` chains per `surface\0key` lane and the lane itself never rejects; `recall`/`remember` use `structuredClone`; `remember` evicts oldest beyond the bound. `keyedDirectiveId` is `idem-` plus `sha256Hex` of a versioned, NUL-separated string.
- `SteeringInjector.maybeInject` never throws in its own control flow: with `enabled === false` it returns `filtered`/`kill-switch` per match; it buffers per session, sleeps `orderHoldMs`, then drains in `(occurredAtMs, seq, id)` order inside `lane.serialize`. `attempt` returns `duplicate:true` for already-applied keys, open inbox rows, `duplicate-directive`, or durable saved rows when fingerprints match; fingerprint mismatch records a terminal failure with reason `idempotency-conflict`. `precheck` filters for kill-switch, non-allowlisted mapped action, hazard-regex summary, surface-naming summary (`loop-guard`), and per-minute rate. Enqueue retries up to `maxAttempts` with backoff; `rate-limited` from the inbox returns `filtered` without recording a failure. `revertInjection` acknowledges `declined` and returns `false` on throw.
- `matchesSubscription` requires `optedIn`, rejects kinds starting `steering.`, requires kind membership, and applies prefix-glob scopes (`*`, trailing `*`, or exact/`/`-prefix). `SteeringSubscriptions.subscribe` throws `RangeError` on invalid session id or empty `eventKinds`; stored and returned values are clones.
- `steering-rest.ts` parsers return `{ok:false, error}` without echoing values: session ids must match `SESSION_ID_RE`; `limit` must match `^\d{1,9}$` within bounds; cursors must match `^ls_[a-f0-9]{64}$`; queue/acknowledge bodies reject non-objects and unknown fields (first extra key, truncated to 40 chars), validate `directive_id` against `DIRECTIVE_ID_RE`, and report only field paths from schema issues. `parseWaitQuery` clamps a valid requested timeout to `maxMs` and rejects values below 1. `restDirective` redacts the body, emits `checkpoint_hint` only when `record.sessionMoved === true`, and sets `sequence` from the caller-supplied argument. `steeringHttpStatus` maps `queued`/`acknowledged` to 200, `forbidden` to 403, `misconfigured`/`not-configured` to 503, and refused error codes to 400/403/404/409/429/503 as enumerated; `steeringRetryAfterS` returns a value only for the two rate-limit codes.
- `bunLiveSessionAuthority`: `issue` validates lease (1–86,400), surface, state, and scoped repo, retries id/proof generation up to 4 times, and returns the plaintext binding only on a committed insert. `locked` re-reads `clock_timestamp()` in a separate statement after `FOR UPDATE`, and treats missing, unauthorised, closed, or expired rows as `not-found`. `authorized` compares `timingSafeEqual` of the binding hash (dummy hash when absent/invalid) and allows operators only for `private-read`, `close`, `operator-queue`, `operator-ack`; otherwise requires owner surface plus proof match. `transition` refuses non-`owner-transition`/`operator-ack` operations, non-operator `operator-ack`, repo mismatch (`not-found`), and state/`previousState` mismatch (`invalid-transition`); only `owner-transition` renews `last_seen_at`/`expires_at`. `close` nulls `steering`/`planning_hash`. Listing validates limit 1–200 and cursor format, filters closed/expired rows, and returns at most `limit` with `nextCursor` from the extra row. Driver exceptions are caught as `session-unavailable` except in `expireDueBeforeIssue`, which logs only a correlation id and error kind.
- `SteeringAuditSink` constructor throws `TypeError` without `sql.insertAbsent`. `writeAuditRow` treats a same-payload existing key as `inserted:false` and a different payload as `SteeringAuditConflictError`; on write throw it re-reads the saved row and reports `inserted:false` only on hash match. `bunSteeringAuditSql.insertAbsent` throws `RangeError` for non-positive-integer sequences or an event not equal to `orderedEventOf(row)`, inserts audit and event in one transaction, skips the event when the audit row was not written, and throws on event-id collision to roll back. Reads validate `limit` 1–`STEERING_READ_LIMIT_MAX` (5,000) and session id, returning `INVALID_QUERY`/`READ_UNAVAILABLE` as values. `restoreSteeringInboxPaged` validates `maxPages`/`deadlineMs`, stops with `stoppedBy` of `page-cap`/`read-failed`/`no-cursor`, and on deadline returns a `timeout` `SteeringAuditReadError` without loading.

## Connections

- `session-state.ts` imports from `../event.ts`, `../types.ts`, `./steering-delivery.ts`, `./steering-sessions-store.ts`.
- `steering-delivery.ts` imports `redact` from `../redact.ts`, types from `../types.ts`, `./observer.ts`, `./steering.ts`, `./steering-sessions-store.ts`, `./steering-tools.ts`.
- `steering-idempotency.ts` imports `canonicalJson`, `sha256Hex` from `../event.ts`.
- `steering-injection.ts` imports `../redact.ts`, `./steering-idempotency.ts`, `./steering.ts`, `./steering-store.ts`, `./steering-subscriptions.ts`.
- `steering-rest.ts` imports `../event.ts`, `../redact.ts`, `./presence.ts`, `./steering.ts`, `./steering-delivery.ts`, `./steering-tools.ts`.
- `steering-sessions-store.ts` imports `bun` SQL types, `node:crypto`, `../event.ts`, `../redact.ts`, `../types.ts`; it reads and writes `live_session_bindings`.
- `steering-store.ts` imports `node:crypto`, `bun` SQL types, `../env-flag.ts`, `../redact.ts`, `./index.ts`, `./presence.ts`, `./steering.ts`, `./steering-delivery.ts`; it writes `planning_steering_audit`, `ordered_event_log`, and `planning_steering_movements`.
- `steering-subscriptions.ts` imports only `./presence.ts`. `states.ts` imports nothing.

## Review notes

- Check precedence and blank-string handling in `deriveSessionState`, and that `unknown` sessions affect only the `SUCCESS` text.
- Check that `LiveSessionStatePort` still maps every authority error code into `SessionTransitionRefusalReason` and never emits on an unchanged state.
- Check notice, announcer, idempotency, and injector bounds and eviction order; any change to `ANNOUNCED_MAX`, `STEERING_IDEMPOTENCY_MAX_ENTRIES`, or fingerprint field sets changes replay behaviour.
- Check injector ordering, fingerprint inputs (`recordFieldsOf` vs. the enqueue fields), and that filtered paths do not call `noteRate`.
- Check REST parsers for new fields: unknown-field refusal, path-only error messages, and status/`Retry-After` mappings must stay in sync with `SteeringWriteResult` codes.
- Check `authorized`, `locked`, and lease/expiry handling in `steering-sessions-store.ts` together; operation lists and renewal branches are security-relevant.
- Check `toAuditRow`/`payloadSha256` field inclusion and `orderedEventOf`/`parseOrderedEventId` code-point length handling together; adding a stored field changes hashes and conflict detection.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/docs/ingest-all.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/catalogue/steering.ts`
- `packages/mcp-server/src/docs-allmarkdown.ts`
- `packages/mcp-server/src/docs-datasets.ts`
- `packages/mcp-server/src/docs-index/repo-datasets.ts`
- `packages/mcp-server/src/docs-migrate.ts`
- `packages/mcp-server/src/docs-search.ts`
- `packages/mcp-server/src/index-store.ts`
- `packages/mcp-server/src/index.ts`
- `packages/mcp-server/src/live-session-consumer.test-support.ts`
- `packages/mcp-server/src/loop-gsd-feed.ts`
- `packages/mcp-server/src/mcp-http.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/memory-push.ts`
- `packages/mcp-server/src/metrics-history.ts`
- `packages/mcp-server/src/rag-flow.ts`
- `packages/mcp-server/src/room-wake.ts`
- `packages/mcp-server/src/server.ts`
- `packages/mcp-server/src/service/adapters.ts`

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

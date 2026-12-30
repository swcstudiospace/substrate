<!-- openwiki:v1 {"module":"packages/mcp-server/src (50/52)","sourcesHash":"72c2dc50b73b70b09fc7b86b6c50e982c1328d7d14fd0820a222df07f0f4624f","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/spacetime-presence-events.ts","packages/mcp-server/src/spacetime-presence-run.ts","packages/mcp-server/src/spacetime-presence-subscribe.ts","packages/mcp-server/src/spacetime-presence.ts","packages/mcp-server/src/sql-literal.ts","packages/mcp-server/src/state-freshness.ts","packages/mcp-server/src/state-ingest.ts","packages/mcp-server/src/state-reflect.ts","packages/mcp-server/src/steering-messaging.ts","packages/mcp-server/src/steering-phase.ts","packages/mcp-server/src/subgraph-library.ts","packages/mcp-server/src/superset/alert-bridge.ts","packages/mcp-server/src/superset/fake-superset.test-support.ts","packages/mcp-server/src/superset/roles.ts","packages/mcp-server/src/superset/routes.ts","packages/mcp-server/src/superset/sign-in.ts","packages/mcp-server/src/t0-provenance.ts","packages/mcp-server/src/tailnet-tei-config.ts"]} -->
# packages/mcp-server/src (50/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` contains the SpacetimeDB presence mirror and its daemon tooling, plus independent helpers for ledger SQL, STATE freshness and ingest, steering extensions, subgraph templates, Superset integration, T0 provenance, and tailnet TEI configuration.

## Interface

- `packages/mcp-server/src/spacetime-presence.ts` exports `PresenceMirror`, `discoverLiveSessions`, `parseSessionRows`, `readFileRecord`, `writeFileRecord`, `listFileRecords`, `isSafeSessionId`, `sessionIdFromFileName`, subject constants, and the `LiveSession`, `FileRecord`, `SpacetimePort`, `EventPort`, and `CycleReport` types; `packages/mcp-server/src/spacetime-presence-run.ts` constructs `PresenceMirror` with ports from its own `createCliSpacetimePort` and `createEventPort`.
- `packages/mcp-server/src/spacetime-presence-events.ts` exports `endpointFromUrl`, `resolveEndpoint`, `infoEntitlesCredential`, `publishJetStream`, `MAX_INBOUND_BYTES`, `NatsEndpoint`, and `PublishAck`; only `packages/mcp-server/src/spacetime-presence-run.ts` is shown calling `resolveEndpoint` and `publishJetStream`.
- `packages/mcp-server/src/spacetime-presence-subscribe.ts` exports `parseIntervalMs`, `parseRows`, and `LIST_SESSIONS_SQL` and otherwise runs as a polling executable when `import.meta.main` is true; `packages/mcp-server/src/spacetime-presence-run.ts` also exports `parseIntervalMs`.
- `packages/mcp-server/src/sql-literal.ts` exports `AppendOnlyViolation`, `assertAppendOnly`, and `quote`; `packages/mcp-server/src/state-freshness.ts` exports `STATE_FRESHNESS_STALE_AFTER_S` and `computeStateFreshnessLag`.
- `packages/mcp-server/src/state-ingest.ts` exports `stateReflectDocumentName`, `fileStateIngestStore`, `emptyStateIngestFile`, `ingestStateReflectDocument`, and its store, document, outcome, and options types; `packages/mcp-server/src/state-reflect.ts` exports `isStateReflectPath`, `summaryPhaseOf`, `buildStateReflectEvent`, and `STATE_REFLECT_BODY_MAX`.
- `packages/mcp-server/src/steering-messaging.ts` exports `steeringMessagingFromEnv`, `MessageIndex`, `buildReceipts`, and `receiptBody`; `packages/mcp-server/src/steering-phase.ts` exports `steeringPhasesFromEnv`, `parseBoundary`, `boundaryMatches`, `parseRequires`, `framedBody`, `PhaseBoard`, `evaluatePreconditions`, `nodeStateFromRows`, `foldPhaseNotes`, and `listView`.
- `packages/mcp-server/src/subgraph-library.ts` exports `subgraphFromEnv`, `parsePublishInput`, `parseNameInput`, `parseInstantiateInput`, `foldLibrary`, `renameNode`, and `instantiateTemplate`; `packages/mcp-server/src/superset/alert-bridge.ts` exports `supersetAlertPayload` and `SupersetAlertBridge`; `packages/mcp-server/src/superset/roles.ts` exports `supersetRoleFor` and `mayReadDataset`; `packages/mcp-server/src/superset/routes.ts` exports `alertRoute`, `viewRoute`, `renderView`, and `VIEW_LIFETIME_S`; `packages/mcp-server/src/superset/sign-in.ts` exports `isSupersetWebhook`, `offersBrowserSignIn`, and `effectiveAuthorization`; `packages/mcp-server/src/superset/fake-superset.test-support.ts` exports `fakeSuperset`.
- `packages/mcp-server/src/t0-provenance.ts` exports `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, and `authorizeT0Supersede`; `packages/mcp-server/src/tailnet-tei-config.ts` exports `isTailnetIpv4`, `parseTailnetTeiConfig`, and `tailnetToTeiConfig`.

## Contracts

- `publishJetStream` in `packages/mcp-server/src/spacetime-presence-events.ts` never rejects: socket errors, closure, malformed replies, oversized input, `-ERR`, missing PUBACK fields, and timeouts resolve `null`; a successful `MSG` on its private inbox must parse to string `stream` and numeric `seq`.
- `endpointFromUrl` accepts only `nats:`, `tls:`, and `nats+tls:` URLs, rejects plaintext non-loopback hosts, defaults the port to 4222, and rejects ports outside 1–65535; `resolveEndpoint` reads only `PRESENCE_NATS_URL`; `infoEntitlesCredential` returns true for TLS or credential-free endpoints, otherwise requires parsed INFO with `auth_required === true` and non-empty server id and name.
- `PresenceMirror.cycle` writes live file records before mirror operations and never throws to its caller; missing event PUBACKs throw inside the cycle and are converted to an outage report, event emission precedes the state advance it announces, sessions close after the configured miss count defaults to 2, and unsafe DB-row ids are quarantined rather than passed to `close`.
- `discoverLiveSessions` caps results at `MAX_DISCOVERED_SESSIONS`, requires session paths under `/.omp/agent/` and `/sessions/`, matches the filename id against the first session record in the first eight header lines, and rejects files whose stat uid differs from the referencing process uid or the daemon uid; `readFileRecord` and `writeFileRecord` reject ids failing `SAFE_SESSION_ID_RE`, and writes use a `.tmp` file renamed into place with mode `0o600`.
- `assertAppendOnly` checks the statement under both backslash-escape readings, rejects any interior `;` after removing comments and blanking literals and quoted identifiers, and allows only `select`, `insert`, `create`, `show`, `describe`, `explain`, and `with` as the first verb; `quote` renders `null` and non-finite numbers as `NULL`.
- `computeStateFreshnessLag` returns `lagSeconds: null` and `stale: false` when no finite candidate or `nowMs` exists, clamps negative lag to 0, and marks stale only above 300 seconds; `buildStateReflectEvent` returns structured `ok: false` results for non-trigger paths, blank lineage fields, and empty bodies, redacts before truncating to `STATE_REFLECT_BODY_MAX`, and hashes the original body.
- `ingestStateReflectDocument` validates T0 provenance before uploading, stamps `last_attempt` on failure exits shown, replaces `last_good_state_reflect` only after upload, track resolution, scan, and parse polling succeed, and retries same-name conflicts through lookup and delete of the document under the same name with bounded backoff.
- `MessageIndex` evicts least-recently remembered entries above 2000 and reports first delivery only once per known id; `buildReceipts` keeps the earliest timestamp per known action and adds `applied` or `declined` only for acknowledged records without a reason.
- `PhaseBoard.stage` rejects duplicate ids, a full board at 500, and a target already holding 10 items; `due` excludes expired items and orders by priority, age, then id; `evaluatePreconditions` returns unmet for `PAUSED` or `CONTEXT_REFRESH` sessions and for unavailable node state when `node_state_in` is required.
- `foldLibrary` keeps the newest valid publish per name, skips entries with no nodes, more than 200 nodes, or more than 500 edges, and `instantiateTemplate` rewrites only node ids prefixed by the source graph and resets node states to `null`.
- `SupersetAlertBridge.deliver` returns `malformed` for bodies failing `supersetAlertPayload`, `nats-off` when the plane getter returns null, `not-published` for admission refusal or failed publish, `repeat` for an earlier successful delivery of the same body digest within `REPEAT_WINDOW_MS`, and otherwise `published`; concurrent deliveries of one digest share the stored publish promise.
- `alertRoute` and `viewRoute` return 404 when `door.plane` is null and 401 when the caller surface is null, empty, or `anonymous`; `viewRoute` accepts only keys of `OPS_DASHBOARDS`.
- `validateT0Provenance` rejects unknown kinds and provenance missing non-blank `worktree`, `project`, `event`, at least one of `agent` or `session`, or a 64-character lowercase hex `content_hash`; `authorizeT0Read` denies differing scopes unless `sharedScope === true`; `authorizeT0Supersede` requires `supersedes === currentHash` after provenance validation.
- `parseTailnetTeiConfig` returns `disabled` only when URL and key are both absent or blank, `refused` for half-configuration, unparsable or non-http(s) URLs, and http hosts outside `isTailnetIpv4`, and `refused-overlap` for loopback hosts on port 8080.

## Connections

- `packages/mcp-server/src/spacetime-presence-run.ts` and `packages/mcp-server/src/spacetime-presence-subscribe.ts` depend on `node:child_process` `execFile` for the `spacetime` CLI; `packages/mcp-server/src/spacetime-presence.ts` depends on `node:fs` and `node:path` for `/proc` discovery and state files; `packages/mcp-server/src/spacetime-presence-events.ts` depends on `node:net`, `node:tls`, and `node:crypto`.
- `packages/mcp-server/src/state-ingest.ts` depends on functions and types from `packages/mcp-server/src/planes/lightrag.ts`, plus `redact` from `packages/mcp-server/src/redact.ts` and `validateT0Provenance` from `packages/mcp-server/src/t0-provenance.ts`; `packages/mcp-server/src/steering-phase.ts` depends on `packages/mcp-server/src/loop-event.ts`, `packages/mcp-server/src/loop-graph.ts`, `packages/mcp-server/src/loop-graph-query.ts`, and steering constants from `packages/mcp-server/src/planning/steering.ts`.
- `packages/mcp-server/src/superset/alert-bridge.ts` depends on the `NatsPlane` type from `packages/mcp-server/src/planes/nats.ts`, `packages/mcp-server/src/superset/routes.ts` depends on `SupersetPlane` from `packages/mcp-server/src/planes/superset.ts`, and `packages/mcp-server/src/tailnet-tei-config.ts` depends on TEI defaults and `TeiConfig` from `packages/mcp-server/src/config.ts`.

## Review notes

- Check changes to `packages/mcp-server/src/spacetime-presence-events.ts` for any path that resolves non-null without a parsed PUBACK, widens `MAX_INBOUND_BYTES`, or sends CONNECT before the INFO entitlement check.
- Check changes to `packages/mcp-server/src/spacetime-presence.ts` for ordering between file-record writes, event emission, `saveState`, and mirror register or close calls, and for any use of a session id that bypasses `isSafeSessionId`.
- Check changes to `packages/mcp-server/src/sql-literal.ts` for verb additions, single-reading escape handling, and semicolon handling, since the guard's decisions depend on `sqlStructure` blanking literals, identifiers, and comments first.
- Check changes to `packages/mcp-server/src/state-ingest.ts` for exits that skip the `last_attempt` stamp, replace last-good before parse polling succeeds, or delete a document id not obtained by name lookup for `doc.name`.
- Check changes to `packages/mcp-server/src/superset/routes.ts` for dashboard keys outside `OPS_DASHBOARDS`, embed URLs accepted without an http(s) parsed origin, and status mapping in `ALERT_STATUS`; check `packages/mcp-server/src/tailnet-tei-config.ts` for any http host accepted without `isTailnetIpv4`.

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

- `packages/mcp-server/src/spacetime-presence-events.ts`
- `packages/mcp-server/src/spacetime-presence-run.ts`
- `packages/mcp-server/src/spacetime-presence-subscribe.ts`
- `packages/mcp-server/src/spacetime-presence.ts`
- `packages/mcp-server/src/sql-literal.ts`
- `packages/mcp-server/src/state-freshness.ts`
- `packages/mcp-server/src/state-ingest.ts`
- `packages/mcp-server/src/state-reflect.ts`
- `packages/mcp-server/src/steering-messaging.ts`
- `packages/mcp-server/src/steering-phase.ts`
- `packages/mcp-server/src/subgraph-library.ts`
- `packages/mcp-server/src/superset/alert-bridge.ts`
- `packages/mcp-server/src/superset/fake-superset.test-support.ts`
- `packages/mcp-server/src/superset/roles.ts`
- `packages/mcp-server/src/superset/routes.ts`
- `packages/mcp-server/src/superset/sign-in.ts`
- `packages/mcp-server/src/t0-provenance.ts`
- `packages/mcp-server/src/tailnet-tei-config.ts`

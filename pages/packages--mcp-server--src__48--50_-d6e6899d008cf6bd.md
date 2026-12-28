<!-- openwiki:v1 {"module":"packages/mcp-server/src (48/50)","sourcesHash":"28ecb21c70ec58d408ab4dbae4a4ff89429472ec2823933bddb62d05a6573428","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/spacetime-presence-events.ts","packages/mcp-server/src/spacetime-presence-run.ts","packages/mcp-server/src/spacetime-presence-subscribe.ts","packages/mcp-server/src/spacetime-presence.ts","packages/mcp-server/src/sql-literal.ts","packages/mcp-server/src/state-freshness.ts","packages/mcp-server/src/state-ingest.ts","packages/mcp-server/src/state-reflect.ts","packages/mcp-server/src/steering-messaging.ts","packages/mcp-server/src/steering-phase.ts","packages/mcp-server/src/subgraph-library.ts","packages/mcp-server/src/superset/alert-bridge.ts","packages/mcp-server/src/superset/fake-superset.test-support.ts","packages/mcp-server/src/superset/roles.ts","packages/mcp-server/src/superset/routes.ts","packages/mcp-server/src/superset/sign-in.ts","packages/mcp-server/src/t0-provenance.ts","packages/mcp-server/src/tailnet-tei-config.ts"]} -->
# packages/mcp-server/src (48/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase mirrors live `omp` session presence to file records, SpacetimeDB, and JetStream, with supporting helpers for ledger SQL, state ingest and freshness, steering, subgraphs, Superset integration, T0 provenance, and tailnet embedding configuration.

## Interface

`packages/mcp-server/src/spacetime-presence.ts` exports `PresenceMirror`, `discoverLiveSessions`, `parseSessionRows`, `readFileRecord`, `writeFileRecord`, `listFileRecords`, `isSafeSessionId`, `sessionIdFromFileName`, the subject constants, `SAFE_SESSION_ID_RE`, `MAX_DISCOVERED_SESSIONS`, and the `LiveSession`, `FileRecord`, `SpacetimePort`, `EventPort`, `PresencePorts`, and `CycleReport` types. `packages/mcp-server/src/spacetime-presence-events.ts` exports `endpointFromUrl`, `resolveEndpoint`, `infoEntitlesCredential`, `publishJetStream`, `MAX_INBOUND_BYTES`, `NatsEndpoint`, and `PublishAck`; `packages/mcp-server/src/spacetime-presence-run.ts` imports the latter two functions plus `PresenceMirror` and calls them from `createEventPort`, `createCliSpacetimePort`, and `main`. `packages/mcp-server/src/spacetime-presence-subscribe.ts` exports `parseIntervalMs`, `parseRows`, and `LIST_SESSIONS_SQL` and runs as an executable when `import.meta.main` holds.

`packages/mcp-server/src/sql-literal.ts` exports `AppendOnlyViolation`, `assertAppendOnly`, and `quote`. `packages/mcp-server/src/state-freshness.ts` exports `STATE_FRESHNESS_STALE_AFTER_S` and `computeStateFreshnessLag`. `packages/mcp-server/src/state-ingest.ts` exports `stateReflectDocumentName`, `fileStateIngestStore`, `emptyStateIngestFile`, `ingestStateReflectDocument`, and related types. `packages/mcp-server/src/state-reflect.ts` exports `isStateReflectPath`, `summaryPhaseOf`, `buildStateReflectEvent`, `STATE_REFLECT_BODY_MAX`, and related types. `packages/mcp-server/src/steering-messaging.ts` exports `MessageIndex`, `buildReceipts`, `receiptBody`, `steeringMessagingFromEnv`, and action constants. `packages/mcp-server/src/steering-phase.ts` exports `PhaseBoard`, `parseBoundary`, `parseRequires`, `framedBody`, `boundaryMatches`, `evaluatePreconditions`, `nodeStateFromRows`, `foldPhaseNotes`, and `listView`. `packages/mcp-server/src/subgraph-library.ts` exports `parsePublishInput`, `parseNameInput`, `parseInstantiateInput`, `foldLibrary`, `renameNode`, and `instantiateTemplate`.

`packages/mcp-server/src/superset/alert-bridge.ts` exports `SupersetAlertBridge`, `supersetAlertPayload`, `SUPERSET_ALERT_SUBJECT`, and `REPEAT_WINDOW_MS`. `packages/mcp-server/src/superset/roles.ts` exports `AGGREGATE_VIEWS`, `OPERATOR_VIEWS`, `SUPERSET_ROLES`, `supersetRoleFor`, and `mayReadDataset`. `packages/mcp-server/src/superset/routes.ts` exports `alertRoute`, `viewRoute`, `renderView`, `OPS_DASHBOARDS`, and `VIEW_LIFETIME_S`. `packages/mcp-server/src/superset/sign-in.ts` exports `isSupersetWebhook`, `offersBrowserSignIn`, and `effectiveAuthorization`. `packages/mcp-server/src/t0-provenance.ts` exports `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, and `authorizeT0Supersede`. `packages/mcp-server/src/tailnet-tei-config.ts` exports `parseTailnetTeiConfig`, `tailnetToTeiConfig`, `isTailnetIpv4`, `TAILNET_EMBED_MODEL`, and `TAILNET_EMBED_DIM`. `packages/mcp-server/src/superset/fake-superset.test-support.ts` exports `fakeSuperset` and `READ_ONLY_DATABASE` for tests.

## Contracts

`publishJetStream` in `packages/mcp-server/src/spacetime-presence-events.ts` never throws; it resolves `null` on socket error, close, `-ERR`, malformed `MSG`, oversize input, timeout, timeout clearing, or an `INFO` line failing `infoEntitlesCredential`, and resolves only on a JSON ack with string `stream` and numeric `seq`. `endpointFromUrl` returns `null` for non-`nats:`/`tls:`/`nats+tls:` protocols, missing host, non-loopback plaintext hosts, or invalid ports. `resolveEndpoint` reads only `PRESENCE_NATS_URL`.

`PresenceMirror.cycle` in `packages/mcp-server/src/spacetime-presence.ts` never throws; it writes file records before mirror calls, throws internally on a `null` event ack before advancing `known` state in the paths shown, closes known sessions after `closeAfterMisses` (default 2), quarantines unsafe DB-row ids instead of passing them to the port, and returns `mirrorOk: false` on caught failures. `readFileRecord` returns `null` for unsafe, missing, malformed, or mismatched records; `writeFileRecord` throws on an unsafe `session_id` and writes via a `0o600` temp file and rename. `discoverLiveSessions` returns sessions only when the path, uid, file, and header checks in the shown code pass, capped at `MAX_DISCOVERED_SESSIONS`.

`assertAppendOnly` in `packages/mcp-server/src/sql-literal.ts` throws `AppendOnlyViolation` unless both backslash readings yield one statement whose first verb is in `APPEND_ONLY_VERBS`; `quote` returns `NULL` for `null` and non-finite numbers. `computeStateFreshnessLag` returns a null-lag unknown reading for missing or non-finite inputs and clamps future references to zero. `ingestStateReflectDocument` in `packages/mcp-server/src/state-ingest.ts` returns `{ ok: false, ... }` outcomes instead of throwing on the shown paths, stamps `last_attempt` on exits, and only replaces `last_good_state_reflect` after upload, id resolution, scan, and parse polling succeed. `buildStateReflectEvent` and `validateT0Provenance` return structured `{ ok: false, code, reason }` outcomes rather than throwing.

## Connections

These files depend on Node built-ins including `node:fs`, `node:path`, `node:crypto`, `node:net`, `node:tls`, `node:child_process`, and `node:os`. Within the package, shown imports include `./greptime-errors.ts`, `./redact.ts`, `./config.ts`, `./planes/lightrag.ts`, `./t0-provenance.ts`, `./env-flag.ts`, `./loop-event.ts`, `./loop-graph.ts`, `./loop-graph-query.ts`, `./planning/steering.ts`, `./repo-scope.ts`, `./types.ts`, `../planes/nats.ts`, and `../planes/superset.ts`. The daemon files invoke `spacetime` CLI processes via `execFile` and, in `packages/mcp-server/src/spacetime-presence-events.ts`, raw NATS sockets.

## Review notes

Check that changes to `packages/mcp-server/src/spacetime-presence.ts` preserve emit-before-state-advance ordering, close-stamp persistence, quarantine handling, zombie reconciliation, and resync behaviour. Check that `packages/mcp-server/src/spacetime-presence-events.ts` keeps the `null`-on-failure contract, inbound cap, and credential gating. Check `packages/mcp-server/src/sql-literal.ts` under both backslash readings, `packages/mcp-server/src/state-ingest.ts` for last-good preservation on failure paths, and `packages/mcp-server/src/superset/routes.ts` for the `Object.hasOwn` dashboard gate, http(s)-only embed handling, and status mapping in `ALERT_STATUS`.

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

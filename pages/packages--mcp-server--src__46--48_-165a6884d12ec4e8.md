<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/48)","sourcesHash":"8e29b744d7976c307f4164ab557d56d1b779657dcfb912ff55843d03bfb61909","sourceSha":"287e1654255cd5db1142104f800045c9c5cb7a00","sources":["packages/mcp-server/src/soak.testkit.ts","packages/mcp-server/src/spacetime-presence-events.ts","packages/mcp-server/src/spacetime-presence-run.ts","packages/mcp-server/src/spacetime-presence-subscribe.ts","packages/mcp-server/src/spacetime-presence.ts","packages/mcp-server/src/state-freshness.ts","packages/mcp-server/src/state-ingest.ts","packages/mcp-server/src/state-reflect.ts","packages/mcp-server/src/steering-messaging.ts","packages/mcp-server/src/steering-phase.ts","packages/mcp-server/src/subgraph-library.ts","packages/mcp-server/src/superset/alert-bridge.ts","packages/mcp-server/src/superset/fake-superset.test-support.ts","packages/mcp-server/src/superset/roles.ts","packages/mcp-server/src/superset/routes.ts","packages/mcp-server/src/superset/sign-in.ts"]} -->
# packages/mcp-server/src (46/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice contains soak-test fakes, the SpacetimeDB presence mirror and NATS publisher, STATE freshness and ingest helpers, steering extensions, the subgraph library, and Superset alert and view integration.

## Interface

- `packages/mcp-server/src/soak.testkit.ts` exports `SoakClock`, `SoakLedger`, `SoakRpc`, `SoakChain`, `SoakIndex`, `SoakRedis`, `SoakClock`, `makeFakes`, `boot`, `shutdown`, `consistencyReaders`, `measure`, `violations`, `CAPS`, `HandleTracker`, `seedWorktree`, and `mutateWorktree`; no caller is shown in the given sources.
- `packages/mcp-server/src/spacetime-presence.ts` exports `PresenceMirror`, `discoverLiveSessions`, `parseSessionRows`, `readFileRecord`, `writeFileRecord`, `listFileRecords`, `isSafeSessionId`, `sessionIdFromFileName`, subject constants, and the `LiveSession`, `FileRecord`, `SpacetimePort`, `EventPort`, and `PresencePorts` types.
- `packages/mcp-server/src/spacetime-presence-events.ts` exports `endpointFromUrl`, `resolveEndpoint`, `infoEntitlesCredential`, `publishJetStream`, `MAX_INBOUND_BYTES`, `NatsEndpoint`, and `PublishAck`. `packages/mcp-server/src/spacetime-presence-run.ts` calls `resolveEndpoint` and `publishJetStream` in `createEventPort`, and calls `PresenceMirror`, `discoverLiveSessions`, `parseSessionRows`, and `isSafeSessionId` through `createCliSpacetimePort` and `main`.
- `packages/mcp-server/src/spacetime-presence-subscribe.ts` exports `parseIntervalMs`, `parseRows`, and `LIST_SESSIONS_SQL`; its `main` polls through `execFile`.
- `packages/mcp-server/src/state-freshness.ts` exports `computeStateFreshnessLag` and `STATE_FRESHNESS_STALE_AFTER_S`. `packages/mcp-server/src/state-ingest.ts` exports `ingestStateReflectDocument`, `fileStateIngestStore`, `stateReflectDocumentName`, `emptyStateIngestFile`, and related types. `packages/mcp-server/src/state-reflect.ts` exports `buildStateReflectEvent`, `isStateReflectPath`, `summaryPhaseOf`, and `STATE_REFLECT_BODY_MAX`.
- `packages/mcp-server/src/steering-messaging.ts` exports `MessageIndex`, `buildReceipts`, `receiptBody`, `steeringMessagingFromEnv`, and message action constants. `packages/mcp-server/src/steering-phase.ts` exports `PhaseBoard`, `parseBoundary`, `boundaryMatches`, `parseRequires`, `framedBody`, `evaluatePreconditions`, `nodeStateFromRows`, `foldPhaseNotes`, `listView`, and `steeringPhasesFromEnv`.
- `packages/mcp-server/src/subgraph-library.ts` exports `parsePublishInput`, `parseNameInput`, `parseInstantiateInput`, `foldLibrary`, `renameNode`, `instantiateTemplate`, and `subgraphFromEnv`.
- `packages/mcp-server/src/superset/alert-bridge.ts` exports `SupersetAlertBridge` and `supersetAlertPayload`; `packages/mcp-server/src/superset/roles.ts` exports `supersetRoleFor` and `mayReadDataset`; `packages/mcp-server/src/superset/routes.ts` exports `alertRoute`, `viewRoute`, and `renderView`; `packages/mcp-server/src/superset/sign-in.ts` exports `isSupersetWebhook`, `offersBrowserSignIn`, and `effectiveAuthorization`; `packages/mcp-server/src/superset/fake-superset.test-support.ts` exports `fakeSuperset`.

## Contracts

- `SoakClock.set` throws when moving backwards. `SoakLedger.setDown` makes reads and writes throw through `failInsert` and `failQuery`; `SoakIndex.add` throws on duplicate ids and `markMemoryForgotten` throws for a non-marker.
- `endpointFromUrl` returns `null` for non-`nats:`/`tls:`/`nats+tls:` protocols, missing host, invalid port, and plaintext non-loopback hosts. `infoEntitlesCredential` returns `true` for TLS or credential-free endpoints, otherwise requires parsed INFO with `auth_required === true` and non-empty `server_id`/`id` and `server_name`/`name`. `publishJetStream` resolves `null` on error, close, timeout, oversized inbound data, malformed MSG framing, `-ERR`, or a PUBACK without string `stream` and numeric `seq`; it resolves the ack only for its inbox sid.
- `PresenceMirror.cycle` catches failures and returns `mirrorOk: false` instead of throwing. It closes known sessions after `closeAfterMisses` misses, quarantines unsafe DB-row ids in state, and `emit` throws when `publish` returns `null`. `writeFileRecord` throws for an unsafe `session_id`; `readFileRecord` returns `null` for unsafe, missing, malformed, or mismatched records; `discoverLiveSessions` skips candidates failing existence, file-type, uid, cap, or header-id checks in the shown code.
- `computeStateFreshnessLag` returns `lagSeconds: null` and `stale: false` when no finite candidate or finite `nowMs` exists, clamps negative lag to `0`, and sets `stale` only above 300 seconds. `ingestStateReflectDocument` returns `{ok: false}` outcomes instead of throwing, refuses blank name/content and failed T0 provenance, and retries conflicts with bounded `BUSY_BACKOFF_MS`. `buildStateReflectEvent` returns coded `{ok: false}` results for non-trigger paths, blank lineage fields, and empty bodies, and truncates redacted bodies over 8192 characters.
- `MessageIndex.remember` evicts least-recently inserted entries beyond 2000; `firstDelivery` returns `true` once per known id. `PhaseBoard.stage` refuses duplicates, 500 board entries, and 10 items per target; `due` excludes expired items. `foldLibrary` keeps the newest entry per name and skips entries with zero nodes, over 200 nodes, or over 500 edges. `SupersetAlertBridge.deliver` returns `malformed`, `nats-off`, `repeat`, `published`, or `not-published` and deduplicates by body digest within 300000 ms up to 1000 remembered entries. `alertRoute` and `viewRoute` return 404 when `plane` is `null` and 401 when the caller surface is `null`, empty, or `anonymous`.

## Connections

- `packages/mcp-server/src/soak.testkit.ts` depends on `bun:test`, Node `fs`/`path`, `@​substrate/ledger`, `../../worktree-snapshot/src/testkit.ts`, and sibling modules including `service.ts`, `cache.ts`, `config.ts`, `consistency-verify.ts`, `consistency-run.ts`, `greptime.ts`, `hindsight-fake.ts`, `planes/hindsight.ts`, and `session-rollback.testkit.ts`.
- The presence files depend on Node `net`, `tls`, `crypto`, `child_process`, `fs`, `os`, and `path`, and on each other as wired in `packages/mcp-server/src/spacetime-presence-run.ts`.
- `packages/mcp-server/src/state-ingest.ts` depends on `planes/lightrag.ts`, `redact.ts`, `t0-provenance.ts`, and `config.ts`. `packages/mcp-server/src/steering-phase.ts` depends on `loop-event.ts`, `loop-graph.ts`, `loop-graph-query.ts`, `planning/steering.ts`, `redact.ts`, and `repo-scope.ts`. The Superset files depend on `planes/nats.ts` and `planes/superset.ts` types.

## Review notes

- Check changes to private-field names read by `privateMap` and `privateSize`, timer creation through globals tracked by `HandleTracker`, and caps in `CAPS` against `measure`.
- Check endpoint parsing, INFO gating, MSG size limits, and timeout clearing in `publishJetStream` together; check `isSafeSessionId` use at file-record, discovery, mirror, and CLI-port boundaries.
- Check `PresenceMirror` state transitions for `outage`, `episodeStartedAt`, `fallbackEmitted`, `quarantined`, `startupReconciled`, and `closeStamp` persistence order around emits, closes, and `saveState`.
- Check freshness, ingest, and reflect changes for the never-throw return shapes, redaction before truncation, and bounded retries; check steering and subgraph parsers for cap, regex, and fold-order changes; check Superset dedupe timing, role view lists, route status mapping, and Basic credential comparison.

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

- `packages/mcp-server/src/soak.testkit.ts`
- `packages/mcp-server/src/spacetime-presence-events.ts`
- `packages/mcp-server/src/spacetime-presence-run.ts`
- `packages/mcp-server/src/spacetime-presence-subscribe.ts`
- `packages/mcp-server/src/spacetime-presence.ts`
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

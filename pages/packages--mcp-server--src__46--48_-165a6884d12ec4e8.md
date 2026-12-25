<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/48)","sourcesHash":"821f2cc98230abb46d442f5a3a0de65e9ed059548c4a1b4d439ad43f14b34ef5","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/mcp-server/src/soak.testkit.ts","packages/mcp-server/src/spacetime-presence-events.ts","packages/mcp-server/src/spacetime-presence-run.ts","packages/mcp-server/src/spacetime-presence-subscribe.ts","packages/mcp-server/src/spacetime-presence.ts","packages/mcp-server/src/state-freshness.ts","packages/mcp-server/src/state-ingest.ts","packages/mcp-server/src/state-reflect.ts","packages/mcp-server/src/steering-messaging.ts","packages/mcp-server/src/steering-phase.ts","packages/mcp-server/src/subgraph-library.ts","packages/mcp-server/src/superset/alert-bridge.ts","packages/mcp-server/src/superset/fake-superset.test-support.ts","packages/mcp-server/src/superset/roles.ts","packages/mcp-server/src/superset/routes.ts","packages/mcp-server/src/superset/sign-in.ts"]} -->
# packages/mcp-server/src (46/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides test fakes for long soak runs, a SpacetimeDB presence mirror with JetStream events, STATE freshness and ingest logic, steering extensions, a subgraph library, and Superset alert and dashboard integration in `packages/mcp-server/src`.

## Interface

`packages/mcp-server/src/soak.testkit.ts` exports `SoakClock`, `SoakLedger`, `SoakRpc`, `SoakChain`, `SoakIndex`, `SoakRedis`, `makeFakes`, `boot`, `shutdown`, `consistencyReaders`, `CAPS`, `measure`, `violations`, `HandleTracker`, `seedWorktree`, and `mutateWorktree`; `boot` constructs `Substrate` with fakes and an MCP harness, and `shutdown` calls its stop, drain, and close methods. `packages/mcp-server/src/spacetime-presence-events.ts` exports `endpointFromUrl`, `resolveEndpoint`, `infoEntitlesCredential`, and `publishJetStream`, called by `createEventPort` in `packages/mcp-server/src/spacetime-presence-run.ts`. That runner also exports `parseIntervalMs`, `LIST_OPEN_SESSIONS_SQL`, `DISABLED_EVENTS_ACK`, `createEventPort`, and `createCliSpacetimePort`, and its `main` drives `PresenceMirror.cycle` from `packages/mcp-server/src/spacetime-presence.ts`. `packages/mcp-server/src/spacetime-presence-subscribe.ts` exports `parseIntervalMs`, `parseRows`, and `LIST_SESSIONS_SQL` and polls via the `spacetime` CLI when run as main. `packages/mcp-server/src/state-freshness.ts` exports `STATE_FRESHNESS_STALE_AFTER_S` and `computeStateFreshnessLag`. `packages/mcp-server/src/state-ingest.ts` exports `stateReflectDocumentName`, `emptyStateIngestFile`, `fileStateIngestStore`, and `ingestStateReflectDocument`. `packages/mcp-server/src/state-reflect.ts` exports `isStateReflectPath`, `summaryPhaseOf`, and `buildStateReflectEvent`. `packages/mcp-server/src/steering-messaging.ts` exports `MessageIndex`, `buildReceipts`, and `receiptBody`; `packages/mcp-server/src/steering-phase.ts` exports `parseBoundary`, `boundaryMatches`, `parseRequires`, `framedBody`, `PhaseBoard`, `evaluatePreconditions`, `nodeStateFromRows`, `foldPhaseNotes`, and `listView`. `packages/mcp-server/src/subgraph-library.ts` exports the publish, name, and instantiate parsers plus `foldLibrary`, `renameNode`, and `instantiateTemplate`. The Superset files export `SupersetAlertBridge` and `supersetAlertPayload` in `packages/mcp-server/src/superset/alert-bridge.ts`, role tables and checks in `packages/mcp-server/src/superset/roles.ts`, `alertRoute`, `viewRoute`, and `renderView` in `packages/mcp-server/src/superset/routes.ts`, Basic-auth helpers in `packages/mcp-server/src/superset/sign-in.ts`, and `fakeSuperset` in `packages/mcp-server/src/superset/fake-superset.test-support.ts`.

## Contracts

`SoakClock.set` throws on backward movement. `SoakIndex.add` throws on duplicate ids, and `privateMap` and `privateSize` in `packages/mcp-server/src/soak.testkit.ts` throw when reflected fields are not `Map` or `Set`. `endpointFromUrl` returns null for non-NATS schemes, missing hosts, invalid ports, and plaintext non-loopback hosts; `publishJetStream` resolves null on errors, timeouts, oversized or malformed input, and missing PUBACK fields, and resolves an ack only for string `stream` and numeric `seq`. `PresenceMirror.cycle` catches failures, updates file records first, and returns `mirrorOk: false` instead of throwing. `computeStateFreshnessLag`, `isStateReflectPath`, `summaryPhaseOf`, and `buildStateReflectEvent` return structured unknown or failure results rather than throwing. `ingestStateReflectDocument` returns `ok: false` outcomes, preserves last-good on failure, and bounds busy retries by `BUSY_BACKOFF_MS`. `MessageIndex` evicts beyond 2000 entries, and `firstDelivery` returns true only once per known message. `PhaseBoard.stage` rejects duplicates and enforces board and per-target caps; `due` excludes expired items. `foldLibrary` skips malformed, empty, or oversized publishes and keeps the newest entry per name. `SupersetAlertBridge.deliver` returns outcome strings, deduplicates identical bodies within `REPEAT_WINDOW_MS`, and caps remembered deliveries. Superset routes return 404 when `plane` is null and 401 for null, empty, or `anonymous` surfaces.

## Connections

The soak kit depends on Bun test time control, Node filesystem APIs, `@​substrate/ledger`, and sibling testkits and service modules. Presence code depends on Node `net`, `tls`, `child_process`, and filesystem APIs. STATE ingest depends on the LightRAG plane functions, `redact`, and T0 provenance validation. Steering phase code depends on loop-event, loop-graph, steering, and redaction modules. The Superset bridge depends on `NatsPlane.publish`; routes depend on `SupersetPlane.guestView` and the alert bridge.

## Review notes

Check timer cleanup in `publishJetStream` and `HandleTracker` when changing async paths. Check safe-id, loopback, credential-entitlement, and CLI-argument handling when changing presence discovery or ports. Check caps, expiry, ordering, and dedupe keys when changing soak, steering, subgraph, or alert code. Check redaction, HTML escaping, embed-origin validation, CSP headers, and Basic-auth comparisons when changing STATE reflection or Superset routes.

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

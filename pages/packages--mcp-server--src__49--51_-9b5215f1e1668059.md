<!-- openwiki:v1 {"module":"packages/mcp-server/src (49/51)","sourcesHash":"72c2dc50b73b70b09fc7b86b6c50e982c1328d7d14fd0820a222df07f0f4624f","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/spacetime-presence-events.ts","packages/mcp-server/src/spacetime-presence-run.ts","packages/mcp-server/src/spacetime-presence-subscribe.ts","packages/mcp-server/src/spacetime-presence.ts","packages/mcp-server/src/sql-literal.ts","packages/mcp-server/src/state-freshness.ts","packages/mcp-server/src/state-ingest.ts","packages/mcp-server/src/state-reflect.ts","packages/mcp-server/src/steering-messaging.ts","packages/mcp-server/src/steering-phase.ts","packages/mcp-server/src/subgraph-library.ts","packages/mcp-server/src/superset/alert-bridge.ts","packages/mcp-server/src/superset/fake-superset.test-support.ts","packages/mcp-server/src/superset/roles.ts","packages/mcp-server/src/superset/routes.ts","packages/mcp-server/src/superset/sign-in.ts","packages/mcp-server/src/t0-provenance.ts","packages/mcp-server/src/tailnet-tei-config.ts"]} -->
# packages/mcp-server/src (49/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice implements presence mirroring to SpacetimeDB and JetStream, STATE freshness and ingest helpers, steering and subgraph utilities, Superset alert and view routes, and configuration guards for SQL, T0 provenance, and tailnet embeddings.

## Interface

- `packages/mcp-server/src/spacetime-presence.ts` exports `discoverLiveSessions`, `parseSessionRows`, `readFileRecord`, `writeFileRecord`, `listFileRecords`, `isSafeSessionId`, `sessionIdFromFileName`, `PresenceMirror`, subject constants, and the `LiveSession`, `FileRecord`, `SpacetimePort`, `EventPort`, and `CycleReport` types. `packages/mcp-server/src/spacetime-presence-run.ts` wires it through `createEventPort`, `createCliSpacetimePort`, and `parseIntervalMs`; `packages/mcp-server/src/spacetime-presence-events.ts` exports `endpointFromUrl`, `resolveEndpoint`, `infoEntitlesCredential`, and `publishJetStream`.
- `packages/mcp-server/src/spacetime-presence-subscribe.ts` exports its own `parseIntervalMs`, `parseRows`, and `LIST_SESSIONS_SQL`.
- `packages/mcp-server/src/sql-literal.ts` exports `AppendOnlyViolation`, `assertAppendOnly`, and `quote`. `packages/mcp-server/src/state-freshness.ts` exports `STATE_FRESHNESS_STALE_AFTER_S` and `computeStateFreshnessLag`. `packages/mcp-server/src/state-reflect.ts` exports `isStateReflectPath`, `summaryPhaseOf`, and `buildStateReflectEvent`. `packages/mcp-server/src/state-ingest.ts` exports `stateReflectDocumentName`, `emptyStateIngestFile`, `fileStateIngestStore`, and `ingestStateReflectDocument`.
- `packages/mcp-server/src/t0-provenance.ts` exports `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, and `authorizeT0Supersede`.
- `packages/mcp-server/src/steering-messaging.ts` exports `MessageIndex`, `buildReceipts`, and `receiptBody`; `packages/mcp-server/src/steering-phase.ts` exports `parseBoundary`, `parseRequires`, `framedBody`, `PhaseBoard`, `evaluatePreconditions`, `nodeStateFromRows`, `foldPhaseNotes`, and `listView`; `packages/mcp-server/src/subgraph-library.ts` exports `parsePublishInput`, `parseNameInput`, `parseInstantiateInput`, `foldLibrary`, `renameNode`, and `instantiateTemplate`.
- `packages/mcp-server/src/superset/alert-bridge.ts` exports `supersetAlertPayload` and `SupersetAlertBridge`; `packages/mcp-server/src/superset/roles.ts` exports `supersetRoleFor` and `mayReadDataset`; `packages/mcp-server/src/superset/routes.ts` exports `alertRoute`, `viewRoute`, and `renderView`; `packages/mcp-server/src/superset/sign-in.ts` exports `isSupersetWebhook`, `offersBrowserSignIn`, and `effectiveAuthorization`; `packages/mcp-server/src/superset/fake-superset.test-support.ts` exports `fakeSuperset`.
- `packages/mcp-server/src/tailnet-tei-config.ts` exports `isTailnetIpv4`, `parseTailnetTeiConfig`, and `tailnetToTeiConfig`.

## Contracts

- `publishJetStream` in `packages/mcp-server/src/spacetime-presence-events.ts` resolves `null` on socket error, close, timeout, oversized or malformed inbound data, `-ERR`, unentitled credentials, or a non-`{stream, seq}` ack; `endpointFromUrl` returns `null` for non-`nats:`/`tls:`/`nats+tls:` URLs, missing hosts, invalid ports, and non-loopback plaintext hosts.
- `PresenceMirror.cycle` in `packages/mcp-server/src/spacetime-presence.ts` writes file records before mirror calls, throws internally when `emit` receives a `null` ack, catches failures into an outage report, quarantines unsafe database-row ids instead of retrying their close, and closes absent sessions only after `closeAfterMisses` misses. `readFileRecord` returns `null` for unsafe ids, missing files, malformed JSON, mismatched ids, or invalid fields; `writeFileRecord` throws on unsafe ids.
- `assertAppendOnly` in `packages/mcp-server/src/sql-literal.ts` throws `AppendOnlyViolation` for batched statements or verbs outside `select`, `insert`, `create`, `show`, `describe`, `explain`, `with`, checking structure under both backslash-escape readings; `quote` maps `null` and non-finite numbers to `NULL`.
- `computeStateFreshnessLag`, `buildStateReflectEvent`, `ingestStateReflectDocument`, and the `authorizeT0*` functions in their respective files return structured failure values instead of throwing to callers. `SupersetAlertBridge.deliver` in `packages/mcp-server/src/superset/alert-bridge.ts` deduplicates by body digest inside `REPEAT_WINDOW_MS` and returns outcome strings including `malformed`, `nats-off`, and `not-published`.

## Connections

- `packages/mcp-server/src/spacetime-presence-run.ts` depends on `node:child_process` for the `spacetime` CLI, on `packages/mcp-server/src/spacetime-presence-events.ts` for publishing, and on `packages/mcp-server/src/spacetime-presence.ts` for discovery and mirroring. `packages/mcp-server/src/spacetime-presence-subscribe.ts` also shells out to the CLI.
- `packages/mcp-server/src/state-ingest.ts` imports LightRAG operations from the shown import of `./planes/lightrag.ts`, plus `redact` and `validateT0Provenance`. `packages/mcp-server/src/steering-phase.ts` imports loop types and projections from `./loop-event.ts`, `./loop-graph.ts`, and `./loop-graph-query.ts`, and steering limits from `./planning/steering.ts`. `packages/mcp-server/src/superset/alert-bridge.ts` depends on the `NatsPlane` type from `../planes/nats.ts`; `packages/mcp-server/src/superset/routes.ts` depends on `SupersetPlane` from `../planes/superset.ts`. `packages/mcp-server/src/tailnet-tei-config.ts` imports TEI defaults and types from `./config.ts`.

## Review notes

- Check changes to session-id validation, file-record paths, `/proc` discovery trust checks, and CLI argument construction in `packages/mcp-server/src/spacetime-presence.ts` and `packages/mcp-server/src/spacetime-presence-run.ts` together.
- Check dedupe keys, ack handling, timeout and buffer limits, and credential gating in `packages/mcp-server/src/spacetime-presence-events.ts` whenever publishing or endpoint parsing changes.
- Check the two-reading scan in `packages/mcp-server/src/sql-literal.ts` and provenance field checks in `packages/mcp-server/src/t0-provenance.ts` for bypasses via comments, quoted identifiers, escapes, and malformed input.
- Check caps, expiry, eviction, and ordering in `packages/mcp-server/src/steering-messaging.ts`, `packages/mcp-server/src/steering-phase.ts`, and `packages/mcp-server/src/subgraph-library.ts`.
- Check that `packages/mcp-server/src/superset/routes.ts` and `packages/mcp-server/src/superset/sign-in.ts` keep authentication, dashboard allowlisting, HTML escaping, CSP, and embed-origin checks aligned, and that `packages/mcp-server/src/tailnet-tei-config.ts` still rejects non-tailnet plaintext `http` URLs.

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

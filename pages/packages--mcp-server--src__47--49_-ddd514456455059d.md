<!-- openwiki:v1 {"module":"packages/mcp-server/src (47/49)","sourcesHash":"8e29b744d7976c307f4164ab557d56d1b779657dcfb912ff55843d03bfb61909","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/soak.testkit.ts","packages/mcp-server/src/spacetime-presence-events.ts","packages/mcp-server/src/spacetime-presence-run.ts","packages/mcp-server/src/spacetime-presence-subscribe.ts","packages/mcp-server/src/spacetime-presence.ts","packages/mcp-server/src/state-freshness.ts","packages/mcp-server/src/state-ingest.ts","packages/mcp-server/src/state-reflect.ts","packages/mcp-server/src/steering-messaging.ts","packages/mcp-server/src/steering-phase.ts","packages/mcp-server/src/subgraph-library.ts","packages/mcp-server/src/superset/alert-bridge.ts","packages/mcp-server/src/superset/fake-superset.test-support.ts","packages/mcp-server/src/superset/roles.ts","packages/mcp-server/src/superset/routes.ts","packages/mcp-server/src/superset/sign-in.ts"]} -->
# packages/mcp-server/src (47/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides soak-test fakes, a SpacetimeDB presence mirror with JetStream events, STATE freshness and ingest helpers, steering extensions, a subgraph library, and Superset alert and view routes.

## Interface

- `packages/mcp-server/src/soak.testkit.ts` exports `SoakClock`, `SoakLedger`, `SoakRpc`, `SoakChain`, `SoakIndex`, `SoakRedis`, `makeFakes`, `boot`, `shutdown`, `ckptRequest`, `soakEntry`, `consistencyReaders`, `CAPS`, `measure`, `violations`, `journalStats`, `HandleTracker`, `seedWorktree`, and `mutateWorktree` for tests.
- `packages/mcp-server/src/spacetime-presence.ts` exports `PresenceMirror`, `discoverLiveSessions`, `parseSessionRows`, file-record readers and writers, `isSafeSessionId`, `sessionIdFromFileName`, subject constants, and port types. `packages/mcp-server/src/spacetime-presence-run.ts` wires them through `createEventPort` and `createCliSpacetimePort`; `packages/mcp-server/src/spacetime-presence-subscribe.ts` exports `parseRows` and `LIST_SESSIONS_SQL` for its polling reader.
- `packages/mcp-server/src/spacetime-presence-events.ts` exports `endpointFromUrl`, `resolveEndpoint`, `infoEntitlesCredential`, `publishJetStream`, `NatsEndpoint`, `PublishAck`, and `MAX_INBOUND_BYTES`.
- `packages/mcp-server/src/state-freshness.ts` exports `computeStateFreshnessLag` and `STATE_FRESHNESS_STALE_AFTER_S`; `packages/mcp-server/src/state-reflect.ts` exports `isStateReflectPath`, `summaryPhaseOf`, and `buildStateReflectEvent`; `packages/mcp-server/src/state-ingest.ts` exports `stateReflectDocumentName`, `fileStateIngestStore`, `emptyStateIngestFile`, and `ingestStateReflectDocument`.
- `packages/mcp-server/src/steering-messaging.ts` exports `steeringMessagingFromEnv`, `MessageIndex`, `buildReceipts`, and `receiptBody`. `packages/mcp-server/src/steering-phase.ts` exports `steeringPhasesFromEnv`, `parseBoundary`, `parseRequires`, `framedBody`, `PhaseBoard`, `evaluatePreconditions`, `nodeStateFromRows`, `foldPhaseNotes`, and `listView`.
- `packages/mcp-server/src/subgraph-library.ts` exports `subgraphFromEnv`, `parsePublishInput`, `parseNameInput`, `parseInstantiateInput`, `foldLibrary`, `renameNode`, and `instantiateTemplate`.
- `packages/mcp-server/src/superset/alert-bridge.ts` exports `supersetAlertPayload` and `SupersetAlertBridge`; `packages/mcp-server/src/superset/roles.ts` exports `SUPERSET_ROLES`, `supersetRoleFor`, and `mayReadDataset`; `packages/mcp-server/src/superset/routes.ts` exports `OPS_DASHBOARDS`, `alertRoute`, `viewRoute`, and `renderView`; `packages/mcp-server/src/superset/sign-in.ts` exports `isSupersetWebhook`, `offersBrowserSignIn`, and `effectiveAuthorization`. `packages/mcp-server/src/superset/fake-superset.test-support.ts` exports `fakeSuperset` for tests.

## Contracts

- `SoakClock.set` throws when moving backwards; `SoakLedger.setDown`, `SoakIndex.down`, and `SoakRpc.down` make reads or calls throw; `HandleTracker` throws on private fields that are no longer a `Map` or `Set`.
- `publishJetStream` resolves `null` on error, timeout, oversized or malformed inbound data, or unentitled credentials, and resolves only on a PUBACK with string `stream` and numeric `seq`. `endpointFromUrl` returns `null` for non-NATS protocols, missing hosts, invalid ports, or plaintext non-loopback hosts.
- `PresenceMirror.cycle` returns a `CycleReport` and does not throw from its outer path; it writes file records before mirror calls, emits before advancing open or close state, closes absent known sessions after `closeAfterMisses`, quarantines unsafe database ids without passing them onward, and retries fallback and resync emissions under episode-derived dedupe keys.
- `computeStateFreshnessLag` and `buildStateReflectEvent` do not throw; missing freshness inputs produce `lagSeconds: null`, future references clamp to zero, and invalid reflect inputs produce structured `ok: false` codes. `ingestStateReflectDocument` validates provenance and non-blank fields, handles same-name `409` conflicts with bounded backoff, replaces `last_good_state_reflect` only after upload, tracking, scan, and parse succeed, and otherwise records `last_attempt`.
- `MessageIndex` caps retention at `MESSAGE_INDEX_MAX` and records delivery once per id. `PhaseBoard.stage` refuses duplicates and items beyond per-target or board caps; `evaluatePreconditions` treats unavailable node state as unmet; `foldPhaseNotes` ignores malformed or closed rows when deriving open items.
- `foldLibrary` skips malformed or oversized publishes and keeps the newest entry per name; `instantiateTemplate` resets states to `null` and rewrites only node ids prefixed by the source graph. `SupersetAlertBridge.deliver` returns outcome strings instead of rejecting, shares one in-flight publish per body digest within `REPEAT_WINDOW_MS`, and retries after failed publishes. `alertRoute` and `viewRoute` return `404` when `plane` is `null` and `401` for null, empty, or `anonymous` surfaces.

## Connections

- `packages/mcp-server/src/soak.testkit.ts` builds on `FakeLedger`, `FakeIndex`, `connect`, and `fakeStores` from `packages/mcp-server/src/session-rollback.testkit.ts`, plus `Substrate`, `ReadThroughCache`, `HindsightFake`, and ledger helpers.
- The presence daemon calls the `spacetime` CLI through `execFile` and publishes through raw `node:net` or `node:tls` sockets; discovery reads `/proc` cmdlines, exe links, fd links, and session-file headers.
- State ingest calls LightRAG plane functions and `validateT0Provenance`; state reflect and freshness use `redact` and SHA-256 hashing. Steering modules depend on steering, loop-event, loop-graph, and redaction helpers. Superset routes depend on `SupersetPlane` guest views and `NatsPlane.publish`.

## Review notes

- Check timer, socket, and file cleanup in `publishJetStream`, `shutdown`, and `HandleTracker.uninstall`, and that caps in `CAPS` still match private field names read by `measure`.
- Check that any new session-id, path, dashboard, or embed-URL input still passes the local allowlist or shape checks in `packages/mcp-server/src/spacetime-presence.ts`, `packages/mcp-server/src/spacetime-presence-run.ts`, and `packages/mcp-server/src/superset/routes.ts` before reaching CLI arguments, file paths, or HTML.
- Check credential handling in `endpointFromUrl`, `infoEntitlesCredential`, and `packages/mcp-server/src/superset/sign-in.ts`, especially protocol, host, method, and path restrictions.
- Check retry and dedupe changes against `REPEAT_WINDOW_MS`, presence dedupe-key derivation, state-ingest backoff bounds, and the rule that failures do not advance mirror, last-good, or receipt state.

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

<!-- openwiki:v1 {"module":"packages/mcp-server/src (47/49)","sourcesHash":"5aa3ec58416bf483d6c12acf7091e34817047b6bef391f0b570a407e15fff8e9","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/soak.testkit.ts","packages/mcp-server/src/spacetime-presence-events.ts","packages/mcp-server/src/spacetime-presence-run.ts","packages/mcp-server/src/spacetime-presence-subscribe.ts","packages/mcp-server/src/spacetime-presence.ts","packages/mcp-server/src/state-freshness.ts","packages/mcp-server/src/state-ingest.ts","packages/mcp-server/src/state-reflect.ts","packages/mcp-server/src/steering-messaging.ts","packages/mcp-server/src/steering-phase.ts","packages/mcp-server/src/subgraph-library.ts","packages/mcp-server/src/superset/alert-bridge.ts","packages/mcp-server/src/superset/fake-superset.test-support.ts","packages/mcp-server/src/superset/roles.ts","packages/mcp-server/src/superset/routes.ts","packages/mcp-server/src/superset/sign-in.ts"]} -->
# packages/mcp-server/src (47/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides soak-test fakes, a SpacetimeDB presence mirror with NATS events, STATE freshness/ingest/reflection helpers, steering messaging and phase staging, a subgraph library, and Superset alert/view integration.

## Interface

- `packages/mcp-server/src/soak.testkit.ts`: exports `SoakClock`, `SoakLedger`, `SoakRpc`, `SoakChain`, `SoakIndex`, `SoakRedis`, `HandleTracker`, `makeFakes`, `boot`, `shutdown`, `consistencyReaders`, `measure`, `violations`, `CAPS`, `ckptRequest`, `soakEntry`, `seedWorktree`/`mutateWorktree`, imported only by tests in the shown code.
- `packages/mcp-server/src/spacetime-presence.ts`: exports `PresenceMirror`, `discoverLiveSessions`, `readFileRecord`, `writeFileRecord`, `listFileRecords`, `parseSessionRows`, `isSafeSessionId`, `sessionIdFromFileName`, subject constants, and port/record types. `packages/mcp-server/src/spacetime-presence-run.ts` wires `createCliSpacetimePort` and `createEventPort` into `PresenceMirror.cycle` and runs as daemon entry; `packages/mcp-server/src/spacetime-presence-subscribe.ts` is a standalone polling reader exporting `parseRows` and `parseIntervalMs`.
- `packages/mcp-server/src/spacetime-presence-events.ts`: exports `endpointFromUrl`, `resolveEndpoint`, `infoEntitlesCredential`, `publishJetStream`, `MAX_INBOUND_BYTES`; called by `createEventPort`.
- `packages/mcp-server/src/state-freshness.ts`: `computeStateFreshnessLag`, `STATE_FRESHNESS_STALE_AFTER_S`. `packages/mcp-server/src/state-reflect.ts`: `isStateReflectPath`, `summaryPhaseOf`, `buildStateReflectEvent`. `packages/mcp-server/src/state-ingest.ts`: `stateReflectDocumentName`, `fileStateIngestStore`, `ingestStateReflectDocument`, `emptyStateIngestFile`.
- `packages/mcp-server/src/steering-messaging.ts`: `MessageIndex`, `buildReceipts`, `receiptBody`, `steeringMessagingFromEnv`. `packages/mcp-server/src/steering-phase.ts`: `parseBoundary`, `parseRequires`, `framedBody`, `PhaseBoard`, `evaluatePreconditions`, `nodeStateFromRows`, `foldPhaseNotes`, `listView`, `steeringPhasesFromEnv`. `packages/mcp-server/src/subgraph-library.ts`: `parsePublishInput`, `parseNameInput`, `parseInstantiateInput`, `foldLibrary`, `renameNode`, `instantiateTemplate`, `subgraphFromEnv`.
- `packages/mcp-server/src/superset/alert-bridge.ts`: `supersetAlertPayload`, `SupersetAlertBridge`. `packages/mcp-server/src/superset/roles.ts`: `supersetRoleFor`, `mayReadDataset`, view/role tables. `packages/mcp-server/src/superset/routes.ts`: `alertRoute`, `viewRoute`, `renderView`, `OPS_DASHBOARDS`. `packages/mcp-server/src/superset/sign-in.ts`: `isSupersetWebhook`, `offersBrowserSignIn`, `effectiveAuthorization`. `packages/mcp-server/src/superset/fake-superset.test-support.ts`: `fakeSuperset` for tests.

## Contracts

- `SoakClock.set` throws on backward movement; `SoakLedger.setDown` makes reads/writes throw via `failInsert`/`failQuery`; `HandleTracker.install` throws if already installed and `privateMap`/`privateSize` throw if a measured field changes type.
- `publishJetStream` resolves `null` on socket error, close, timeout, oversized or malformed inbound data, `-ERR`, or failed credential gate, and resolves only on parsed `{stream, seq}` PUBACK; `endpointFromUrl` returns `null` for non-NATS protocols, missing host, invalid port, or non-loopback plaintext hosts; `infoEntitlesCredential` requires `auth_required:true` plus non-empty server id/name for credentialed plaintext.
- `PresenceMirror.cycle` catches errors internally and returns `mirrorOk:false`; file records are written before mirror calls; `writeFileRecord` throws on unsafe ids and `readFileRecord` returns `null` for unsafe, missing, mismatched, or malformed records.
- `computeStateFreshnessLag`, `isStateReflectPath`, `summaryPhaseOf`, and `buildStateReflectEvent` do not throw in shown code; missing freshness inputs return `lagSeconds:null, stale:false`; reflect requires a STATE/SUMMARY path, non-blank lineage, and non-blank body.
- `ingestStateReflectDocument` returns `{ok:false,...}` instead of throwing, updates `last_attempt` on failure exits, replaces `last_good_state_reflect` only after upload/track/scan/parse succeed, and bounds busy retries by `BUSY_BACKOFF_MS`.
- `PhaseBoard.stage` refuses `duplicate`, `board-full`, and `target-full`; `foldPhaseNotes` ignores malformed rows; `MessageIndex.remember` evicts oldest beyond `MESSAGE_INDEX_MAX`.
- `SupersetAlertBridge.deliver` never rejects in its shown publish handling and returns `malformed`, `nats-off`, `repeat`, `published`, or `not-published`; routes map those outcomes to fixed HTTP statuses and return 404 when `plane` is `null`.

## Connections

- Soak kit depends on `packages/worktree-snapshot/src/testkit.ts`, `@​substrate/ledger`, and sibling fakes/service/cache/consistency modules; no socket or sleep is performed by that file itself.
- Presence core uses Node filesystem/`/proc`; run/subscribe shells use `execFile` to a `spacetime` CLI; events use raw `node:net`/`node:tls` sockets.
- STATE ingest uses `planes/lightrag.ts`, `t0-provenance.ts`, `redact.ts`, and a file store; freshness/reflect use only crypto/redaction helpers shown.
- Steering/subgraph modules use `env-flag.ts`, loop/steering types, and `redact.ts`; Superset modules use `planes/nats.ts` and `planes/superset.ts` types.

## Review notes

- Check timer/socket cleanup in `publishJetStream`, `HandleTracker`, `boot`/`shutdown`, and the daemon loops when timeouts or shutdown change.
- Check any change to dedupe keys, quarantine handling, zombie-close reconciliation, or `closeStamp` persistence in `PresenceMirror`, since retries reuse persisted state.
- Check caps and eviction (`CAPS`, `MAX_DISCOVERED_SESSIONS`, `MESSAGE_INDEX_MAX`, `PHASE_BOARD_MAX`, `REPEAT_WINDOW_MS`) together with their consumers.
- Check Superset changes for payload minimisation, route caller checks, CSP/origin handling in `renderView`, and Basic-auth path/method scoping in `sign-in.ts`.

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

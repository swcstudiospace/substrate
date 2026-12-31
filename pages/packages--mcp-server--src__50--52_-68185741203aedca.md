<!-- openwiki:v1 {"module":"packages/mcp-server/src (50/52)","sourcesHash":"4748ee38460e58a12390b837d3de4419a684dac7a508617e72dc768d6f96cd39","sourceSha":"db5a24e411226400bc9c4bfcbebf11f32ab7cbb9","sources":["packages/mcp-server/src/soon-anchor.ts","packages/mcp-server/src/spacetime-presence-events.ts","packages/mcp-server/src/spacetime-presence-run.ts","packages/mcp-server/src/spacetime-presence-subscribe.ts","packages/mcp-server/src/spacetime-presence.ts","packages/mcp-server/src/sql-literal.ts","packages/mcp-server/src/state-freshness.ts","packages/mcp-server/src/state-ingest.ts","packages/mcp-server/src/state-reflect.ts","packages/mcp-server/src/steering-messaging.ts","packages/mcp-server/src/steering-phase.ts","packages/mcp-server/src/subgraph-library.ts","packages/mcp-server/src/superset/alert-bridge.ts","packages/mcp-server/src/superset/fake-superset.test-support.ts","packages/mcp-server/src/superset/roles.ts","packages/mcp-server/src/superset/routes.ts","packages/mcp-server/src/superset/sign-in.ts","packages/mcp-server/src/t0-provenance.ts","packages/mcp-server/src/tailnet-tei-config.ts"]} -->
# packages/mcp-server/src (50/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` mirrors devnet anchors and agent presence, guards ledger and provenance writes, handles STATE ingest/reflection and steering, and bridges Superset and tailnet embedding configuration.

## Interface

- `packages/mcp-server/src/soon-anchor.ts` exports `runSoonAnchorJob(deps)`, `SoonJobDeps`, and `SoonJobResult`; no caller is shown in the given source.
- `packages/mcp-server/src/spacetime-presence.ts` exports `PresenceMirror`, `discoverLiveSessions`, `readFileRecord`, `writeFileRecord`, `listFileRecords`, `parseSessionRows`, `sessionIdFromFileName`, `isSafeSessionId`, subject constants, and port/session types. `packages/mcp-server/src/spacetime-presence-run.ts` wires it to `createCliSpacetimePort` and `createEventPort`; the latter calls `publishJetStream` and `resolveEndpoint` from `packages/mcp-server/src/spacetime-presence-events.ts`, which also exports `endpointFromUrl`, `infoEntitlesCredential`, `PublishAck`, and `MAX_INBOUND_BYTES`.
- `packages/mcp-server/src/spacetime-presence-subscribe.ts` exports `parseIntervalMs`, `parseRows`, and `LIST_SESSIONS_SQL` and polls independently; nothing shown calls it from the mirror.
- `packages/mcp-server/src/sql-literal.ts` exports `AppendOnlyViolation`, `assertAppendOnly`, and `quote`.
- `packages/mcp-server/src/state-freshness.ts` exports `computeStateFreshnessLag` and `STATE_FRESHNESS_STALE_AFTER_S`; `packages/mcp-server/src/state-reflect.ts` exports `isStateReflectPath`, `summaryPhaseOf`, `buildStateReflectEvent`, and `STATE_REFLECT_BODY_MAX`; `packages/mcp-server/src/state-ingest.ts` exports `ingestStateReflectDocument`, `fileStateIngestStore`, `stateReflectDocumentName`, `emptyStateIngestFile`, and related types.
- `packages/mcp-server/src/steering-messaging.ts` exports `MessageIndex`, `buildReceipts`, `receiptBody`, `steeringMessagingFromEnv`, and action constants; `packages/mcp-server/src/steering-phase.ts` exports `PhaseBoard`, `parseBoundary`, `parseRequires`, `framedBody`, `boundaryMatches`, `evaluatePreconditions`, `nodeStateFromRows`, `foldPhaseNotes`, `listView`, and `steeringPhasesFromEnv`.
- `packages/mcp-server/src/subgraph-library.ts` exports `foldLibrary`, `instantiateTemplate`, `renameNode`, input parsers, and `subgraphFromEnv`.
- `packages/mcp-server/src/superset/alert-bridge.ts` exports `supersetAlertPayload` and `SupersetAlertBridge`; `packages/mcp-server/src/superset/roles.ts` exports `supersetRoleFor`, `mayReadDataset`, and role view lists; `packages/mcp-server/src/superset/routes.ts` exports `alertRoute`, `viewRoute`, `renderView`, `OPS_DASHBOARDS`, and `VIEW_LIFETIME_S`; `packages/mcp-server/src/superset/sign-in.ts` exports `isSupersetWebhook`, `offersBrowserSignIn`, and `effectiveAuthorization`. `packages/mcp-server/src/superset/fake-superset.test-support.ts` exports `fakeSuperset` for tests.
- `packages/mcp-server/src/t0-provenance.ts` exports `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, `authorizeT0Supersede`, and `isT0Kind`; `packages/mcp-server/src/tailnet-tei-config.ts` exports `parseTailnetTeiConfig`, `tailnetToTeiConfig`, and `isTailnetIpv4`.

## Contracts

- `runSoonAnchorJob` returns `{anchored, failed, refused?}` and catches failures into `failed`; a config problem or genesis mismatch returns `refused: true` before sending. It mirrors at most 24 differing hours from seven days and inserts a row only after a zero-exit send and parsed signature.
- `publishJetStream` resolves `null` on timeout, socket error, oversize or malformed input, `-ERR`, or missing ack fields; it resolves an ack only for `{stream: string, seq: number}` on its inbox. Plaintext endpoints are rejected unless loopback in `endpointFromUrl`, and `infoEntitlesCredential` requires `auth_required: true` plus server identity when a plaintext credential exists.
- `PresenceMirror.cycle` writes file records before mirror calls, catches errors into `mirrorOk: false`, requires non-null event acks before advancing open/close state, closes absent known sessions after two misses by default, quarantines unsafe database ids instead of passing them to the port, and caps discovery at 512.
- `assertAppendOnly` checks both backslash readings, rejects interior `;`, and allows only `select`, `insert`, `create`, `show`, `describe`, `explain`, and `with` as the first verb. `quote` returns `NULL` for null/non-finite numbers and doubles single quotes, optionally doubling backslashes.
- `computeStateFreshnessLag`, `buildStateReflectEvent`, T0 validators, and several parsers return structured failure values instead of throwing on invalid input. `ingestStateReflectDocument` validates provenance before upload, replaces last-good only after upload, id resolution, scan, and parse succeed, and stamps `last_attempt` on failure paths shown.
- Superset alert delivery dedupes by body digest for five minutes, shares an in-flight publish, and returns distinct outcomes for malformed, no-plane, repeat, admitted-refused, and publish-failed cases. `mayReadDataset` checks exact membership in the role's view list.

## Connections

- Shared internal dependencies include `./config.ts`, `./greptime.ts` types, `./redact.ts`, `./env-flag.ts`, `./loop-event.ts`, `./loop-graph.ts`, `./loop-graph-query.ts`, `./planning/steering.ts`, `./planes/lightrag.ts`, `./planes/nats.ts`, `./planes/superset.ts`, and `./repo-scope.ts` types.
- External/runtime dependencies shown are `@​substrate/ledger`, Node `node:fs`, `node:net`, `node:tls`, `node:crypto`, `node:child_process`, `node:path`, `node:os`, `/proc`, the `spacetime` CLI via `execFile`, and `Bun.serve`/`Bun.sleep` in test-support and ingest code.

## Review notes

- Check any change to caps, windows, TTLs, miss counts, byte limits, and dedupe-key construction against retry and duplicate behaviour.
- Check unsafe-id, path-join, CLI-argument, embed-URL, and SQL-structure changes for traversal, flag injection, scheme bypass, and batched-statement bypass under both backslash readings.
- Check event ordering: file-record writes, ack-before-state-advance, close stamps, quarantine persistence, and resync clearing must remain crash-consistent.
- Check credential paths: endpoint parsing, INFO entitlement, Basic parsing/comparison, redaction, and env-source selection must not widen accepted hosts, methods, paths, or surfaces.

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

- `packages/mcp-server/src/soon-anchor.ts`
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

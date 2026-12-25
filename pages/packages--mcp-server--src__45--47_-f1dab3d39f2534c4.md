<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/47)","sourcesHash":"6cf8aa0b5c95dd63da65c3f38948514fd8ac978024c73b4c8c613f90dc207f00","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/soak.testkit.ts","packages/mcp-server/src/state-freshness.ts","packages/mcp-server/src/state-ingest.ts","packages/mcp-server/src/state-reflect.ts","packages/mcp-server/src/steering-messaging.ts","packages/mcp-server/src/steering-phase.ts","packages/mcp-server/src/subgraph-library.ts","packages/mcp-server/src/superset/alert-bridge.ts","packages/mcp-server/src/superset/fake-superset.test-support.ts","packages/mcp-server/src/superset/roles.ts","packages/mcp-server/src/superset/routes.ts","packages/mcp-server/src/superset/sign-in.ts","packages/mcp-server/src/t0-provenance.ts","packages/mcp-server/src/tailnet-tei-config.ts","packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts"]} -->
# packages/mcp-server/src (45/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides test-only soak fakes plus pure or injected-I/O helpers for STATE freshness and ingest, steering extensions, subgraph templates, Superset routes, T0 provenance, tailnet embeddings, tandem recall, and teachables.

## Interface

- Test support: `packages/mcp-server/src/soak.testkit.ts` exports `SoakClock`, `SoakLedger`, `SoakRpc`, `SoakChain`, `SoakIndex`, `SoakRedis`, `makeFakes`, `boot`, `shutdown`, `consistencyReaders`, `measure`, `violations`, `CAPS`, `HandleTracker`, `seedWorktree`, and `mutateWorktree`; `packages/mcp-server/src/test-support.ts` exports `defined` and `withoutHindsightEnv`; `packages/mcp-server/src/teachable.fixtures.ts` exports the pinned `TeachableFixture` corpus.
- Pure logic: `packages/mcp-server/src/state-freshness.ts` exports `computeStateFreshnessLag` and `STATE_FRESHNESS_STALE_AFTER_S`; `packages/mcp-server/src/state-reflect.ts` exports `isStateReflectPath`, `summaryPhaseOf`, and `buildStateReflectEvent`; `packages/mcp-server/src/t0-provenance.ts` exports `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, and `authorizeT0Supersede`; `packages/mcp-server/src/tandem-recall.ts` exports `parseTandemOptions` and `mergeTandem`.
- Injected I/O: `packages/mcp-server/src/state-ingest.ts` exports `fileStateIngestStore` and `ingestStateReflectDocument`, taking config, fetch, and store arguments.
- Steering and library: `packages/mcp-server/src/steering-messaging.ts` exports `MessageIndex`, `buildReceipts`, and `receiptBody`; `packages/mcp-server/src/steering-phase.ts` exports `PhaseBoard`, `parseBoundary`, `parseRequires`, `framedBody`, `evaluatePreconditions`, and `foldPhaseNotes`; `packages/mcp-server/src/subgraph-library.ts` exports input parsers, `foldLibrary`, and `instantiateTemplate`.
- Superset and config: `packages/mcp-server/src/superset/alert-bridge.ts` exports `SupersetAlertBridge`; `packages/mcp-server/src/superset/roles.ts` exports `supersetRoleFor` and `mayReadDataset`; `packages/mcp-server/src/superset/routes.ts` exports `alertRoute`, `viewRoute`, and `renderView`; `packages/mcp-server/src/superset/sign-in.ts` exports Basic-auth helpers; `packages/mcp-server/src/tailnet-tei-config.ts` exports `parseTailnetTeiConfig` and `tailnetToTeiConfig`.
- Teachables: `packages/mcp-server/src/teachable.ts` exports `isTeachable`, `teachableSlug`, and `teachableEvent`.

## Contracts

- `SoakClock.set` throws on backward movement; `SoakLedger.setDown`, `SoakIndex.down`, and `SoakRpc.down` make reads or writes throw. `HandleTracker.outstanding` counts only production timers unless `includeTests` is set, classifying files under `packages/` excluding tests, testkits, and fakes.
- `computeStateFreshnessLag` never throws, clamps future references to zero lag, returns `lagSeconds: null` for missing inputs, and marks `stale` only above 300 seconds.
- `ingestStateReflectDocument` validates provenance and non-blank name/content before upload, deletes only a document found under the same name after a 409, retries with bounded backoff `[1000, 2000, 4000, 8000, 16000]`, stamps `last_attempt` on exits, replaces `last_good_state_reflect` only after track, scan, and parse succeed, and returns `{ ok: false }` rather than throwing.
- `buildStateReflectEvent` never throws, requires a STATE or SUMMARY path and non-blank lineage, redacts and caps the body at 8 KiB, and hashes the unredacted body.
- T0 functions never throw; unknown kinds, missing provenance fields, cross-scope reads without `sharedScope: true`, and supersede hash mismatches return structured codes.
- `MessageIndex` evicts least-recently-used entries above 2000; `PhaseBoard` refuses duplicates and caps at 500 total and 10 per target; expired or precondition-unmet phase items are not delivered. `foldPhaseNotes` and `foldLibrary` skip malformed rows.
- `SupersetAlertBridge.deliver` never rejects, deduplicates identical bodies for five minutes, and publishes only `{ alerts: 1, chart_id, dashboard_id }`. Superset routes return 404 when disabled and 401 without an authenticated surface; `mayReadDataset` allows only listed views.
- Tailnet parsing returns `disabled` only when URL and key are both absent, refuses partial or invalid configuration, permits plain HTTP only for IPv4 literals in `100.64.0.0/10`, and refuses loopback on port 8080 as `refused-overlap`.
- `mergeTandem` deduplicates by normalized-content digest and cross-origin source URL, ranks by reciprocal rank fusion with k=60, redacts and caps content, and preserves an origin floor when both origins are present.

## Connections

- Soak code depends on `packages/mcp-server/src/session-rollback.testkit.ts`, `packages/mcp-server/src/service.ts`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/consistency-verify.ts`, and the ledger package for hour and Merkle helpers.
- STATE ingest depends on `packages/mcp-server/src/planes/lightrag.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/t0-provenance.ts`.
- Steering depends on `packages/mcp-server/src/planning/steering.ts` and loop-graph modules; Superset depends on `packages/mcp-server/src/planes/nats.ts` and `packages/mcp-server/src/planes/superset.ts`.

## Review notes

- Check that any new timer, queue, map, journal file, or Redis key is reflected in `BoundedSizes` and `CAPS` in `packages/mcp-server/src/soak.testkit.ts`.
- Check redaction before storage or events in `packages/mcp-server/src/state-reflect.ts`, `packages/mcp-server/src/steering-phase.ts`, and `packages/mcp-server/src/tandem-recall.ts`, and that Superset payloads remain numbers-only.
- Check name, scope, hash, and identity validation when changing provenance, subgraph, teachable, or Superset role logic; several parsers silently skip malformed rows by design in the shown code.
- Check HTTP status mapping and embed-URL scheme handling in `packages/mcp-server/src/superset/routes.ts` together with credential handling in `packages/mcp-server/src/superset/sign-in.ts`.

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
- `packages/mcp-server/src/tandem-recall.ts`
- `packages/mcp-server/src/teachable.fixtures.ts`
- `packages/mcp-server/src/teachable.ts`
- `packages/mcp-server/src/test-support.ts`

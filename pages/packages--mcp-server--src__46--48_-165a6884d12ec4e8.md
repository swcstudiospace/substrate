<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/48)","sourcesHash":"6cf8aa0b5c95dd63da65c3f38948514fd8ac978024c73b4c8c613f90dc207f00","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/soak.testkit.ts","packages/mcp-server/src/state-freshness.ts","packages/mcp-server/src/state-ingest.ts","packages/mcp-server/src/state-reflect.ts","packages/mcp-server/src/steering-messaging.ts","packages/mcp-server/src/steering-phase.ts","packages/mcp-server/src/subgraph-library.ts","packages/mcp-server/src/superset/alert-bridge.ts","packages/mcp-server/src/superset/fake-superset.test-support.ts","packages/mcp-server/src/superset/roles.ts","packages/mcp-server/src/superset/routes.ts","packages/mcp-server/src/superset/sign-in.ts","packages/mcp-server/src/t0-provenance.ts","packages/mcp-server/src/tailnet-tei-config.ts","packages/mcp-server/src/tandem-recall.ts","packages/mcp-server/src/teachable.fixtures.ts","packages/mcp-server/src/teachable.ts","packages/mcp-server/src/test-support.ts"]} -->
# packages/mcp-server/src (46/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides test-only soak fixtures and mostly pure or dependency-injected helpers for STATE freshness and ingest, steering messages and phase delivery, subgraph templates, Superset integration, T0 provenance, tailnet embeddings, tandem recall, and teachables.

## Interface

- `packages/mcp-server/src/soak.testkit.ts` exports `SoakClock`, `SoakLedger`, `SoakRpc`, `SoakChain`, `SoakIndex`, `SoakRedis`, `makeFakes`, `boot`, `shutdown`, `consistencyReaders`, `measure`, `violations`, `CAPS`, `HandleTracker`, `ckptRequest`, `soakEntry`, and worktree seed/mutation helpers for tests using its fakes.
- `packages/mcp-server/src/state-freshness.ts` exports `STATE_FRESHNESS_STALE_AFTER_S` and `computeStateFreshnessLag`.
- `packages/mcp-server/src/state-ingest.ts` exports `stateReflectDocumentName`, `fileStateIngestStore`, `emptyStateIngestFile`, and `ingestStateReflectDocument`.
- `packages/mcp-server/src/state-reflect.ts` exports `isStateReflectPath`, `summaryPhaseOf`, and `buildStateReflectEvent`.
- `packages/mcp-server/src/steering-messaging.ts` exports `MessageIndex`, `buildReceipts`, `receiptBody`, action constants, and `steeringMessagingFromEnv`; `packages/mcp-server/src/steering-phase.ts` exports parsers, `framedBody`, `PhaseBoard`, `evaluatePreconditions`, `nodeStateFromRows`, `foldPhaseNotes`, and `listView`.
- `packages/mcp-server/src/subgraph-library.ts` exports input parsers, `foldLibrary`, `renameNode`, and `instantiateTemplate`.
- `packages/mcp-server/src/superset/alert-bridge.ts` exports `supersetAlertPayload` and `SupersetAlertBridge`; `packages/mcp-server/src/superset/roles.ts` exports role tables, `supersetRoleFor`, and `mayReadDataset`; `packages/mcp-server/src/superset/routes.ts` exports `alertRoute`, `viewRoute`, and `renderView`; `packages/mcp-server/src/superset/sign-in.ts` exports webhook and browser-sign-in helpers.
- `packages/mcp-server/src/t0-provenance.ts` exports `validateT0Provenance`, `authorizeT0Write`, `authorizeT0Read`, and `authorizeT0Supersede`; `packages/mcp-server/src/tailnet-tei-config.ts` exports `parseTailnetTeiConfig`, `isTailnetIpv4`, and `tailnetToTeiConfig`.
- `packages/mcp-server/src/tandem-recall.ts` exports `parseTandemOptions`, `normalizeTandemContent`, `tandemDigest`, and `mergeTandem`; `packages/mcp-server/src/teachable.ts` exports `isTeachable`, `teachableSlug`, and `teachableEvent`; `packages/mcp-server/src/test-support.ts` exports `defined` and `withoutHindsightEnv`.

## Contracts

- `SoakClock.set` rejects backward movement; `SoakLedger`, `SoakRpc`, and `SoakIndex` expose explicit failure switches, while `measure` compares structures against `CAPS` and `HandleTracker` reports production timers still outstanding.
- `computeStateFreshnessLag` returns a null lag and `stale: false` when no finite reference exists, clamps negative lag to zero, and marks stale only above 300 seconds.
- `ingestStateReflectDocument` validates provenance before uploading, rejects blank name or content, retries same-name conflicts through lookup and deletion with bounded waits, replaces last-good only after upload, tracking, scan, and parse succeed, and records failed attempts without replacing last-good.
- `buildStateReflectEvent` accepts only `.planning/STATE.md` or numbered phase `SUMMARY.md` paths, requires non-blank lineage and body, redacts and caps the body, and hashes the original body.
- `MessageIndex` caps remembered messages at 2000 and records first delivery once; `buildReceipts` uses earliest events per kind and adds acknowledgement only from an acknowledged record.
- `PhaseBoard` enforces duplicate, per-target, and total caps; expired items are excluded from `due`, and `evaluatePreconditions` blocks paused or refreshing sessions and unavailable node state.
- `foldLibrary` keeps the newest valid publish per name, rejects empty or oversized node sets, and `instantiateTemplate` resets states while rewriting only source-graph-prefixed node ids.
- `SupersetAlertBridge` deduplicates identical bodies within five minutes, shares concurrent publishes, retries after failed publishes, and returns outcome codes instead of rejecting.
- `authorizeT0Read` denies differing scopes unless `sharedScope === true`; `authorizeT0Supersede` requires the superseding hash to equal the current hash.
- `parseTailnetTeiConfig` returns `disabled` only when URL and key are both absent, refuses partial or invalid configuration, permits HTTP only for IPv4 addresses in `100.64.0.0/10`, and separately refuses loopback port `8080`.
- `mergeTandem` deduplicates by normalized-content digest and cross-origin source URL, ranks with reciprocal rank fusion, preserves an origin floor when both origins exist, caps output at 50, and caps redacted content at 1200 characters.

## Connections

- The soak kit depends on `bun:test`, Node filesystem APIs, `@​substrate/ledger`, the worktree snapshot testkit, `Substrate` from `packages/mcp-server/src/service.ts`, and fakes from `packages/mcp-server/src/session-rollback.testkit.ts`.
- STATE ingest calls LightRAG functions from `packages/mcp-server/src/planes/lightrag.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and provenance validation from `packages/mcp-server/src/t0-provenance.ts`.
- Steering phase code depends on loop types and graph projection/query modules, steering limits, and `redact`; tandem recall depends on `redact` and Node hashing.
- Superset code depends on the NATS and Superset plane types; routes receive injected `SupersetDoor` implementations rather than constructing planes.

## Review notes

- Check any change to caps, TTL clamps, retry counts, dedupe windows, and board limits against both boundary and overflow cases.
- Check redaction before persistence or transport in STATE ingest, STATE reflect, phase framing, tandem items, and Superset alert payloads.
- Check Superset route changes for the off-state 404, unauthenticated 401, dashboard allowlist, HTTP status mapping, CSP generation, and non-HTTP embed URL rejection.
- Check provenance, scope, hash, tailnet-address, and loopback-overlap changes for fail-closed behavior on malformed or partial input.
- Check soak fakes for hidden growth: query logs are cleared, but ledger events, anchors, chain hours, Redis values, and plane banks can still accumulate by design of the given code.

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

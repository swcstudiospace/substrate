# Phase 113: F11 ephemeral cache service — Plan

Worktree `/tmp/as-wave10`, branch `wave10/v112`. Evidence: `113-CONTEXT.md` in this directory; existing asset `packages/mcp-server/src/cache.ts` (`ReadThroughCache`, `cacheKey`/`snapshotKey`, generation keys, single-flight map, SWR/breaker seams).

## Target

`packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/cache-service.ts` (new: version-keyed key builder + bulk invalidate + chunked entry helpers over `ReadThroughCache`), `packages/mcp-server/src/memory-recall.ts` + `packages/mcp-server/src/recall-snapshot.ts` (recall call sites adopt the service), `packages/mcp-server/src/cache-service.test.ts` (new, fake-only), `packages/mcp-server/src/cache-service-chunk.test.ts` (new, fake-only); SUMMARY in this directory (`113-SUMMARY.md`).

## Task 1 — Tracer: version-keyed service + recall adoption (fake-only)

1. New `cache-service.ts`: `buildCacheKey({ scope, queryHash, stateVersion, generation })` → `scope:queryHash:stateVersion:gen` namespaced under `CACHE_PREFIX`, so a stale `stateVersion`/generation never hits; `getOrLoad` delegates to the existing `ReadThroughCache` single-flight path (concurrent identical loads share one backend call, losers wait — no new flight map); explicit `invalidate(filters)` for per-worktree/per-graph bulk invalidation via generation bump + prefix delete on the fake/plane; outage fallback: plane error/timeout → load from source of truth, record `bypass` metric, set `degraded: true` on the response (cache never authoritative, fail-open per established pattern).
2. Adopt in `memory-recall.ts` and `recall-snapshot.ts`: replace ad-hoc key/TTL logic at the F6 recall entry with the service call; F5 steering proposals read through the same service; F1/F2 state-version advances call `invalidate` (no new infrastructure — DragonflyDB semantics over the existing cache plane).
3. Tests (`cache-service.test.ts`, fake `CacheRedis` only — no sockets, no Dragonfly): version-mismatch is a miss; same-version is a hit; concurrent identical loads issue one backend call; bulk invalidate by worktree/graph drops exactly that scope; plane failure falls back to source with `bypass` + `degraded`.

## Task 2 — Oversized entries: by-reference + chunked fetch

1. In `cache-service.ts`: entries over the size cap are stored by reference — manifest entry `{ ref, chunks, byteSize }` plus `CHUNK_SIZE`-bounded chunk keys; fetch reassembles in order, verifies `byteSize`/digest, and any missing/corrupt chunk is a miss (load from source, never partial serve).
2. Tests (`cache-service-chunk.test.ts`, fake-only): small entry stays inline (no chunks); oversized entry round-trips through chunks; one dropped chunk → miss + source reload; chunk keys respect the version key (stale version never reassembles fresh chunks).

## Acceptance (fake-only harness)

- `bun test packages/mcp-server/src/cache-service.test.ts packages/mcp-server/src/cache-service-chunk.test.ts` green; no live Redis/Dragonfly in tests (fake `CacheRedis` injected into `ReadThroughCache`).
- Key shape `scope + queryHash + stateVersion + generation` pinned by test; generation bump and state-version advance both invalidate without deletes racing fresh writes.
- Single-flight: N concurrent identical `getOrLoad` calls → exactly 1 backend invocation in the fake's counter.
- Bulk `invalidate({ worktree })` / `invalidate({ graphId })` removes only that scope (other scopes still hit).
- Plane outage (fake throws/timeout) → source-of-truth value returned, `bypass` counted, `degraded: true`; cache loss never surfaces as data loss.
- Chunked entry: byte-identical round-trip; corrupt/missing chunk → miss, not partial data.
- No new infra, no new cache plane, no real-network tests.

## SUMMARY spec (113-SUMMARY.md)

Record: key schema + TTL/invalidation matrix (which generation key each class follows); single-flight guarantee and where it lives (reused `ReadThroughCache` map); bulk invalidation API surface; chunk threshold + chunk key layout; fallback contract (`bypass` metric name, `degraded` flag carrier); files changed; fake-only test commands and what each pins; deferred (multi-primary mesh stays out — pairwise semantics only, per CONTEXT).

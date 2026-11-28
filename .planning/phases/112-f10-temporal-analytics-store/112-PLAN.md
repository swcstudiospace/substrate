# Phase 112: F10 temporal analytics store — plan

**Context:** `112-CONTEXT.md` (windowed recency queries, staleness detection, out-of-order reconcile, retention with explicit archival; TimescaleDB semantics over existing stores, no new databases). Reuse: `greptime.ts` `agent_events` (`EVENT_COLUMNS:142`, append-mode dedupe, `event_ingest.ingested_at`), `memory-recall.ts` recency leg (`RecencySignal:128`, `recencyBoostForAgeMs:142`, `MAX_RECENCY_BOOST`), `fabric/episodic.ts` episodic records + `service.ts` `recordEpisode:3234`/`listEpisodes:3252`. Patterns: idempotent upserts; fail-open reads with degraded flags (fabric style, Phase 84 `memory-fabric.ts`); fake-only tests, no live planes. Consumers: F2 graph scoring (recency), F6 recall (temporal boost), F5 steering effectiveness.

## Task 1 — `fabric/temporal-analytics.ts`: fact upsert + windowed queries (tracer)

New `packages/mcp-server/src/fabric/temporal-analytics.ts` (pure logic over an injected port, like `fabric/memory-fabric.ts` — no fetch/SQL in this file):

- `TemporalFact { fact_id, kind, occurred_at, ingested_at, version, payload }` — kinds: `state_version`, `recall_hit`, `recall_miss`, `steer_applied`, `steer_rejected`, `steer_reverted`, `lesson_reuse`. `occurred_at` (event time) and `ingested_at` (collector clock) stored separately for clock skew.
- `TemporalStore` port: `upsert(fact)` / `factsInWindow({ kind?, from, to })`. Late/out-of-order events **upsert by `(fact_id, version)`** — same version twice is a no-op, newer version replaces, never a dupe row.
- Queries (all over `factsInWindow`, all pure): `windowedCounts({ kind, windowMs, buckets })` → per-bucket counts; `recencyRank(hits)` → best-first sort reusing `recencyBoostForAgeMs` from `memory-recall.ts` (bounded `MAX_RECENCY_BOOST`, no reimplementation); `stalenessFlags({ maxAgeMs })` → `{ fact_id, ageMs, stale }`; `steeringEffectiveness()` → applied/rejected/reverted counts + applied ratio.
- Fail-open: store errors degrade (`{ degraded, reason }`), never throw; unconfigured store is an empty leg.

Acceptance: `fabric/temporal-analytics.test.ts` (fakes only) — occurred/ingested skew preserved; same-version re-upsert is a no-op, newer version wins; windowed counts bucket correctly across a window boundary; recency rank orders fresh-first with the shared boost function; staleness flags fire past `maxAgeMs`; steering ratio counts applied/rejected/reverted.

## Task 2 — Reconcile + retention archival + degraded consumer wiring

Same file (no new modules):

- `reconcileOutOfOrder(facts)` — sorts by `occurred_at`, applies version-upserts in event-time order so a late arrival corrects the window without duplicates; returns `{ applied, deduped, corrected }`.
- Retention: `archivalMarkers({ olderThanMs, now })` returns explicit `{ fact_id, archived_at, reason }` markers — facts are **never silently dropped**; archived facts stay queryable with an `archived: true` flag and are excluded from recency ranking by default (opt-in `includeArchived`).
- Consumer wiring (additive only, no signature changes): `service.ts` gains `queryTemporal({ kind?, windowMs })` delegating to the store with the fail-open degraded shape; `memory-recall.ts` temporal boost reads recency rank when the analytics leg is up and falls back to its existing `recencyBoostForAgeMs`-only path with `degraded: true` when down (F6 unchanged when F10 is absent; F2/F5 read `queryTemporal`, never the store directly).

Acceptance: `fabric/temporal-analytics.test.ts` extended (fakes only) — late event arriving after newer ones corrects counts with zero dupes (`deduped: 1, corrected: 1`); retention returns markers, never deletes (archived facts still listed with `archived: true`, excluded from rank unless opted in); analytics-down read returns non-temporal ranking + `degraded` flag; `service.ts` query delegates and degrades without throwing.

## Task 3 — Loop harness + `112-SUMMARY.md`

Run `bun test packages/mcp-server/src/fabric/temporal-analytics.test.ts` (+ touched suites `memory-recall.test.ts`, `episodic.test.ts`), `bunx tsc --noEmit`, `bun run lint`, `bun run check:phase-close`. Write `112-SUMMARY.md` — file:line evidence per acceptance clause + loop results. No commit.

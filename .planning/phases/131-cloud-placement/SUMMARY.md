# Phase 131 — Cloud placement for hosted databases (XFD-21…30) — SUMMARY

Implemented on `gsd/v119-p131-cloud-placement` (SWC-673). Owner instruction, 2026-12-22: build it "switched off". Every behaviour is
behind a flag that defaults off; authoritative data stays local; nothing was provisioned, bought or called in any cloud, and no
Railway service was touched. Decision record: `docs/adr/0027-hosted-read-copies.md`.

## Implemented

| Item | What landed | Proof |
| --- | --- | --- |
| XFD-21 (SWC-701) | Endpoint class `cloud-tls`: TLS and a host under `SUBSTRATE_DB_CLOUD_SUFFIXES`. Under a listed suffix a plaintext URL refuses boot, as does `GREPTIME_URL` or `SUBSTRATE_PG_URL`. Loopback rules unchanged; with no suffix listed nothing changes | `db-endpoints.test.ts` classification matrix; `planes/cloud.test.ts` "boot settings" |
| XFD-22 (SWC-702) | `PlacementPolicy` per data class and the pure `placeRoute` in `dataplane-router.ts`; a cloud store never enters the route of a local-only or authoritative class, even from a contradictory policy | `dataplane-router.test.ts` matrix over class × residency × access, plus refusal cases |
| XFD-23 (SWC-703) | `planes/timescale-cloud.ts`: `SUBSTRATE_INDEX_CLOUD_URL` serves one lag-tolerant read (recently touched graphs, used by `loop_observatory` and `phase_entry`) in a `READ ONLY` transaction; a write is thrown before it is sent | `planes/cloud.test.ts` read-only guard, unset parity; live port test with `SUBSTRATE_TEST_PG_URL` |
| XFD-24 (SWC-704) | `SUBSTRATE_DRAGONFLY_GATE=enforce` refuses boot unless `INFO memory` proves counters are kept, or the cache is off (exit 78 evicts, 75 no answer) | `fabric/dragonfly-readiness.test.ts` decision matrix; `boot-refusal.test.ts`; ADR 0012/J2 lineage in ADR 0027 |
| XFD-25 (SWC-705) | `databend-sync --target=cloud`; with `--dry-run` it lists every warehouse statement against `scripts/databend-ddl.recorded.json` and sends nothing; a real run needs `SUBSTRATE_DATABEND` on | `databend-sync.test.ts` counting-server test |
| XFD-26 (SWC-706) | Spike record `docs/spacetimedb-spike.json`, four criteria, verdict **no-go**: latency and cost are unmeasured | `spacetime-spike.test.ts` |
| XFD-27 (SWC-707) | Hosted rows hold class, state and enums only. Two existing leaks closed: a refused `DRAGONFLY_URL` no longer puts its host in health, and a hosted store's breaker error text is withheld from health | `planes/cloud.test.ts` sentinel test over status, compliance, health and warehouse replies |
| XFD-28 (SWC-708) | A hosted store that goes dark is answered for locally; its `cloud` row is `degraded` with a reason; one background probe every 30 s finds its return | `planes/cloud.test.ts` outage drill per hosted store |
| XFD-29 (SWC-709) | `docs/cloud-latency-baseline.json`: loopback p50 measured on scratch containers; every hosted figure and cost `unmeasured`; go thresholds proposed | `cloud-latency-baseline.test.ts`; `bun scripts/cloud-latency-baseline.ts` |
| XFD-30 (SWC-710) | `.planning/STATE.md` record: deferred 2026-12-22, still the owner's decision; no Railway read or write | The record itself |

## Checked on scratch containers (removed after)

- Dragonfly 2.2.1 reports `maxmemory_policy:noeviction` normally and `maxmemory_policy:eviction` with `--cache_mode=true`; under `enforce` the server booted on the first and exited 78 on the second.
- `databend-sync --target=cloud --source=files` filled a loopback Databend as the twin: 60 rows, 0 failed.
- Bun refuses `sslmode=require` and `sslmode=verify-full` against a Postgres without TLS, and Postgres itself refused a write in the read-only session.

## Not done, and why

| Item | Why |
| --- | --- |
| Any hosted connection, latency or cost figure | No account exists; HITL Q2 is open |
| A SpacetimeDB adapter or module | Needs an account, a published module and a new dependency; the spike is a no-go without measurements |
| Replica lag detection for the index copy | Only an empty copy is detected; the one read that uses it tolerates lag |
| Moving counters off the cache | Not needed: the gate accepts a proven policy or the cache off |

## Changes an operator would notice with today's settings

- `SUBSTRATE_DRAGONFLY_GATE=enforce` (not set anywhere today) can now refuse boot.
- The message for a refused `DRAGONFLY_URL` names the variable instead of the host.

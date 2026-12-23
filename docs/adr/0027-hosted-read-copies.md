# ADR 0027: Hosted databases hold read copies, never the system of record (v1.19 phase 131)

- **Status:** Accepted (decision recorded; every flag defaults off, no account, no cloud call, no purchase)
- **Date:** 2026-12-22
- **Tickets:** Linear SWC-673 (phase 131), SWC-701 to SWC-710 (XFD-21 to XFD-30); predecessors ADR 0004 (store roles), ADR 0012 (standby demotion, H1/H2 and the J2 cache gate lineage), ADR 0016 (derived warehouse), ADR 0022 (plane kit)
- **Deciders:** Owner, 2026-12-22: build the phase "switched off"; live hookup waits for the accounts. HITL Q2 (accounts, regions, caps) stays open.
- **Supersedes:** nothing. ADR 0024 keeps one warehouse and one bus; the hosted stores here are copies of those, not new planes of record.

## Context

The owner may later put TimescaleDB, Dragonfly, Databend or SpacetimeDB on a provider's cloud. The endpoint policy knew
loopback, a listed proxy and everything else; it could not say "this is a cloud, and it must use TLS", and nothing stopped a
cloud URL from becoming the system of record.

## Decision

1. **Endpoint class `cloud-tls` (XFD-21).** Only a TLS URL whose host is under a suffix in `SUBSTRATE_DB_CLOUD_SUFFIXES` gets
   it. Under a listed suffix a plaintext URL refuses boot whatever the policy, except `TEI_URL`/`ANDA_*`, which refuse
   plaintext-cloud only under `SUBSTRATE_DB_ENDPOINT_POLICY=enforce` (warn/audit deployments that accepted the risk keep
   booting). TLS for Postgres means exactly one `sslmode` of `require`, `verify-ca` or `verify-full`, matched
   case-insensitively and under the `ssl-mode`/`ssl_mode` aliases other drivers accept; `verify-full` is preferred, but the
   hosted index copy also accepts `require`/`verify-ca` so existing pooler deployments (Neon, RDS Proxy) are not refused.
2. **Placement (XFD-22).** Each data class has a residency. `ledger`, `index` and `coordination` are local-only, and a policy
   that says otherwise is ignored for them; `GREPTIME_URL` and `SUBSTRATE_PG_URL` refuse a cloud endpoint. A cloud store is only
   ever put in front of a local one, so the local route is always the fallback.
3. **Index read copy (XFD-23).** `SUBSTRATE_INDEX_CLOUD_URL` serves one read, the list of recently touched graphs behind
   `loop_observatory` and `phase_entry`; each graph is then loaded locally. It was chosen because it tolerates a lagging copy.
   Leases, memory and governance reads never leave the local index.
4. **Counters and eviction (XFD-24).** The cache holds counters that must not be evicted: generations (no TTL) and admission
   buckets. `SUBSTRATE_DRAGONFLY_GATE=enforce` therefore refuses boot unless `INFO memory` reports
   `noeviction` (only `noeviction` proves every counter survives; `volatile-*` can evict TTL-bearing admission buckets),
   or the cache is off. Observed on a scratch Dragonfly 2.2.1 on 2026-12-22: it reports
   `maxmemory_policy:noeviction` normally and `maxmemory_policy:eviction` under `--cache_mode=true`.
5. **Warehouse twin (XFD-25).** `databend:sync --target=cloud` writes a second, derived copy with its own URL and credentials.
6. **SpacetimeDB: no-go for now (XFD-26).** `docs/spacetimedb-spike.json` holds the criteria. Latency and cost are unmeasured,
   and an unmeasured criterion is not a pass. Presence stays local-only.

## Consequences

- A hosted store that is down costs one timed-out read, then nothing: its row is `degraded` with a reason, reads go straight to
  the local store, and one background probe every 30 s looks for its return.
- A lagging index copy is not detected; an empty one is (its probe fails). Give the copy a read-only database role as well: the
  guard, the read-only transaction and the session default are this side's locks only.
- A hosted Dragonfly replaces the cache endpoint, so it has no second cache behind it: when it is down, answers come uncached
  from the local stores.
- The latency thresholds (`docs/cloud-latency-baseline.json`) and the cost ceiling are proposals until the owner accepts them.

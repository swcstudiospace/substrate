# ADR 0017: Anda as a direct read-only warehouse source (v1.13 enhancements)

- **Status:** Accepted (decision recorded; Phase 108 W1–W5 implement it — no authoritative store changes role, no Anda writes)
- **Date:** 2026-12-11
- **Tickets:** Phase 108 (Databend & Anda enhancements, v1.13); Linear parent SPE-47816 (W1 SPE-47817, W2 SPE-47818, W3 SPE-47819, W4 SPE-47820, W5 SPE-47821)
- **Deciders:** Operator HITL decisions recorded in `.planning/phases/108-databend-anda-enhancements/CONTEXT.md` and `.planning/STATE.md` (v1.13 section): `all13`, `direct-anda`, `quota-window`, `container-proof`
- **Affects:** the Databend sync gains a direct **read-only** Anda leg feeding `wh_anda_decisions`, `wh_anda_recall_runs`, `wh_anda_formation` (plus `wh_v_anda_formation_health`); the warehouse gains `wh_graph_edges`, `wh_graph_steps`, `wh_phase_state` and views `wh_v_memory_recent`, `wh_v_graph_open_leases`, `wh_v_steering`, `wh_v_loop_coverage`; new flag `SUBSTRATE_DATABEND_FRESHNESS_S`; `warehouse_search` opts `{surface}`. No Anda endpoint, nexus store, plane flag default, or deployment changes.
- **Supersedes:** nothing. Extends ADR 0016 (derived warehouse) and ADR 0015 (Anda cognitive nexus): both stand unchanged — see Rejected alternatives.

## Context

ADR 0016 made Databend a derived, fail-open warehouse over the v1.12 estate
(seven tables in `substrate_warehouse`, every row `content_hash STRING` +
`ingested_at TIMESTAMP`, one-way sync, redactor first). Two gaps remained:

1. The graph estate was half-copied: nodes synced (`wh_graph_nodes`) but
   edges and steps did not, so graph questions still fanned out to the index.
2. Anda (ADR 0015) — decisions, recall runs, formations — was reachable only
   through its own plane client. Cross-plane questions that wanted Anda
   answers next to events/memory/graph in one SQL read had no home, and
   there was no honest degraded mode: an Anda answer and a warehouse answer
   could be confused for each other.

The operator settled the v1.13 shape by HITL (recorded in the Phase 108
CONTEXT): all thirteen enhancements land (`all13`); Anda enters as a
**direct read-only** sync source (`direct-anda`); review runs via Code
Actions with a quota-window manual-merge fallback (`quota-window`); live
proof is later, against the already-live loopback container, and nothing
deploys in this phase (`container-proof`).

## Decision

### 1. Anda is a direct read-only sync source — reads only, through the existing plane client

The sync reads Anda's durable read path through the existing Anda plane
client (`packages/mcp-server/src/planes/anda.ts`; the exact read ops are
discovered from that client at build time — confirm at join) and lands three
derived tables, each with `content_hash STRING` + `ingested_at TIMESTAMP`
and dedupe by `content_hash`, recorded per run in `wh_sync_runs` like every
other source:

| Table | Content (confirm at join) |
|---|---|
| `wh_anda_decisions` | Anda decisions in the synced scope |
| `wh_anda_recall_runs` | recall runs: ids, timestamps, hit counts; query text only redacted or hashed (redactor first) |
| `wh_anda_formation` | formation records in the synced scope |

`wh_v_anda_formation_health` projects formation health (latest state, age,
anchored-or-not — confirm at join) as one view read. The sync calls **no
Anda write endpoint and mutates no nexus state**; the Anda leg is
structurally identical to the v1.12 legs (one-way, source → warehouse),
with the Anda plane client as the only read seam — the sync script itself
stays free of store-specific literals (reads go through
`planes/databend-sources.ts`, per the store-lock textual rules).

### 2. Fallback honesty (A4): warehouse answers are labelled derived, never live

When the direct Anda source is unavailable (unconfigured, breaker-open,
timeout, auth), Anda-derived reads degrade to the warehouse tables/views
and are labelled **derived-from-warehouse with their `ingested_at`** — in
answer text, in fabric state, and in any health verdict. A warehouse row is
never upgraded to a live-Anda claim. Conversely, when Anda answers live the
label says live. This is the same honesty rule ADR 0016 applies to
freshness (`ingested_at` / `wh_sync_runs` state it; the warehouse never
hides it), extended to provenance: *which store answered* is part of the
answer.

### 3. The rest of the v1.13 contract (D1–D5, G1–G4)

- **New graph/phase tables** (same sync rules as ADR 0016): `wh_graph_edges`
  and `wh_graph_steps` from the TimescaleDB index; `wh_phase_state` from the
  read-only planning/phase source.
- **Views** over synced tables (names are the contract; projections
  confirm-at-join): `wh_v_memory_recent`, `wh_v_graph_open_leases`,
  `wh_v_steering`, `wh_v_loop_coverage`, `wh_v_anda_formation_health`.
  Views are derived twice over — they add no truth, only a cheaper read.
- **Freshness:** `SUBSTRATE_DATABEND_FRESHNESS_S` bounds how old
  `max(ingested_at)` may be before `warehouse_status` / `warehouse_coverage`
  / fabric report that table `stale` (per table, never a blanket ok).
  Unset keeps v1.12 behaviour. The env read lands in `config.ts` with a
  `flag-registry.ts` row owned by Lane 2 (registry-adjacent files are not
  edited by code lanes; each new read is listed in the lane report).
- **Search surface:** `warehouse_search` opts `{surface}` restricts hits to
  one surface through the existing pure SQL builders (no raw interpolation);
  unset is byte-identical to v1.12 behaviour.
- **Fabric + reconcile (G4):** the `databend` fabric row reports the full
  v1.12+v1.13 estate (counts, newest `ingested_at`, D5 freshness) and stays
  `unconfigured` — never `ok` — with `DATABEND_URL` unset; a report-only
  reconcile pair compares warehouse vs source counts per table and names
  drift without writing anywhere.

### 4. Ship and proof posture

No deploy in this phase. Live proof (sync, the view SELECTs, the rebuild
drill) runs later, by the orchestrator, against the live loopback container
(`127.0.0.1:18000`); until then v1.13 live claims are `pending
container-proof`. Review attempts Code Actions first; on quota exhaustion
the manual-merge-on-green-CI path applies with the skip recorded
(`quota-window`) — a review that did not run is never recorded as a pass.

## Consequences

- Anda answers become joinable in SQL with events/memory/graph/docs in one
  read; formation health and recall behaviour are queryable instead of
  log-only.
- **Provenance honesty is now load-bearing:** any consumer that reads
  `wh_anda_*` must propagate the derived/stale labelling. A future caller
  that drops the label reintroduces exactly the confusion A4 exists to
  prevent; that would be a new ADR, not a clean-up.
- The warehouse grows from 7 to 13 tables plus 5 views on the same
  `databend-data` volume: disk pressure grows, and the runbook relief path
  is unchanged (the warehouse is derived — drop and rebuild, never endanger
  a source store).
- Anda-down is now a *labelled degraded mode with data* (warehouse copy)
  instead of an empty answer — but the copy ages, which D5's freshness
  verdict exists to say out loud.
- One more sync leg to monitor: an Anda auth/endpoint break shows up as
  honest `wh_sync_runs` status + stale labels, not as silent zeros
  (zero rows with a live source is a sync gap, per the runbook).

## Rejected alternatives

- **Anda writes from the substrate (dual-write / write-through) — rejected
  (HITL `direct-anda`).** ADR 0015 keeps Anda behind its plane client with
  its own governance; a second write path would double every failure mode
  and put a derived warehouse in the write path to a cognitive store. The
  warehouse leg is reads-only by construction.
- **View-only fallback as the primary Anda path — rejected.** Serving Anda
  questions only from warehouse views (no direct read) was considered: it
  would make every Anda answer derived and stale-by-construction, hide
  Anda outages behind old copies, and lose the live read the plane client
  already provides. Views are the *fallback* (A4), labelled as such; the
  direct read-only source is primary.
- **Replacing the nexus store with the warehouse tables — rejected.**
  `wh_anda_*` are rebuildable copies under ADR 0016's rules; the nexus
  keeps its own storage, anchoring and governance (ADR 0015). Promoting a
  warehouse copy into the Anda truth path would need its own ADR.
- **Replacing GreptimeDB/TimescaleDB with Databend — rejected** (ADR 0016,
  reaffirmed): ledger hash-chain and lease/epoch CAS semantics are
  load-bearing and do not survive a derived copy.
- **Deploying in-phase (container recreate/rebind, service restart) —
  rejected (HITL `container-proof`).** The loopback container is live and
  correct; this phase ships code and docs, and the orchestrator proves it
  live afterwards.

## Operator gates (nothing in this ADR crosses them)

- Any Anda write, nexus mutation, or Anda flag-default change.
- Publishing any Databend port beyond loopback, or setting/changing the
  root password on a live instance.
- Any `DROP DATABASE` / rebuild against other than the derived
  `substrate_warehouse` database (the rebuild itself is runbook §11).
- Promoting the warehouse (or its Anda copies) into any authoritative read
  path — brief, recall, governance, leases, Anda reads-as-truth — that
  would be a new ADR, not a flag flip.
- Claiming a Code Actions review result, or a live container proof, that
  has not actually run (`quota-window` / `container-proof` recording rules).

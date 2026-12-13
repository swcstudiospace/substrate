# Phase 110 PLAN — v1.15 Databend & Anda specializations

- **Parent:** SPE-48021 · **Waves:** W1 SPE-48022 (warehouse), W2 SPE-48023 (nexus), W3 SPE-48024 (ops), W4 SPE-48025 (ship + deploy + repoint + install proof)
- **Contract:** `.planning/phases/110-databend-anda-specializations/CONTEXT.md` (WH-1..WH-10, NX-1..NX-10, locked HITL `all20` / `quota_manual`, Hindsight repoint + prune-90d post-merge posture) and ADR [0019](../../../docs/adr/0019-databend-anda-specializations-v115.md)
- **Predecessors:** SPE-47693 (v1.12 warehouse), SPE-47816 (v1.13 enhancements), SPE-47878 (v1.14 features)
- **Notion:** https://app.notion.com/p/435bc1a0c7ae81e48509c2ca55fa30ea

Shared file targets across waves (confirm-at-join where noted): reads through
`packages/mcp-server/src/planes/databend.ts` / `planes/databend-sources.ts`
(Anda leg through `planes/anda.ts`, Hindsight leg through
`planes/hindsight.ts`, cache leg through the existing cache client);
registration/view creation only in `scripts/databend-sync.ts` (store-lock
clean); any new env read needs a `flag-registry.ts` row from the
registry-owning lane (none planned this wave — reuse existing names).
Code lanes edit only, skip gates/formatters/tests/tsc; the orchestrator
verifies at join. No wave deploys, installs a timer, or repoints
`HINDSIGHT_URL` in-wave — those are W4 post-merge steps.

## W1 (SPE-48022) — Warehouse specializations: WH-1..WH-7

Tasks: view creations in `scripts/databend-sync.ts` after their source
tables land in the same run; source projections in `databend-sources.ts`;
WH-4's coverage field in `planes/databend.ts`; WH-7's cache leg syncing
metadata-shaped rows only.

Per-feature done-when (full text in CONTEXT.md):

- **WH-1 `wh_v_ledger_chain`:** live SELECT returns 0 broken links on a clean sync; a scratch-seeded gap row is named by the view.
- **WH-2 `wh_v_sync_lag`:** all 17 tables listed once with lag; a never-synced table names `never-synced`; largest lag matches the §5 coverage query.
- **WH-3 `wh_v_lease_turnover`:** runs live; open-lease total equals `wh_v_graph_open_leases` count.
- **WH-4 `wh_v_docs_provenance_gap` + `docsProvenanceMissing`:** view count equals the coverage field on the same sync; field absent (never fabricated zero) when not computable.
- **WH-5 `wh_v_anchor_event_gap`:** every named gap hour cross-checks against direct `wh_events`/`wh_anchors` SELECTs.
- **WH-6 `wh_v_hindsight_bank_trend`:** ≥1 window per configured bank after a Hindsight-up sync; empty + honest status when Hindsight is down.
- **WH-7 `wh_cache_snapshot`:** >0 rows after a cache-up sync; redaction fixture proves no secret-shaped/cached-body value is written; cache-down ⇒ zero rows + honest status.

Exit: sync (dry-run then real, orchestrator-verified at join) creates the six views + one table in-run; `wh_sync_runs` records honest per-source statuses.

## W2 (SPE-48023) — Nexus specializations: NX-1..NX-6

Tasks: Anda read-only legs in `databend-sources.ts` through `planes/anda.ts`
only; table/view creation in `scripts/databend-sync.ts`; NX-2's sink
investigation against the existing Anda plane client (durable read-side
sink or a recorded negative finding — no invented write path).

Per-feature done-when:

- **NX-1 `wh_anda_fsm_snapshots`:** >0 rows after an Anda-up sync; newest `ingested_at` matches the run in `wh_sync_runs`.
- **NX-2 `wh_anda_formation_dead` (conditional):** table syncs dead formations if a durable sink is found at join, else SUMMARY records the negative finding naming what was checked and no table is created.
- **NX-3 `wh_v_anda_sessions`:** one row per synced session; unknown FSM state labelled `unknown`, never guessed.
- **NX-4 `wh_v_anda_decisions_daily`:** daily sums equal `count()` over `wh_anda_decisions`.
- **NX-5 `wh_v_anda_recall_sources`:** runs live; no raw query text anywhere (A2 rule); source-less runs under `unknown`.
- **NX-6 `wh_v_swarm_handoffs`:** view count equals the direct handoff-event count on `wh_events`; no packet bodies/secrets in the view.

Exit: nexus estate synced read-only or honestly labelled empty per source state; no Anda write path exists in any diff (store-lock + read-only grep at join).

## W3 (SPE-48024) — Ops: WH-8, WH-9, WH-10, NX-7..NX-10

Tasks: stage `substrate-databend-prune.service` / `.timer` (90d cutoff,
dry-run-first semantics from F14) under the infra units tree; write
`scripts/databend-restore-drill.ts` (scratch-database drill through
`planes/databend.ts` only); extend the parity procedure to the full
17/18-table + 20-view estate; confirm the Hindsight legs are endpoint-
agnostic and fail-soft (NX-7); extend derived labelling to the new nexus
reads (NX-8); fabric/coverage estate surfacing (NX-9); runbook §13 rebuild
paragraph (NX-10).

Per-feature done-when:

- **WH-8:** staged units pass `systemd-analyze verify`; timer NOT enabled in-wave (install is W4).
- **WH-9:** script log shows digest verified → scratch restore → counts compared → verdict; corrupt-digest input fails loudly.
- **WH-10:** parity run lists every new table/view with `match` or a named gap (table + both counts); none unlisted.
- **NX-7:** syncs record honest Hindsight-leg statuses against the pre-repoint endpoint; no endpoint literal in code/SQL (grep at join).
- **NX-8:** forced-Anda-down sync shows zero-row honest statuses and derived+dated labels on warehouse nexus reads.
- **NX-9:** fabric `databend` row reports the 17/18-table + 20-view estate; `unconfigured` with `DATABEND_URL` unset.
- **NX-10:** runbook §13 documents the rebuild including the nexus estate (proof runs in W4).

Exit: ops artefacts staged/verified in-repo; every post-merge half (prune install, repoint proof, restore-drill live run) explicitly listed for W4, none claimed done.

## W4 (SPE-48025) — Ship + deploy + repoint + install proof

Ship gate (in order):

1. **Review attempt (`quota_manual`):** Code Actions review is attempted first on the PR. On quota exhaustion, merge manually on green CI under the recorded owner override; the skip is recorded in STATE.md and never reported as a passed review. A review that did not run is never claimed.
2. **Deploy release:** orchestrator deploys the merged release via the standing deploy path (preflight, atomic swap, health check) and records the release id in STATE.md + runbook §13.
3. **Hindsight repoint:** orchestrator repoints `HINDSIGHT_URL` to the loopback Hindsight (`:8888`) in the prod env file (backed up first; value never printed), restarts `substrate-mcp`, and proves it: fabric `hindsight` row `ok` against the loopback endpoint, `wh_hindsight_bank_stats` + `wh_v_hindsight_bank_trend` syncing rows post-repoint (NX-7 done-when).
4. **Prune timer install + first pass:** orchestrator installs `substrate-databend-prune.service` / `.timer` live (daemon-reload, `systemd-analyze verify`, enable timer), runs one manual pass, and records exit status + the dry-run listing (WH-8 done-when; 90d cutoff straddle visible).
5. **Restore drill run:** orchestrator runs `scripts/databend-restore-drill.ts` against the live `127.0.0.1:18000` estate and records the verdict line (WH-9 done-when).
6. **Estate re-proof:** one full sync (dry-run then real), all new view SELECTs (WH-1..WH-6, NX-3..NX-6), NX-1/NX-2 table counts, WH-10 parity run, fabric `databend` row (NX-9) — recorded in STATE.md; until recorded, v1.15 live claims are `pending post-merge proof`, not passed.

Rollback at any point: unset `DATABEND_URL` + restart (zero truth loss);
F2/F3 flags stay `off` throughout this wave; the Hindsight repoint rolls
back by restoring the env backup + restart.

## Close-out

- SUMMARY scores WH-1..WH-10 and NX-1..NX-10 against their CONTEXT done-when checks (rubric scored in SUMMARY, per the locked ambiguity resolution), including NX-2's either/or outcome.
- STATE.md v1.15 section updated with the W4 records (release id, repoint proof, prune install + first pass, restore-drill verdict).
- Outstanding operator-gated phases (46, 61, 66, 67, 68, 71, 74, 78) are unchanged by this phase and are not planned, verified, or closed here.

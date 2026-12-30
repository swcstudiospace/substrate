---
phase: 167-optimise-telemetry-stores
verified: 2026-12-30T17:30:00Z
status: passed
score: "5/5 requirements met in the repository; dashboard live; owner reported the role check done 2026-12-30"
verified_on: "local main afc0f5e2; owner check reported done 2026-12-30"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: "5/5 requirements met in the repository"
  gaps_closed:
    - "Note: the runbook Flags table and Rollback name SUBSTRATE_TOOL_TELEMETRY"
    - "Owner check: memory-fabric with all ten charts (owner reported done 2026-12-30)"
  gaps_remaining: []
  regressions: []
human_verification: []
covered_files: [".planning/phases/167-optimise-telemetry-stores/167-01-PLAN.md", ".planning/phases/167-optimise-telemetry-stores/167-01-SUMMARY.md", "docs/runbooks/clickhouse-telemetry.md"]
covered_digest: "v4:sha256:92bc439cf672940809f9b7e47e90a698227f7930a716fe18e8861c5f163f8342"
---

# Phase 167: Optimise ClickHouse and Redpanda; memory-fabric dashboard — Verification

**Goal:** quieter, bounded ClickHouse; tool-call events through Redpanda into ClickHouse; a memory-fabric dashboard as code.

## Gates

Not run by this re-verification. The orchestrator reports 877 targeted tests passed, with the one `mutatingTool` failure fixed and
re-passed; it runs tsc and lint itself. Evidence here is source and test titles read in the working tree.

## Requirements

Paths are under `packages/mcp-server/src` unless they start with `infra/`, `docs/` or `scripts/`.

| ID | Status | Evidence |
|---|---|---|
| DM-167-01 quiet, bounded ClickHouse and runbook | met | `infra/vps/substrate-prod-clickhouse.service:35-38` refuses to start without the three files, mounts two in `config.d` and one in `users.d`, `--cpus 1.5 --memory 2147483648`; the release is a `git archive` (`infra/vps/deploy-release.sh:602`) so the files ship. `infra/vps/clickhouse/system-logs.xml` removes eight logs and keeps `query_log` 7 days; `users-profile.xml` zeroes both profiler periods; `limits.xml` bounds memory and pools. `docs/runbooks/clickhouse-telemetry.md:106-185` installs, drops the old tables, verifies |
| DM-167-02 tool events to Redpanda and ClickHouse | met | Flag default off `analytics-settings.ts:19,22`, `flag-registry.ts:636`. Start: `index.ts:191` → `service.ts:9451-9458` → `service.ts:14006` hook. Door: dispatched calls `mcp-http.ts:271-277` → `observe.ts:951`; refused calls `mcp-http.ts:196-238`, `observe.ts:916`. Publish `extra-planes-analytics.ts:59`; sink feed `:45`, loop `:88` (started `extra-planes.ts:68`), consume `recall-telemetry.ts:163`. Table: operator-applied `tool-telemetry.ts:14`, `clickhouse-migrations.ts:24` (the plane sends no DDL). Event has no arguments or text. Behaviour: `extra-planes-analytics.test.ts:57` "tool calls publish only under their own flag, and the sink then writes them"; `tool-telemetry.test.ts:23` |
| DM-167-03 every registered tool listed and pinned | met | `tool-names.ts:6`; `observe.ts:809,813`. Static check: 203 literal `registerTool` names, none missing from the list; the other entries are REST audit names. `tool-names.test.ts:31` pins both directions and refuses a non-literal name |
| DM-167-04 dashboard-as-code `memory-fabric` | met (repo) | `infra/superset/assets/dashboards/memory-fabric.yaml` with recall p50/p95 and degraded rate by surface, tool calls/error rate/p95 by tool and by surface, plane p95/calls/errors, three warehouse charts. Static check: every dashboard chart, chart dataset, dataset database, metric and column reference resolves. `infra/superset/bootstrap.py:23` URIs from env, `:50` prunes, `:100` skips unset. The server drift sweep leaves it out (`dataplane/features/lakehouse/drift.ts:25`) |
| DM-167-05 topic in topics-as-code, 7 days | met | `redpanda-topics.ts:31` (`WEEK_MS`, 3 partitions, sink group, lag limit 1000) |

## Notes (not blocking)

- Closed: `docs/runbooks/clickhouse-telemetry.md:89` has the `SUBSTRATE_TOOL_TELEMETRY` Flags row and `:189` (Rollback) turns it
  off with the sink and recall flags. Documentation only; no test pins it.
- The one sink takes 100 records per 5 s for both topics (`recall-telemetry.ts:126`, `extra-planes-analytics.ts:88`), about 20 events/s. Above that rate, lag grows; watch the 1000-record lag limit after enabling.

## Live checks (2026-12-29, owner-approved apply, release 6503ecdd)

- 2026-12-30 (release `fbec397f`): all ten chart queries pass with `force: true` and render in a browser. The warehouse
  reader's grants, lost to `CREATE OR REPLACE VIEW` on every sync, are fixed (#693) and held across a sync run.
- 2026-12-30: "Recall p50 and p95 by surface" and "Recall degraded rate by surface" drew nothing (one daily point per
  series, no markers), and "Recall latency per day" was flat zero (the recall-run source read omitted `latency_ms`).
  Both fixed (#694, deployed as `faf7c469`): warehouse latency backfilled from the ledger (15,698 of 16,205 rows; the
  ledger has none for the rest) and markers set on the two charts. All ten charts show data.
- ClickHouse unit installed (1.5 CPUs, 2 GiB), logs dropped: CPU 108-220% -> 7-10%, memory 1.2 GiB -> 165-181 MiB; the
  runbook's Verify query reads 4, 8, 0, 0; `substrate_recall_events` kept its 287 rows.
- `substrate_tool_events` and `fabric-telemetry.tool` created, `SUBSTRATE_TOOL_TELEMETRY=on`: MCP calls from omp and muse
  produce rows with surface, tool, outcome and latency.
- `memory-fabric` imported into `continuum-superset` (4.1.1) with all three databases; all ten charts' queries run
  through Superset's query engine. The bootstrap reset the hand-granted `substrate_service` role; its 81 removed
  permissions were restored from a snapshot (runbook warning added).

## Owner check (2026-12-30)

The owner reported the dashboard check done on 2026-12-30. Records read at 17:12 UTC:

- `memory-fabric` (id 3, published) has ten charts; charts 15 and 18 have `markerEnabled: true`. Superset's HTTP log and
  `logs` table show the dashboard opened at 11:16 UTC and all ten chart queries answered 200, as `admin` (user 1).
- The `substrate_operator` role (id 9) holds `can_dashboard`, `can_read` on Chart, Dataset and Dashboard, and 14
  `datasource_access` rows covering the six datasources the dashboard uses.
- `ab_user` holds three users (admin, fabric-reader, substrate-service); none holds `substrate_operator` and none was
  created today. The step "give a Superset user the role" is the owner's and was not recorded in the database; the
  reported check is the record of it.

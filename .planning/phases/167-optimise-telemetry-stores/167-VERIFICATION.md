---
phase: 167-optimise-telemetry-stores
verified: 2026-12-29T17:00:00Z
status: human_needed
score: "5/5 requirements met in the repository"
verified_on: "local main 77a0ebf4 plus the uncommitted gap closure in the working tree (files read; no test, tsc or lint run here)"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: "5/5 requirements met in the repository"
  gaps_closed:
    - "Note: the runbook Flags table and Rollback name SUBSTRATE_TOOL_TELEMETRY"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Install substrate-prod-clickhouse.service from the release, restart, run the runbook's drop statements and its Verify queries"
    expected: "Container healthy; no dropped log table comes back; CPU far below 87-157% and memory under 2 GiB; settings read 4, 8, 0, 0; substrate_recall_events keeps its rows"
    why_human: "Production host change; the XML is only checked by ClickHouse when it starts"
  - test: "Create substrate_tool_events and fabric-telemetry.tool, set SUBSTRATE_TOOL_TELEMETRY=on and SUBSTRATE_TELEMETRY_SINK=on, restart, call one MCP tool"
    expected: "One row with surface, tool name, outcome and latency; analytics.tools.published and sink.inserted rise"
    why_human: "Flag, topic and table are the owner's; needs the live broker and ClickHouse"
  - test: "Create the two superset_reader users and run bootstrap.py on continuum-superset with both URIs; open memory-fabric as a substrate_operator user"
    expected: "Databases import and all seven ClickHouse charts query without error"
    why_human: "Needs the live Superset (4.1.1), both ClickHouse servers and the Langfuse observations schema"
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

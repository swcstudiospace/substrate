# 167-01 summary: telemetry stores and memory-fabric dashboard

Commit `1b1a9c8d` (later milestone commits `b3d2e301`, `77a0ebf4`), PR swcstudiospace/substrate#680.

## Landed

- ClickHouse: `infra/vps/clickhouse/system-logs.xml`, `limits.xml`, `users-profile.xml`; `infra/vps/substrate-prod-clickhouse.service` mounts them and caps the container.
- Tool events: `packages/mcp-server/src/tool-telemetry.ts`; wiring in `mcp-http.ts`, `observe.ts`, `service.ts`, `extra-planes-analytics.ts`; migration `0002-tool-events`; table `substrate_tool_events` (30-day TTL).
- Topic `fabric-telemetry.tool` (3 partitions, 7 days) in `redpanda-topics.ts`.
- `tool-names.ts` with `tool-names.test.ts`.
- Superset: `infra/superset/assets` (databases `substrate_clickhouse`, `langfuse_clickhouse`; three datasets; seven charts; dashboard `memory-fabric`), `bootstrap.py`, `Dockerfile` (`clickhouse-connect`), `compose.yaml`, `scripts/superset-assets.ts`.
- Runbooks `docs/runbooks/clickhouse-telemetry.md` and `superset-twin.md`.

## Flags

- `SUBSTRATE_TOOL_TELEMETRY`: new, default off. Needs Redpanda; rows also need `SUBSTRATE_TELEMETRY_SINK` and ClickHouse.
- Bootstrap variables `SUPERSET_CLICKHOUSE_URI`, `SUPERSET_LANGFUSE_URI`: unset skips that database.

No new MCP tool or route in this phase.

## Owner steps still open

1. Install the ClickHouse unit from the release, restart, drop the old system log tables once, check CPU and memory.
2. Create `substrate_tool_events` and the `fabric-telemetry.tool` topic, then set `SUBSTRATE_TOOL_TELEMETRY=on` (and the sink) and restart.
3. Create the two `superset_reader` ClickHouse users and run `bootstrap.py` on `continuum-superset`; give a user `substrate_operator`.

## After verification (uncommitted)

`docs/runbooks/clickhouse-telemetry.md` now lists `SUBSTRATE_TOOL_TELEMETRY` in the Flags table and turns it off in Rollback.

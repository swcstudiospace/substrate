# Plane failover drill (v1.18 NF30)

The Qdrant, Redpanda and ClickHouse planes are derived. Losing one must change nothing a caller can see. The drill proves it.

## Run it

```sh
SUBSTRATE_TEST_PG_URL=postgres://… bun test packages/mcp-server/src/plane-failover.test.ts
```

It runs against a real Postgres index. Planes are not needed: their HTTP requests are made to fail.

## What it checks

With every v1.18 feature switched on and the planes configured but down (every request fails), compared with everything off:

| Surface | Must be identical |
|---|---|
| `memory_search` answer | entry ids, derived hits, `degraded` |
| `memory_write` verdict | outcome and reason for a benign write |
| fabric status | every `resources` row's name and state |

It also checks that a down plane reads `unknown`, `degraded` or `unavailable` on its own `planes` row, never `ok`, and that the write guard still
refuses a hostile text with the planes down. Cases: Qdrant alone, Redpanda alone, ClickHouse alone, all three, and the control
(features on, planes off). The explain trace is left out of the comparison because it adds a field by design.

## When it fails

A failure means a v1.18 feature leaked into the served path when its plane was unreachable. Do not loosen the drill. Find the feature
in the diff of the served field, make it fail open, and add a case here for the shape that leaked.

## Operator rollback for a real outage

Set the plane's mode to `off` (`SUBSTRATE_QDRANT`, `SUBSTRATE_REDPANDA`, `SUBSTRATE_CLICKHOUSE`) and restart. Nothing else changes.

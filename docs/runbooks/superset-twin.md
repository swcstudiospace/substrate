# Superset twin (v1.19 phase 133)

A read-only Apache Superset over the Databend warehouse, kept as files in [`infra/superset`](../../infra/superset). Nothing starts it: no unit, script or deploy step refers to it, and `SUBSTRATE_SUPERSET` is off. It needs an owner's go-ahead, a warehouse user and the secrets below before it can run.

It holds no substrate truth. Superset's own database (users, roles, charts) sits in one container volume, and `bootstrap.py` rebuilds everything but the users from the repo.

## What is in the folder

| File | What it is |
| --- | --- |
| `compose.yaml`, `Dockerfile` | The deployment record: Superset 6.1.0 pinned by digest, two Databend driver packages pinned by version, loopback port, no default secret |
| `superset_config.py` | Settings: no self-registration, no public role, guests get the aggregate role, SQL Lab closed |
| `reader-grants.sql` | The warehouse user's grants: `SELECT` on the listed views and nothing else |
| `roles.json` | The datasets each role may read; the same table is `packages/mcp-server/src/superset/roles.ts` |
| `assets/` | Database, datasets, charts and dashboards in Superset's export format |
| `bootstrap.py` | Imports the assets and applies the roles. Safe to run again |

## Bring one up

1. In Databend, as an admin: run `reader-grants.sql`, then the two commands in its header with a password of your own.
2. Set `SUPERSET_SECRET_KEY`, `SUPERSET_GUEST_TOKEN_SECRET` (long random values) and `SUPERSET_WAREHOUSE_URI` (`databend://superset_reader:…@host:port/substrate_warehouse`, with `?sslmode=disable` on loopback) in the environment. Set `SUPERSET_EMBED_ORIGIN` to the substrate's public origin to allow the embedded view.
3. `docker compose -f infra/superset/compose.yaml run --rm bootstrap`, then `up -d superset`.
4. Create the users with `superset fab create-user` in the container: one with `substrate_service` for `substrate-mcp`, and one per person with the role below. Create no `Admin` that stays.
5. For `substrate-mcp`, set `SUBSTRATE_SUPERSET=on`, `SUBSTRATE_SUPERSET_URL`, `SUBSTRATE_SUPERSET_USER` and `SUBSTRATE_SUPERSET_PASSWORD`. Boot refuses if one is missing.
6. Check it: `SUBSTRATE_TEST_SUPERSET=on bun run smoke:superset`, then `bun run dashboards:diff`.

To take it down, set `SUBSTRATE_SUPERSET=off` and run `docker compose … down -v`. Nothing else depends on it.

## Who sees what

| Principal | Role | Reads |
| --- | --- | --- |
| Unknown, or any surface that is not an operator's | `substrate_aggregate` | Nine totals per day, hour or table |
| An operator | `substrate_operator` | Those, and progress per graph and lag per dataset |
| The server's own account | `substrate_service` | The aggregate views; it may also mint guest tokens |
| An embedded view, whoever opens it | `substrate_aggregate` | One dashboard, for five minutes |

No role reads a base table, or a view with a row per event, session or memory. Superset has no dataset for them, and the warehouse user has no grant on them, so a mistake in Superset's roles does not open them.

## Config review checklist

Go through this on the running twin before anyone else uses it. The smoke checks the first three.

- [ ] Every database is Databend or ClickHouse, never Postgres or GreptimeDB.
- [ ] DML, CTAS, CVAS, file upload and SQL Lab are off on each database.
- [ ] The service account sees no dataset outside its role.
- [ ] As `superset_reader`, `SELECT` on `wh_events` and any `INSERT` are refused by Databend.
- [ ] The port is on loopback, or behind a TLS proxy that asks for sign-in.
- [ ] No user holds `Admin`, `Alpha` or `Gamma`.
- [ ] The secrets are in the operator's environment file and in no file here.

## Dashboards

`bun run dashboards:diff` lists how the live dashboards differ from the repo and imports nothing. To change one, edit the files in `assets/`, and run the bootstrap again. To bring back a change made by hand, export it from Superset and copy it into `assets/`. The layout is not compared, because Superset writes its own ids into it.

## Alerts

`POST /superset/alert` takes a Superset alert webhook and publishes one `fabric.alert.superset.fired` event: `{ alerts, chart_id, dashboard_id }`, numbers only. Repeats of one delivery inside five minutes are answered and not published again.

| Answer | Meaning | Superset then |
| --- | --- | --- |
| 202 | Published | Stops |
| 200 | A repeat | Stops |
| 409 | `SUBSTRATE_NATS` is off or the broker was never reached | Stops |
| 503 | The publish failed | Tries again |

A live alert needs three things, set up as in [cloud-accounts](cloud-accounts.md#4-superset-hosting-and-sign-in):

- `SUBSTRATE_SUPERSET_WEBHOOK_SECRET`. Superset sends no header of its own, so the secret goes in the webhook URL, which its HTTP client turns into Basic.
- A substrate origin on `https`: Superset sends webhooks to nothing else.
- The `alerts` profile of the compose record (Celery worker, beat and Redis) and `SUPERSET_REDIS_URL`.

Send the alert as text. A delivery with a CSV or a picture is not JSON and is refused with 415.

## Embedded view

`GET /superset/view?dashboard=fabric-health|recall-latency|ledger` returns a page with the dashboard in a frame. It needs the API's bearer. An untokened caller gets 401 even on a server that allows untokened callers. A browser does not send a bearer by itself: with `SUBSTRATE_SUPERSET_BROWSER_SIGNIN=on` it asks for a password instead, and takes a surface token.

### Accessibility checklist

Recorded 2026-12-22 against the scratch twin, in headless Chromium.

| Check | Result |
| --- | --- |
| The page has a language, one heading and a title that names the dashboard | Yes |
| The frame has a name | Yes, "Ledger dashboard" |
| Status changes are announced politely: loading, open, not loaded, ended | Yes, one `role="status"` line that is there from the start |
| Focus is not moved by a status change | Yes, it stayed on the page body |
| The end of the five-minute token is announced before charts fail | Yes, at 4 minutes 30 seconds |
| Read with a screen reader by a person | Not done |
| Superset's own charts | Not assessed; that is Superset's interface |

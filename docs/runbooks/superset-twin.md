# Superset twin (v1.19 phase 133)

A read-only Apache Superset over the Databend warehouse and two ClickHouse servers, kept as files in [`infra/superset`](../../infra/superset). Nothing starts it: no unit, script or deploy step refers to it, and `SUBSTRATE_SUPERSET` is off. It needs an owner's go-ahead, a warehouse user and the secrets below before it can run.

It holds no substrate truth. Superset's own database (users, roles, charts) sits in one container volume, and `bootstrap.py` rebuilds everything but the users from the repo.

## What is in the folder

| File | What it is |
| --- | --- |
| `compose.yaml`, `Dockerfile` | The deployment record: Superset 6.1.0 pinned by digest, the Databend and ClickHouse drivers pinned by version, loopback port, no default secret |
| `superset_config.py` | Settings: no self-registration, no public role, guests get the aggregate role, SQL Lab closed |
| `reader-grants.sql` | The warehouse user's grants: `SELECT` on the listed views and nothing else |
| `roles.json` | The datasets each role may read; the same table is `packages/mcp-server/src/superset/roles.ts` |
| `assets/` | Database, datasets, charts and dashboards in Superset's export format |
| `bootstrap.py` | Imports the assets and applies the roles. Safe to run again |

## Bring one up

1. In Databend, as an admin: run `reader-grants.sql`, then the two commands in its header with a password of your own.
2. Set `SUPERSET_SECRET_KEY`, `SUPERSET_GUEST_TOKEN_SECRET` (long random values) and `SUPERSET_WAREHOUSE_URI` (`databend://superset_reader@host:port/substrate_warehouse` — the reader password goes in the userinfo slot, as `superset_reader:PASSWORD@host`, using the password set in step 1 — with `?sslmode=disable` on loopback) in the environment. Set `SUPERSET_EMBED_ORIGIN` to the substrate's public origin to allow the embedded view.
3. `docker compose -f infra/superset/compose.yaml run --rm bootstrap`, then `up -d superset`.
4. Create the users with `superset fab create-user` in the container: one with `substrate_service` for `substrate-mcp`, and one per person with the role below. Create no `Admin` that stays.
5. For `substrate-mcp`, set `SUBSTRATE_SUPERSET=on`, `SUBSTRATE_SUPERSET_URL`, `SUBSTRATE_SUPERSET_USER` and `SUBSTRATE_SUPERSET_PASSWORD`. Boot refuses if one is missing.
6. Check it: `SUBSTRATE_TEST_SUPERSET=on bun run smoke:superset`, then `bun run dashboards:diff`.

To take it down, set `SUBSTRATE_SUPERSET=off` and run `docker compose … down -v`. Nothing else depends on it.

## Memory-fabric dashboard

`memory-fabric` shows recall p50/p95 and degraded rate per surface per day, tool calls, error rate and p95 per tool and per surface, plane p95, calls and errors per hour, and three warehouse charts.

| Database | URI variable | Datasets |
| --- | --- | --- |
| `substrate_clickhouse` | `SUPERSET_CLICKHOUSE_URI` | `memory_recall_events`, `memory_tool_events` |
| `langfuse_clickhouse` | `SUPERSET_LANGFUSE_URI` | `memory_plane_spans` |
| `substrate_warehouse` | `SUPERSET_WAREHOUSE_URI` | the `wh_v_*` views |

The bootstrap skips a database whose variable is not set, with its datasets and charts, and any dashboard left with no chart. The tool charts need the table `substrate_tool_events`, which fills only with `SUBSTRATE_TOOL_TELEMETRY=on`.

Only `substrate_operator` is granted the ClickHouse datasets. The dashboard is not offered by the embedded view. The service account does not see those datasets, so the hourly drift sweep leaves this dashboard out, and `bun run dashboards:diff` compares it correctly only when signed in as a user that holds `substrate_operator`.

The `agent-activity` dashboard is also operator-only and not offered by the embedded view. It shows tool-call receipts per day by surface, member and tool from `wh_v_tool_calls_daily`, with call and error counts; `substrate_operator` is the only role granted that dataset. The service account does not hold it, so `bun run dashboards:diff` compares this dashboard only when signed in as a user with `substrate_operator`.

### The ClickHouse read-only users

Run each as a ClickHouse user that may manage access, with a password of your own.

On the substrate server, the `substrate` user may not manage access. Turn that on with a temporary file, which the server picks up within a few seconds:

```bash
docker exec -i substrate-prod-clickhouse sh -c 'cat > /etc/clickhouse-server/users.d/zz-access.xml' <<'XML'
<clickhouse><users><substrate><access_management>1</access_management></substrate></users></clickhouse>
XML
```

Then run these (`docker exec -it substrate-prod-clickhouse clickhouse-client --user substrate --password`):

```sql
CREATE USER IF NOT EXISTS superset_reader IDENTIFIED WITH sha256_password BY '<password>' SETTINGS readonly = 2;
GRANT SELECT ON default.substrate_recall_events TO superset_reader;
GRANT SELECT ON default.substrate_tool_events TO superset_reader;
```

Delete the file straight afterwards. The new user stays, on the data volume:

```bash
docker exec substrate-prod-clickhouse rm /etc/clickhouse-server/users.d/zz-access.xml
```

On the Langfuse server (`docker exec -it continuum-langfuse-clickhouse clickhouse-client --user <admin> --password`):

```sql
CREATE USER IF NOT EXISTS superset_reader IDENTIFIED WITH sha256_password BY '<password>' SETTINGS readonly = 2;
GRANT SELECT ON default.observations TO superset_reader;
```

That table also holds Langfuse's prompts and completions. The dataset selects only time, span name, duration and level, and SQL Lab is off, but the password itself opens the whole table: keep it in the operator's environment file.

If `CREATE USER` is refused there with `ACCESS_DENIED`, the admin user lacks access management; turn it on for that user in the same way first.

### Run the bootstrap on the running `continuum-superset`

That container is on the host network and already has `clickhouse-connect`. Export the URIs (a password with `@`, `:` or `/` must be percent-encoded):

```bash
# Each URI takes the superset_reader password in user:password@host form in the real value — inject it from your secret store, never commit it.
export SUPERSET_CLICKHOUSE_URI='clickhousedb://superset_reader@127.0.0.1:28123/default'
export SUPERSET_LANGFUSE_URI='clickhousedb://superset_reader@127.0.0.1:18124/default'
docker exec continuum-superset rm -rf /tmp/twin
docker cp infra/superset continuum-superset:/tmp/twin
docker exec -e SUPERSET_CONFIG_PATH=/app/pythonpath/superset_config.py -e SUPERSET_CLICKHOUSE_URI -e SUPERSET_LANGFUSE_URI continuum-superset python /tmp/twin/bootstrap.py
```

`SUPERSET_CONFIG_PATH` keeps that Superset on its own settings: without it the script loads the twin's `superset_config.py` that was copied beside it.

Add `-e SUPERSET_WAREHOUSE_URI` only if that Superset has the Databend driver and can reach the warehouse. The bootstrap also creates or resets the `substrate_*` roles there; it leaves other dashboards alone. Give a user `substrate_operator` to read `memory-fabric` and `agent-activity`.

**Save `substrate_service` first.** On the live instance that role also holds permissions granted by hand (88 on
2026-12-29, 8 of them XR-100 datasets), and the bootstrap takes them back. Save them before the run and add them back after:

```bash
q() { docker exec -i continuum-superset-pg sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At'; }
# before the bootstrap
echo "select pvr.permission_view_id from ab_permission_view_role pvr join ab_role r on r.id = pvr.role_id where r.name = 'substrate_service';" | q > substrate_service.perms
# after the bootstrap
vals=$(awk 'NF{printf "%s(%d)", sep, $1; sep=","}' substrate_service.perms)
echo "insert into ab_permission_view_role (id, permission_view_id, role_id) select nextval('ab_permission_view_role_id_seq'), v.pv, r.id from (values $vals) v(pv) cross join ab_role r where r.name = 'substrate_service' and not exists (select 1 from ab_permission_view_role x where x.permission_view_id = v.pv and x.role_id = r.id);" | q
```

The compose twin runs on a bridge network, where `127.0.0.1` is the container itself: give it URIs that reach the servers from there.

## Who sees what

| Principal | Role | Reads |
| --- | --- | --- |
| Unknown, or any surface that is not an operator's | `substrate_aggregate` | Nine totals per day, hour or table |
| An operator | `substrate_operator` | Those, progress per graph, lag per dataset, tool-call receipts per day, and the memory-fabric ClickHouse datasets |
| The server's own account | `substrate_service` | The aggregate views; it may also mint guest tokens |
| An embedded view, whoever opens it | `substrate_aggregate` | One dashboard, for five minutes |

No role reads a warehouse base table, or a view with a row per event, session or memory. Superset has no dataset for them, and the warehouse user has no grant on them, so a mistake in Superset's roles does not open them. The ClickHouse datasets do have a row per call or span, with no id or text, for `substrate_operator` alone.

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

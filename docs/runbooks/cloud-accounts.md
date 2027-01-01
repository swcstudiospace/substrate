# Runbook: cloud accounts for the parked v1.19 items (OPERATOR ONLY)

What to create, which variable takes each value, and how to check it. Everything here is off by default. Nothing in the repo creates an account, a bucket or a token.

Rules for every step:

- Put values only in the service's environment file (the systemd `EnvironmentFile`, mode `0600`). Never commit them, paste them into a chat or issue, or pass them on a command line.
- Run commands from the release the services run, with that file loaded (`set -a; . <file>; set +a`).
- Vendor screens and permission names change. Use the named permission or its current equivalent, and give nothing wider.

## Status of the parked items

| Item | Status | What is left |
| --- | --- | --- |
| XFD-11, XFD-12, XFD-18 (R2, R2 Data Catalog, bucket lock) | Code complete | Accounts and settings: section 1 |
| XFD-31, XFD-36, XFD-39 (Iceberg legs of the consistency checks) | Code complete | The same settings: section 2 |
| XFD-22 (placement policy) and the hosted read copies | Code complete | Accounts and settings: section 3. Nothing in the repo fills a hosted index copy |
| XFD-44, XFD-46 (Superset twin, its import) | Code complete; the import is the bootstrap | A host and secrets: section 4 |
| XFD-48 (live alerts), XFD-49 (browser sign-in) | Code complete, off by default | Section 4 |

## 1. R2 object storage (XFD-11, XFD-12, XFD-18)

### Create (Cloudflare dashboard)

| What | Where | Variable |
| --- | --- | --- |
| Bucket | R2 → Create bucket | `SUBSTRATE_LEDGER_ARCHIVE_BUCKET` |
| S3 endpoint | R2 overview shows the account ID: `https://<account id>.r2.cloudflarestorage.com` (a jurisdiction bucket adds `.<jurisdiction>` after the ID) | `SUBSTRATE_R2_ENDPOINT` |
| S3 key pair | R2 → Manage API tokens → Create token, **Object Read & Write**, this bucket only. The page shows both values once | `SUBSTRATE_R2_ACCESS_KEY_ID`, `SUBSTRATE_R2_SECRET_ACCESS_KEY` |
| API token | A second token with **Admin Read & Write** (R2 Data Catalog and the bucket lock rules need it). Copy the token value, not its S3 pair | `SUBSTRATE_R2_API_TOKEN` |
| Data catalog | Bucket → Settings → R2 Data Catalog → Enable. Shows the catalog URI and warehouse name. Leave compaction and snapshot expiry **off** | `SUBSTRATE_ICEBERG_CATALOG_URL`, `SUBSTRATE_ICEBERG_WAREHOUSE` |
| Lock rule | Bucket → Settings → Bucket lock rules: prefix `ledger-archive/` (or `SUBSTRATE_LEDGER_ARCHIVE_PREFIX`), indefinite or longer than any TTL. Do not lock the catalog's own prefix | none |

Optional: `SUBSTRATE_R2_BUDGET_ALERT=on`.

### Check

The lock rules, with the token kept off the command line (`<account id>` as above):

```sh
printf '%s: Bearer %s' 'Authorization' "$SUBSTRATE_R2_API_TOKEN" |
  curl -sS -H @- "https://api.cloudflare.com/client/v4/accounts/<account id>/r2/buckets/$SUBSTRATE_LEDGER_ARCHIVE_BUCKET/lock"
```

Then the catalog, the bucket and one archived day. `DAY` is a `YYYY-MM-DD` that has a period archive ([ledger-retention-live.md](ledger-retention-live.md)).

```sh
SUBSTRATE_ICEBERG=shadow  bun scripts/iceberg-lakehouse.ts health               # catalog: ok, bucket: ok
SUBSTRATE_ICEBERG=shadow  bun scripts/iceberg-lakehouse.ts write-period DAY     # would commit
SUBSTRATE_ICEBERG=enforce bun scripts/iceberg-lakehouse.ts write-period DAY     # committed
SUBSTRATE_ICEBERG=enforce bun scripts/iceberg-lakehouse.ts drill                # every period verified
```

With `SUBSTRATE_LEDGER_ARCHIVE_GATE=on`, a TTL is refused as `retention_unlocked` or `retention_unreadable` until the lock rule and the API token are right. The engines' catalog statements and the maintenance unit are in [iceberg-lakehouse.md](iceberg-lakehouse.md); give Databend and ClickHouse an **Object Read only** key.

## 2. Iceberg legs of the consistency checks (XFD-31, XFD-36, XFD-39)

No further credential. With `SUBSTRATE_ICEBERG=shadow` or `enforce` and section 1's variables, `check:resources` reads the lakehouse.

```sh
bun run check:resources verify --period DAY            # iceberg: match
bun run check:resources triple --period DAY            # agree (needs GREPTIME_URL and DATABEND_URL too)
bun run check:resources backfill --plane iceberg --from DAY --to DAY2                               # dry run
bun run check:resources backfill --plane iceberg --from DAY --to DAY2 --cursor FILE --apply         # enforce only
```

The lakehouse holds archived days only, so choose `DAY` among them. A day it does not hold is `failed`, not a mismatch.

## 3. Hosted placement (XFD-22 and the read copies of XFD-23, XFD-24, XFD-25)

A hosted store only sits in front of a local one, and only for reads ([ADR 0027](../adr/0027-hosted-read-copies.md), [data-planes](../data-planes.md)). Take each store you want; the others stay unset.

First set `SUBSTRATE_DB_CLOUD_SUFFIXES` to the domain of each hosted host, two labels or more, comma-separated. A plaintext URL under a listed domain refuses boot.

| Store | Create | Variables |
| --- | --- | --- |
| Index read copy | A Postgres service (Timescale Cloud console → Create service). Make a read-only user; copy its connection string | `SUBSTRATE_INDEX_CLOUD_URL`, ending `?sslmode=verify-full` |
| Warehouse twin | Databend Cloud console → a warehouse and a SQL user | `DATABEND_CLOUD_URL`, `DATABEND_CLOUD_USER`, `DATABEND_CLOUD_PASSWORD`, `SUBSTRATE_DATABEND=shadow` |
| Cache | Dragonfly Cloud console → a data store with TLS and eviction off | `DRAGONFLY_URL` (`rediss://`), `SUBSTRATE_DRAGONFLY_GATE=enforce` |

The index copy serves one read, the recently updated rows of `graph_index`. The repo does not fill it: set up Postgres logical replication of that table from the local database (`CREATE PUBLICATION` locally, `CREATE SUBSCRIPTION` on the copy; the copy must be able to reach the primary), or leave the variable unset. An empty copy is answered from the local index; replica lag is not detected.

### Check

```sh
bun run databend:sync --target=cloud --dry-run    # lists statements, sends nothing
bun run databend:sync --target=cloud              # fills the twin (needs shadow or enforce)
```

Set `SUBSTRATE_DATABEND=enforce` when the twin is filled (it needs `DATABEND_URL` as the fallback). Restart, then call the `fabric_status` tool: `cloud` has one row per hosted store, and each reaches `state: ok` after its first use. A wrong setting refuses boot and names the variable.

## 4. Superset hosting and sign-in

The record, roles and review checklist are in [superset-twin.md](superset-twin.md). It needs a host with Docker, a TLS proxy in front of the loopback port, and a route from it to Databend. There is no Superset cloud account to open.

| Value | Where it comes from | Variable |
| --- | --- | --- |
| Superset secret key and guest-token secret | `openssl rand -base64 48`, one each | `SUPERSET_SECRET_KEY`, `SUPERSET_GUEST_TOKEN_SECRET` |
| Warehouse user | `infra/superset/reader-grants.sql`, then the two commands in its header | `SUPERSET_WAREHOUSE_URI` |
| Superset service user | `superset fab create-user` in the container, role `substrate_service` | `SUBSTRATE_SUPERSET_USER`, `SUBSTRATE_SUPERSET_PASSWORD` |
| Superset's public `https` origin | your proxy | `SUBSTRATE_SUPERSET_URL` (browsers load the frame from it too) |
| Substrate's public `https` origin | your deployment | `SUPERSET_EMBED_ORIGIN`; set it before the bootstrap |

Then `SUBSTRATE_SUPERSET=on` and `SUPERSET_COOKIE_SECURE=on`, and check:

```sh
SUBSTRATE_TEST_SUPERSET=on bun run smoke:superset
bun run dashboards:diff
```

### Browser sign-in (XFD-49)

Set `SUBSTRATE_SUPERSET_BROWSER_SIGNIN=on` and restart. Open `https://<substrate origin>/superset/view?dashboard=ledger`: the browser asks for a user name and password. Any user name; the password is a surface token (`SUBSTRATE_TOKEN_<SURFACE>`), preferably your own. The browser keeps it until it closes, so do this only over TLS and on your own machine.

### Live alerts (XFD-48)

1. `openssl rand -hex 32` → `SUBSTRATE_SUPERSET_WEBHOOK_SECRET` for substrate. `SUBSTRATE_NATS` must not be off ([nats-promotion.md](nats-promotion.md)). Restart.
2. On the Superset host set `SUPERSET_REDIS_URL=redis://redis:6379/0`, then `docker compose -f infra/superset/compose.yaml --profile alerts up -d --build`.
3. In Superset, on an alert, add a **Webhook** recipient: `https://superset:<the secret>@<substrate origin>/superset/alert`. Send it as text.

The secret opens that one route. Superset stores it in the recipient and writes the URL to its own log, so treat both as secret, and rotate by changing the variable and the recipient. Anyone who reads it can post alerts from anywhere that reaches the route: if the proxy in front of substrate can filter by source address, accept `POST /superset/alert` only from the Superset host.

The alert Redis has no password. It sits on an internal network that only the worker and beat join; keep the web service and anything else off it.

Check: let an alert fire. Superset's report log shows success (substrate answered 202), and one `fabric.alert.superset.fired` event is published. Without credentials the route still answers 401:

```sh
curl -sS -o /dev/null -w '%{http_code}\n' -X POST -H 'content-type: application/json' -d '{}' "https://<substrate origin>/superset/alert"
```

## Turning it off

Unset the variables added above (or set each switch to `off`) and restart. Superset: `docker compose -f infra/superset/compose.yaml --profile alerts down`. Revoke any token no longer used.

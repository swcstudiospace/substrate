# Langfuse maintenance

`scripts/langfuse-maintain.ts` keeps one Langfuse project tidy. It is a dry run unless told otherwise.

## Tasks

With no task named, all run in this order.

| Task | Reads | Writes under apply |
|---|---|---|
| `health` | `/api/public/health` (always runs; its version picks the routes) | none |
| `score` | traces started in the `--since-hours` (plus 15 minutes of overlap) ending 15 minutes ago, ERROR observations | BOOLEAN scores `maint.has_output` and `maint.error_free`; ids are hashed from trace and name, so a rerun updates them |
| `curate` | ERROR observations that started in the same window as `score` | redacted items in `--dataset`, at most `--max-items`; a trace already referenced by any dataset item is left alone |
| `prompts` | prompt list | none: reports prompts with no `production` label, not updated for 180 days, or with more than 20 versions |
| `cost` | daily cost, 15 complete UTC days | none: flags yesterday when it exceeds 3 times the 14-day median and 1 USD |
| `prune` | traces older than `--retention-days` | deletes at most `--max-delete` traces, 50 per call |

Prune never deletes a trace tagged `keep` or referenced by a dataset item. It reads both sets when it selects traces and again before each delete call; if it cannot read all of either set, it deletes nothing further. A tag or reference added after that last read does not stop the call. Langfuse deletes asynchronously (typically within 15 minutes) and a deletion cannot be undone.

`curate` removes recognised credentials from trace text (by JSON key and by pattern, in plain text too). It does not remove personal data written in prose, and a curated item keeps its source trace from being pruned until the item is deleted.

Defaults: `--retention-days 90`, `--max-delete 500`, `--since-hours 24`, `--max-traces 500` (traces scored, up to two scores each), `--max-items 50`, `--dataset substrate-maint-failures`.

Each run posts one event to Substrate (`action: langfuse.maintenance`) with counts and ids, never trace text or prompt names; it is a `warning` when a task failed or cost is anomalous. Prompt names appear only in the job's own output.

Exit codes: 0 done, 1 a task failed, 2 bad arguments or not configured.

## Server versions

| Server major | Trace reads | Metrics |
|---|---|---|
| 4 and later, and Cloud | `/api/public/v2/observations` | `/api/public/v2/metrics` |
| 3 (self-hosted) | `/api/public/traces`, `/api/public/observations` | `/api/public/metrics` |

Langfuse Cloud removed the v1 trace, observation and metrics reads on 2026-11-16. Both majors use `POST /api/public/scores` (one score per call), `/api/public/dataset-items`, `/api/public/v2/datasets`, `DELETE /api/public/traces` and `/api/public/v2/prompts`. The last is deprecated on v4 and is due for removal in the next Langfuse major; move to `/api/public/v3/prompts` before upgrading past v4. See <https://langfuse.com/faq/all/deprecated-api-migration>.

## Set up

1. In `/etc/substrate/substrate.env` set `LANGFUSE_HOST` (https, or http on loopback), `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY`. The summary event uses the `substrate` bearer (`SUBSTRATE_TOKEN_SUBSTRATE`) and is sent to `SUBSTRATE_URL` only if that is https or http on loopback.
2. Dry run from the release directory, with that environment loaded:

   ```sh
   bun scripts/langfuse-maintain.ts
   ```

   Check the `prune` counts and ids before enabling writes. Tag anything to preserve with `keep`.
3. Install the timer:

   ```sh
   install -m 0644 infra/vps/substrate-langfuse-maintain.service infra/vps/substrate-langfuse-maintain.timer /etc/systemd/system/
   systemctl daemon-reload
   systemctl enable --now substrate-langfuse-maintain.timer
   ```

4. To let the scheduled run write, add `LANGFUSE_MAINT_APPLY=1` to the environment file. By hand, pass `--apply`.

The unit already mounts the filesystem and `/root` read-only. Also install the sandbox drop-in, `infra/vps/substrate-langfuse-maintain.service.d/30-sandbox.conf.example`, which drops capabilities and kernel access; its header has the test and install commands.

Rollback: remove `LANGFUSE_MAINT_APPLY`, or `systemctl disable --now substrate-langfuse-maintain.timer`.

# GSPL nightly canary — runbook

| | |
| --- | --- |
| Question | Did the loop pipeline (emit → parse → normalize → project → frontier → aggregate → hot cache → batch → recall → replay) survive the night unbroken? |
| Trigger | The scheduled nightly run of `bun scripts/gspl-canary.ts`, or a manual run before a release. |
| Who | Automation runs the canary and files the receipt. A human owns the response when the verdict is `red`. |
| Scope | One synthetic fixture graph over the fixture runtime. No live services: the hot cache is in-memory, recall sources are injected, batch prove-in is a local Merkle root. The script, its tests (`scripts/gspl-canary.test.ts`), and this note are the deliverable; sibling units own the coverage and runbook files. |
| Blast radius | Reads only. The canary writes nothing and calls no live service. |

## The stance (read this first)

- The canary runs inside this repo's checkout, hermetically. A green run proves
  the fixture loop end to end; it claims nothing about live planes.
- A red verdict is a **production failure** of the loop pipeline. Unlike a
  `chain-unreachable` devnet verdict (see `docs/runbooks/loop-reanchor.md`),
  which is a backlog, a canary red is never treated as "waiting": it pages the
  owner and blocks the next release until it goes green again.
- The devnet leg is the one exception: without `SUBSTRATE_DEVNET=1` the
  batch-prove-in step reports the `devnet` store as `skipped` with its reason.
  A skip is not a failure; a red ledger with a skipped devnet is still red.

## 1. Schedule recommendation (document only)

- **Daily, over active graphs.** Run once a day, after the night's loop
  activity, so the fixture receipt always reflects a graph that was live
  within the last 24 hours. The exact hour is left to ops: any fixed nightly
  slot that keeps the receipt fresh is correct.
- **No timer is installed by this unit.** Installing a cron/systemd timer is
  separate ops work. Until that lands, the schedule exists only as this
  recommendation: a missed night must be called out in the nightly status
  as "canary not run", never silently treated as green.
- Suggested manual command, equivalent to the timer:

```sh
bun scripts/gspl-canary.ts
```

With `SUBSTRATE_DEVNET=1` the devnet store is witnessed instead of skipped.
The live devnet witness is still a local prove-in (gate batches + Merkle
roots); no RPC is required by the hermetic run.

## 2. Receipt location

- **Stdout, one JSON object.** Every run — green or red — prints exactly one
  JSON receipt to stdout and nothing else:

```json
{ "steps": [{ "name": "parse", "ok": true, "durationMs": 1.2 }],
  "stores": { "hindsight": { "status": "ok" }, "lightrag": { "status": "ok" },
              "timescale": { "status": "ok" }, "greptime": { "status": "ok" },
              "dragonfly": { "status": "ok" }, "devnet": { "status": "skipped" } },
  "verdict": "green", "failedStore": null }
```

- Exit `0` is green, exit `1` is red. `failedStore` names the failing store
  on red; the matching entry under `stores` carries `status: "failed"` and
  the reason.
- **Capture stdout to the receipt archive** (one file per night, e.g.
  `receipts/gspl-canary-<date>.json`). The stdout object is the receipt of
  record; there is no other file the run produces.
- Store table in the receipt: `hindsight` (recall pack), `lightrag`
  (parse / normalize / project / frontier / replay), `timescale` (clock DDL
  and phase-duration counts), `greptime` (ingest-lag samples),
  `dragonfly` (hot-cache flush + identical repopulate), `devnet`
  (batch + prove-in).

## 3. Red verdict: failure = production failure

1. Read `failedStore` and the step marked `ok: false`. That store's plane
   owns the fix.
2. Re-run once to rule out a transient before declaring: `bun scripts/gspl-canary.ts`.
3. If still red, treat it as a production failure of the loop pipeline: page
   the owner, block the next release, and file the receipt verbatim with the
   incident. Do not downgrade the alert to "backlog" and do not skip the
   failing store.
4. A red whose only blemish is `devnet: skipped` is not red at all (verdict
   stays `green`). `skipped` with its `SUBSTRATE_DEVNET` reason is the
   expected hermetic shape; only `failed` fails the run.
5. Close out only when the next receipt is `green` again; keep the red
   receipt in the archive as evidence.

## 4. Owner brief checklist

- Last green receipt date, and whether any night since has a receipt at all
  ("canary not run" is reported as its own state).
- On red: the `failedStore`, the failing step, and its reason, quoted from
  the receipt.
- Whether `devnet` was `ok`, `skipped` (with reason), or `failed`.

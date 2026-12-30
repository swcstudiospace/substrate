# Runbook — recall replay: compare source weights against recorded recalls

With `SUBSTRATE_RECALL_REPLAY=on` (and Redpanda not off), each computed recall is recorded on the topic `fabric-cdc.recall`:
ids and per-source ranks, never query or entry text. The replay re-ranks those recalls under two weightings and compares them,
using the verdicts callers gave through recall feedback (`SUBSTRATE_RECALL_FEEDBACK=on`).

## Run it

With `SUBSTRATE_REDPANDA`, `SUBSTRATE_REDPANDA_PROXY_URL` and `SUBSTRATE_PG_URL` set:

```sh
bun scripts/recall-replay-run.ts --baseline '{}' --candidate '{"index":2}'
```

A weighting is a JSON object of source name to weight; a source it does not name weighs 1. `--k` sets how many top hits the hit
rate covers (default 3) and `--max` caps the records read (default 100000).

The run is read-only: it publishes nothing and writes no table. It reads in a new consumer group each time.

## Read the report

- `recalls` / `skipped`: records replayed, and records that did not parse.
- `topChanged`: recalls whose first hit differs under the candidate.
- `hitRate`: the mean share of helpful verdicts (`used`, `helpful`) among the top `k` under each weighting, over `judged`
  recalls. `ignored` and `contradicted` count against; a hit with no verdict is left out. Both rates are `null` when nothing
  was judged.

Exit status: 0 report printed, 1 the topic or the database could not be read, 2 usage or configuration.

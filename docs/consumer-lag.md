# Consumer lag as telemetry (G17)

"Guaranteeing the telling", item 17. Rides on the subscriber registry (G6) and checkpoints (G7): `SUBSTRATE_CONSUMERS=on` also registers `consumer_lag`. No migration. `SUBSTRATE_CONSUMER_LAG_SAMPLE_S` (default 60, 0 is off) sets the sampling interval.

A consumer falling behind announces itself in numbers before its silence becomes a mystery.

- **`consumer_lag {name?, surface?}`**: for each registered consumer, from its recorded position: `lag_events` (events strictly after its checkpoint, of the kinds it registered for when it named any) and `lag_seconds` (how long the oldest of them has waited), with a state: `caught-up`, `behind` (the oldest waiting over 60 s), `stalled` (over an hour), `no-position` (never checkpointed: not counted as caught up) or `retired`; plus a summary (counts per state, the worst lag, the worst offenders first). Your own consumer by name; an operator can name `surface` or leave the name out for all of them; anyone else gets `not-found`.
- **A failed read is never "caught up".** If the registry, a position or the ledger count cannot be read, the answer is 503 and nothing is sampled.
- **The ledger telemetry.** Every `SUBSTRATE_CONSUMER_LAG_SAMPLE_S` the sampler writes the worst lag to the metric history in GreptimeDB as two gauge series, `consumer.lag_events` and `consumer.lag_seconds` (added to the allow-list, event-written like `planning.transition`, unlabelled so the series set stays closed and bounded). It runs only with the registry on and `SUBSTRATE_METRICS_HISTORY=on`, and the series are queryable under `SUBSTRATE_METRICS_HISTORY_SERIES=extended`.
- **`fabric_status`.** With the registry on, the reply gains a `consumer_lag` field beside the unchanged ten resource rows: the summary, or `{available: false}` when it could not be read.

Not covered: lag is per consumer on demand and as a worst-case series; there is no per-consumer series in the history, because a closed label set cannot hold arbitrary consumer names. Pair the summary with an alert on `consumer.lag_seconds` rather than a per-consumer dashboard.

# Scheduled reconciliation drills (G19)

"Guaranteeing the telling", item 19. `SUBSTRATE_DRILLS=on` runs the drills every `SUBSTRATE_DRILLS_INTERVAL_S` (default 900, clamped 60..86400). No migration. Off by default; `drill_run` (operator) and `drill_status` exist regardless.

A drill is a bounded diff of derived state against the ledger it is derived from. A divergence means something was told wrongly or not at all.

| Drill | Compares | Divergence |
| --- | --- | --- |
| `event-outbox` | the ledger's recent events against the dataplane outbox (G1/G2 sweep) | stored events that had no announcement (the sweep repairs them) |
| `loop-snapshot` | each recently snapshotted loop graph's snapshot-plus-tail state with a full fold (F21), up to 10 graphs | a node whose state differs |
| `consumer-positions` | each live consumer's checkpoint (G7) with the ledger | a checkpoint later than the newest event, or naming an event that is gone |
| `seq-continuity` | the last hour's per-session `_seq` (G5) in chain order | a skipped number inside the window (a window's first event is never a gap) |

- A drill whose subject is off is `applicable: false`; one that cannot read what it needs is `ok: false` with an `error`. Neither is a pass.
- **Divergence is a warning note**, `drill.divergence` under session `drills`, written once per drill and divergence signature per hour (refs and counts, never event content). `drill_status` returns the last result of each.
- Results are in-process since boot. A consumer's own derived state lives outside the substrate; its drill is one more registered check of the same shape.

Not covered: no destructive repair beyond the outbox re-announcement; the loop-snapshot drill reads only graphs snapshotted in the last six hours; nothing was run against a live ledger from here.

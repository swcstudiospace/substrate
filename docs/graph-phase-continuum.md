# Graph Phase Continuum

Each node of a loop graph has one phase state: `proposed`, `active`, `gated`, `held` or `landed`
([ADR 0028](adr/0028-graph-phase-continuum.md)). Substrate derives it from the node's stored `loop.transition` events;
you never write it directly.

## Turning it on

| Setting | Meaning |
|---------|---------|
| `SUBSTRATE_GPC=shadow` | Records each edge in Databend and on JetStream; refuses nothing |
| `SUBSTRATE_GPC=enforce` | Also refuses illegal transitions; needs `GREPTIME_URL` and `DATABEND_URL` |
| `LANGFUSE_HOST`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` | Sends one span per attempt to Langfuse (`https`, or `http` on loopback). A refused export is counted (`export_failed`) and sent again on the graph's next sync |

The JetStream record needs `SUBSTRATE_NATS` set to `shadow` or `enforce`; without it the flow reads `unavailable`.

Run `shadow` first and read `graph_continuum` for the graphs you care about: its `refusals` are exactly what
`enforce` would reject.

`enforce` in production rests on owner ruling FR-42 (Forensic W4), which is held outside this repository and is not verified here (see ADR 0028); this document does not record or verify which mode a deployment runs.

## Reading a graph

`graph_continuum { graph_id }` answers one entry per node:

```json
{ "node_id": "P1", "state": "held", "hold_origin": "gated", "node_seq": 3,
  "refusals": [], "ledger": "agreed", "flow": "agreed", "agreement": "agreed" }
```

`hold_origin` is where the node resumes to. A node held from a gate returns to the gate, and the gate still needs its
answer.

## What gets refused

| Code | Meaning | What to send instead |
|------|---------|----------------------|
| `state-mismatch` | The transition starts from a state the node is not in | Start from the node's current state |
| `illegal-transition` | For example: landed work moving again, or a hold from a gate resuming straight into work | New work is a new node; answer the gate first |
| `unresolved-evidence` | A landing whose receipt does not resolve | `evidence_refs: ["event:<id>"]` naming a stored event of the same graph |
| `unknown-state` | A state the contract does not map | Use a mapped state |
| `unrecordable` | The stored event would lose the transition (payload over 16 KB, or an unreadable `wall_ts`) | Shrink the payload |
| `graph-mismatch` | `graph_id` and `payload.graph_id` differ | Send one graph id |
| `ledger-unavailable` | The Databend ledger does not answer | Retry when Databend is back |
| `history-unreadable`, `history-truncated` | The history could not be read whole | Retry; a graph beyond 20,000 events needs a new graph |

A refused `events_emit` answers `stored: false` with `error: "continuum: <code>: …"`; a batch holding one refused
transition writes nothing.

## Operating it

- The Databend table is `<SUBSTRATE_DATABEND_DB>.continuum_transitions`. It is part of the Databend volume backup and
  the pruner leaves it alone.
- `diverged` means the Databend row or the JetStream head contradicts the event history. A warning event
  (`continuum.diverged`) is written to the graph; nothing is overwritten.
- A failed record is retried on a timer. After a restart, every graph with a `loop.transition` in the last 7 days is
  synced again, so a `lagging` node is repaired without a new transition; `graph_continuum` itself never repairs.

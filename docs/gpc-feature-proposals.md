# Graph Phase Continuum: ranked feature proposals

Date: 2026-12-23. For the owner to accept or decline; nothing here is built. Each rests on resources verified healthy
on the host (ledger, Databend, JetStream, Superset, Langfuse, the devnet anchor). See
[the continuum](graph-phase-continuum.md) for what exists: states, `shadow`/`enforce`, the `graph_continuum` tool,
the Databend and JetStream records and attempt spans. Size: S small, M medium.

| Rank | Feature | Why | Uses | Size | Risk |
| --- | --- | --- | --- | --- | --- |
| 1 | **Safe path to `enforce`**: a daily report of refusals and ledger/flow disagreements per graph; a graph moves to `enforce` after a clean week | Turns the gate on without surprising running work | Ledger, Databend | S | Low: report only |
| 2 | **Held and gated board** in Superset with time in state, and an alert when a node waits longer than a threshold | Stalled phases are invisible today | Databend `continuum_transitions`, Superset alerts, JetStream | S | Low: read only |
| 3 | **Evidence from CI and review**: a CI step emits the `landed` transition with the check and verdict events as `evidence_refs` | Makes "landed" mean what the merge rule says | GitHub Actions, `emit` | M | Medium: CI credentials and retries |
| 4 | **Phase history in the hourly anchor**: each graph's transition head joins the anchored heads tree | Tamper-evident phase history, checked with the existing inclusion proofs | Anchor job, devnet memo | M | Medium: memo format change |
| 5 | **Phase-scoped recall**: memory entries carry the node that produced them; recall can prefer landed, evidenced work | Fewer stale or abandoned conclusions in context | Memory fabric | M | Medium: ranking changes need evaluation |
| 6 | **Cost per phase attempt** on the Langfuse attempt spans | Shows where rework spends budget | Langfuse, budget ledger | S | Low |
| 7 | **As-of view**: `graph_continuum { graph_id, at }` folds history up to a time | Audits and incident review | Ledger | S | Low |
| 8 | **One estate board**: the kanbanos, swarm, ultrathink and realm mirrors in one view | One place to see work across products | Estate mirrors (PRs open), Superset | M | Depends on the mirrors being deployed |
| 9 | **Archive transitions to Iceberg** | Cheap long-term history | Iceberg, SeaweedFS | S | Low |

Not recommended: zero-knowledge proofs of phase history (see [Web3 feasibility](web3/feasibility.md)), and any tool
that writes phase states directly. States are derived from transitions; writing them would break the contract.

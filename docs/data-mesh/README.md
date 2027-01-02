# Data mesh and event currents

The decision record is [ADR 0037](../adr/0037-data-mesh-and-event-currents.md). This page is the specification. The
registry it describes is [`packages/mcp-server/src/mesh/products.ts`](../../packages/mcp-server/src/mesh/products.ts).
Anything under [Gaps](#gaps) is not built. No host was checked while writing this page.

## The two patterns

**Data mesh.** Each domain serves its own data as a product. The product has one authoritative writer, a stated purpose, an
owner, and ports. Other domains are meant to use those ports, not its tables.

**Event current.** The product's facts in motion: a registered fabric subject that says something changed. A current carries
ids, counts and closed reason codes, never content. Consumers react to it instead of asking again on a timer.

| Mesh principle | How Substrate meets it | Checked by |
|---|---|---|
| Domain ownership | Every product names the module that owns its contract | `products.test.ts` |
| Data as a product | Purpose, authority, currents, views, datasets, dashboards and topics declared per product | `products.test.ts` |
| Self-serve platform | NATS `FABRIC` stream, the transactional outbox, the Databend sync, Superset assets | fabric and warehouse tests |
| Federated governance | One subject registry with data classes; unowned names fail the build | `subjects.test.ts`, `products.test.ts` |

## Data products

Agents read this registry at runtime with the `mesh_describe` MCP tool (optional `product` id).

| Product | Answers | Authority | Currents | Views | Datasets | Dashboards | Topics |
|---|---|---|---|---|---|---|---|
| `ledger-evidence` | What happened, in what order, and is each hour anchored | GreptimeDB ledger | `fabric.ledger.*`, anchor, ledger and audit alerts | ledger chain, anchor, error burn | none | `ledger` | none |
| `work-coordination` | Who holds which work and what blocks it | Postgres index | `fabric.lease.*`, `fabric.gpc.*` | graph, lease, loop, swarm, handoff | none | none | none |
| `live-steering` | Which sessions are live and what was said to them | Postgres index | `fabric.steering.directive.queued` | steering | none | none | none |
| `memory-recall` | What is remembered and how recall performs | Hindsight | recall, telemetry, learning and recall alerts | memory, recall, contradictions, corpus, docs | `memory_recall_events`, `memory_plane_spans` | `memory-fabric`, `recall-latency` | `fabric-telemetry.recall` |
| `cognition` | What the nexus formed, recalled and decided | Anda nexus | `fabric.anda.*` | anda | none | none | none |
| `agent-activity` | Which tools each surface calls | GreptimeDB ledger | none yet | tool calls, resources | `memory_tool_events` | `agent-activity` | `fabric-telemetry.tool` |
| `fabric-health` | Are the currents and warehouse keeping up | NATS | dead letters, lag, sequence, anomaly and view subjects | sync lag, dead-letter trend | none | `fabric-health` | none |

## Event current contract

A current is complete when all of these hold.

| Term | Rule | Where it lives |
|---|---|---|
| Name | `fabric.<domain>.<entity>.<verb>`; a family ends in `.` | `fabric/subjects.ts` |
| Class | `authoritative` (never shed) or `derived` (rebuildable, shed first) | `fabric/subjects.ts` |
| Publish | From the outbox for state changes, so a crash cannot lose one | `fabric-outbox` |
| Delivery | At least once, `Nats-Msg-Id` for the duplicate window | `planes/nats-stream.ts` |
| Consume | Durable consumer, explicit ack, bounded redelivery, backoff | `fabric/dlq.ts` |
| Failure | One dead letter on `fabric.dlq.<subject>` with a reason code | `fabric/dlq.ts` |
| Ordering | Per aggregate; gaps are reported, never held back | `fabric/sequence-gap.ts` |
| Retention | 7 days and 1 GiB on the stream; history comes from the ledger and Iceberg | [event backbone](../fabric-event-backbone.md) |

## On the continuum

The [Graph Phase Continuum](../adr/0028-graph-phase-continuum.md) is the only lifecycle. A change to a product or current is
a node in it:

| Phase | For a product change it means |
|---|---|
| `proposed` | The contract is written in the registry change |
| `active` | Being built |
| `gated` | Waiting on a named question, such as a data-class or retention decision |
| `held` | Blocked, with a reason and the phase it returns to |
| `landed` | Served, with a receipt: a test run or an observed query |

"No loops" means two things here. No agent loop: work moves by phase transitions, and going back is a recorded `REPROPOSE`,
never a cycle. No polling consumer: new code subscribes to a current. Bounded iteration over a finite list is ordinary code
and is not what this rule is about.

## Dashboards

Superset reads warehouse views and ClickHouse copies of telemetry and traces, never an authoritative store. A warehouse
dataset belongs to the product that owns its view; any other dataset is named in its product's `datasets`. Every dashboard
also has one owning product, by slug: `ledger` belongs to `ledger-evidence`, `memory-fabric` and `recall-latency` to
`memory-recall`, `fabric-health` to `fabric-health`, and `agent-activity` to `agent-activity`. `memory-fabric` and
`agent-activity` are operator dashboards not offered by `GET /superset/view` (the guest role reads only aggregate views).
The assets under `infra/superset/assets` are applied by an operator; having them in the repository does not import them.

## Gaps

| Gap | What closes it |
|---|---|
| Steering waiters are still woken in process, so a second server instance would not wake | Restore the directive on the other instance when `fabric.steering.directive.queued` arrives |
| `agent-activity` publishes no current | A receipt current from the outbox |
| Many views have no Superset dataset | Datasets and a chart per product |
| Interval timers remain in product code (the ceiling is in `products.test.ts`) | Replace each with a current subscription or a database notification, lowering the ceiling |
| Nothing stops one domain reading another's tables | An import and query boundary check per product |
| No per-product freshness objective | An objective per view, judged from `wh_v_sync_lag` |

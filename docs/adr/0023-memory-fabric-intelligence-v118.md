# ADR 0023: v1.18 recall, cognition and analytics on the new planes (phases 120-123)

- **Status:** Accepted (decision recorded; every flag defaults off, no deploy, no live enablement)
- **Date:** 2026-12-16
- **Tickets:** Linear parent SPE-50867; Phase 120 SPE-50868, Phase 121 SPE-50871, Phase 122 SPE-50870, Phase 123 SPE-50869
- **Deciders:** Operator HITL, 2026-12-16 (scope, planes, gate, flagged writes). See `.planning/phases/119-dataplane-expansion/CONTEXT.md`
- **Affects:** `recall-enhance*.ts`, `cognition-*.ts`, `memory-class.ts`, `episode-consolidation.ts`, `plan-hint.ts`, `confidence-calibration.ts`, `reinforcement.ts`, `recall-replay.ts`, `recall-telemetry.ts`, `extra-planes-analytics.ts`, `embedding-drift.ts`, `memory-lineage.ts`, `slo-forecast.ts`; `service.ts` (memory search, claim, feedback, boot); `index-store.ts` (three read-only methods)
- **Supersedes:** nothing. Builds on ADR 0021 (NATS) and ADR 0022 (the three planes).

## Decision

Use the Qdrant, Redpanda and ClickHouse planes (ADR 0022) to make recall and memory smarter, with these rules for every feature:
a default-off flag, off byte-identical, fail-open, a bounded deadline, no new authoritative store, and the one Nexus write
(consolidation) behind its own `shadow`/`enforce` mode.

### Recall on the vector plane (phase 120)

The memory search keeps its read-through cache. Inside the cached load, an optional step fuses the index answer with a vector
answer by reciprocal-rank fusion (NF10), reranks by per-kind feedback utility (NF11), expands the vector query from the Nexus
concept neighborhood (NF12), and attaches an explain trace (NF15). Around the load, a process-local semantic cache (NF13) and
negative memory (NF14) skip a fan-out for a near-identical or a repeat-miss query. Safety:

- A vector hit is resolved to an entry through `IndexStore.memoryEntriesByIds`, which applies the search's own visibility rules
  (agent rows, graph rows, supersession, lifetime, repository scope). A hit the caller may not see is never served.
- Both in-process caches are expired by the cache's write epoch (any generation bump in this process) and a 60 s TTL, and are keyed by
  a hash of surface, scope, limit, supersession flag and repo, so one caller's answer is never served to another. Writes by another
  process are bounded by the TTL; a Dragonfly-backed key class would remove that gap and is a separate decision.
- Hybrid recall serves nothing new in `shadow`; `enforce` appends at most five vector-only entries.

### Cognition (phase 121)

Memory classification (NF16) tags a retained item `class:<name>`; the Hindsight bank stays the writer's, because a bank is its
owner (phase 101), so nothing is re-routed. Consolidation (NF17) summarizes three or more alike recent entries per writer, names every
source id, and in `enforce` observes the summary into that writer's own space with an idempotency key from the member ids; `shadow`
only plans. The planner hint (NF18) is one read-only recall under 800 ms, attached to a granted claim. Calibration (NF19) scores
the bandit's belief against each verdict, in process. The reinforcement scheduler (NF20) only decides what is due. Counterfactual
replay (NF21) is an offline library over recorded recalls.

### Analytics (phase 122)

Each memory search can publish one event (a hash of the query and counts, never text) to Redpanda; a sink drains it into
ClickHouse, committing only after the rows are flushed. Attribution (NF23), the burn forecast (NF26) and the lineage query
(NF25) are read-only service methods. Drift detection (NF24) watches per-bank centroids from the embedding sync. The lineage
names two gaps instead of hiding them: memory writes are not published through the outbox, and the CDC relay does not keep
message offsets.

### Trust and wiring (phase 123)

- **Write guard (NF28)** sits in the governance gate beside admission, after the exactly-once claim: a text that reads as an instruction
  to whoever recalls it (an override of earlier instructions, a role-marker token, a tool-call imitation, an exfiltration directive,
  hidden characters) is recorded in `shadow` and refused `guard.injection` in `enforce`, with the key released. The rules look for
  the shape of an instruction, not for words, and a fixture corpus asserts every hostile example is flagged and no benign one is.
  The verdict names rule ids only, never the text.
- **Quota (NF29)** caps the live entries one writer may hold; the gate refuses a write at the cap as `quota.exceeded`. A supersession
  does not grow the count. The cap is soft: the count is read before the insert and not locked, so concurrent writes can pass it by the number in flight. **Payload safety (NF29):** the vector payload is allowlisted (id, bank, hash, kind, time), no value may change under
  the redactor, and the text is redacted before it is embedded; a point that fails is refused, never stored.
- **Wiring phase 117 (NF27)** is partial, by decision. MF27's scorecard now has an index-backed port (`SUBSTRATE_MEMORY_HEALTH`), and each
  number says what it is: recall figures are the surface's own, "contradicted" is feedback evidence rather than the MF11 detector, and
  write rejections are unmeasured and read `null`. MF29's anomaly detector now has a series reader over the recall events in ClickHouse
  (`SUBSTRATE_ANOMALY_DETECT`; surfaces are its sources) and a five-minute loop that publishes through the NATS plane. MF28 (the nightly
  canary needs a live Hindsight and a golden set) and MF30 (loop closure needs a lesson producer) stay unwired; v1.17 archive hold
  condition 2 is therefore NOT met by this milestone.
- **Failover drill (NF30)** (`docs/runbooks/plane-failover.md`) proves that with every v1.18 feature on and the planes down, the served
  search answer, write verdicts and fabric resource rows equal the all-off ones.

## Consequences

- Positive: recall gains a semantic leg and an explanation; learning loops have monitors; analytics have a columnar home; each
  piece is independently killable and costs nothing while off.
- Negative: the semantic cache and negative memory are per process; the calibration tracker resets on restart; the live paths
  of all three planes are verified only against fakes and injected `fetch`.
- Negative: consolidation is the first v1.18 write to the Nexus. It is idempotent and per-writer, but it is a write: enabling
  `enforce` is an operator decision after a `shadow` soak.

## Rejected alternatives

- **Routing a memory to a different Hindsight bank by class.** Rejected: it breaks bank = owner and would split one writer's
  history across banks. A tag carries the class without moving anything.
- **A new Dragonfly key class for the semantic cache.** Rejected for now: it touches the cache class contract, the metrics label
  set and their tests. The process-local cache is bounded and honest about its gap.
- **Serving vector hits straight from Qdrant payloads.** Rejected: entries are resolved from the index under the caller's visibility
  rules; the vector store holds ids and hashes, not text.
- **Writing a summary into Hindsight.** Rejected: its 0.9.1 API has no reflect endpoint, and composing client-side then writing to
  a second memory store would duplicate memory. The Nexus is the semantic tier.

## Operator gates (nothing in this ADR crosses them)

- Setting any v1.18 flag in a running estate; moving `SUBSTRATE_CONSOLIDATE` to `enforce`.
- Creating the ClickHouse table (`docs/runbooks/clickhouse-telemetry.md`).
- A Dragonfly key class for the semantic cache; a Kafka client; promoting any new plane to an authoritative path.

# SB-5 PLAN — Trace Assembly (F4) · SPE-45223

Branch: `fsm/sb-5-trace-assembly` · Playbook: feature (poteto-mode)
Sub-issues: SB-5.1 SPE-45259 · SB-5.2 SPE-45261 · SB-5.3 SPE-45263

## Wave 1 — assembly query: five layers, ledger-ordered (SB-5.1)

1. `packages/mcp-server/src/loop-trace.ts` (new), on the
   `loop-graph-query.ts` pattern (pure handlers: rows in, data out;
   sibling entry points injected):
   - Shapes: `TraceEntry` (`layer`, `ledger_pos`, `node_id`,
     `seq?` + `seq_space?`, `phase?` (envelope), `table?` (F1),
     `from_state`, `to_state`, `actor?`, `wall_ts`, `inferred?`),
     `TraceMarker` (layer + `ledger_pos`), `LayerStatus`
     (`present | marker-only | absent` + `reason?`),
     `TraceAnswer` (graph form) and `NodeTraceAnswer` (node form).
   - `classifyTraceRows(rows)`: walks the rows once, in stream
     order, assigning `ledger_pos`; applies CONTEXT decision 2's
     classification (F1 tables by prefix with the `swarm.workbook`
     exception; envelope transitions via `parseLoopTransition`,
     `pstack:`-prefixed states to pstack, the rest to ultrathink;
     `swarm_type === "loop.transition"` rows without F1 fields as
     swarm markers; unknown-table F1 events counted as
     `unclassified` with their tables named). Returns entries,
     markers, per-layer counts, the envelope events (for drift),
     and the refused/unclassified counters.
   - `assembleGraphTrace(deps, graph, rows, clock)` and
     `assembleNodeTrace(deps, graph, rows, nodeId, clock)`:
     group/filter, order (decision 3), layer statuses (decision 5 —
     statuses computed here, reasons attached in wave 2), drift via
     the graph queries' path (decision 7), latency via the injected
     clock (decision 8), truncation flag from the row count vs the
     cap the caller names.
2. MCP wiring in `mcp.ts`, beside the graph queries: a
   `loopRowsFor(graph_id)` helper next to `loopTransitionsFor`
   (same `queryEventsFor` call, returns the raw rows + cap flag),
   and two read tools — `graph_trace` (`{ graph_id }`) and
   `graph_node_trace` (`{ graph_id, node_id }`) — through
   `loopGraphFor`'s scoped refusal, answering `json(...)` like
   `graph_health`. Tool descriptions carry the redaction note
   (ids, states and counters only) and the layer taxonomy.
3. Tests `loop-trace.test.ts`: fixture rows byte-shaped from the
   two real contracts — envelope transitions from
   `loop-event.ts`'s schema (incl. a `pstack:`-prefixed pair) and
   F1 events copied as data from `swarm/loop_contract.py`'s
   `build_transition_event` output shape (tables swarm.lifecycle,
   swarm.workflow, swarm.workbook, realm.machine, ultrathink
   reference table) — asserting: every layer present in the graph
   form; entries ordered by `ledger_pos` across shapes; native seq
   carried with its `seq_space`; the node form returns only the
   node's entries; an unknown-table F1 event lands in
   `unclassified` with its table named; a refused envelope row is
   counted, not thrown.

## Wave 2 — layer-absence marking + drift honesty (SB-5.2)

4. Absent reasons per layer (CONTEXT decision 5), substrate-worded,
   attached wherever a layer is `absent` or `marker-only` in both
   forms; absent markers ordered after present entries in layer
   order.
5. Drift section on both forms via the shared computation; tests:
   an envelope-only graph reports swarm/workbook/realm/pstack
   absent with reasons (the unsandboxed-node case: a node with
   envelope + swarm entries and no realm entries says so); a
   marker-only swarm layer (today's tee shape: `swarm_type` rows
   with no F1 fields) reports `marker-only`, not `present`; drift
   on a stale projection reads `stale: true` with the lag the
   graph queries would report for the same inputs (same fixtures
   through both surfaces, equal drift sections).

## Wave 3 — p95 latency against the brief budget (SB-5.3)

6. Latency block on both answers (decision 8): the wiring binds
   `performance.now`; the pure assembly takes the clock by
   injection so unit tests stay deterministic.
7. `loop-trace.p95.test.ts`: assemble the wave-1 fixture graph
   (all five layers, multiple nodes) 200 times with the real
   clock; compute p95; assert p95 < `DEFAULT_GRAPH_BRIEF_BUDGET_MS`;
   print the measured p95 + max for the VERIFICATION record (the
   number is reported, not asserted — the assertion is only that
   the measured p95 sits inside the budget for the pure assembly).
8. Docs: a "Loop trace" section in `docs/projection-contract.md`
   (the taxonomy, the classification rules incl. the tee-marker
   honesty, ordering + seq spaces, layer statuses, the latency
   block). No event-vocabulary change (no new kinds/actions).
9. Gates: targeted suites → full `bun run verify` exit 0 →
   `check:phase-close` exit 0 (EVENT_KINDS 12, SURFACES 43
   unchanged) → PR via `gh` on the VPS → merge on green CI →
   Linear subs Done as they complete, parent at merge → Notion
   mirrors updated + verified → SUMMARY + VERIFICATION in this
   folder → RUNLOG entry.

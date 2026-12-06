# SB-5 SUMMARY — Trace Assembly (F4) · SPE-45223

Branch `fsm/sb-5-trace-assembly` → PR (see RUNLOG for the number and
merge commit). Greptile skipped per standing policy, recorded on the PR.

## What shipped

- **`loop-trace.ts`** — the five-layer trace assembly as pure handlers
  beside the graph queries. Layers are Swarm X10's taxonomy
  (`ultrathink`, `swarm`, `workbook`, `realm`, `pstack` — one trace
  concept across the stack). `classifyTraceRows` walks a graph's
  ledger rows once and classifies each transition-shaped row by
  payload shape: F1 contract events by table prefix (`swarm.workbook`
  is the workbook layer, not the swarm layer); substrate envelope
  transitions via `parseLoopTransition` (`pstack:`-prefixed states to
  the pstack layer, the rest to ultrathink); unknown-table F1 events
  counted as **unclassified, named by table**, never forced into a
  layer. Entries order by `ledger_pos` (the ledger stream position)
  and carry their native `seq` + `seq_space` — the envelope's
  per-graph seq and Swarm's per-ledger seq are never merged.
- **Layer statuses with reasons** (SB-5.2): every layer, per node and
  per graph, reads `present` / `marker-only` / `absent` with a reason.
  An unsandboxed node says its realm layer is absent and why. Drift is
  the graph queries' own section, computed by the shared
  `projectWithDrift` path. The row window is reported (`returned` /
  `cap` / `cap_reached`) — never a silent partial trace.
- **Latency block** (SB-5.3): every answer carries
  `{ assembly_ms, budget_ms: 1200, within_budget }`, the budget being
  `DEFAULT_GRAPH_BRIEF_BUDGET_MS` (the T10 brief-budget discipline).
  Measured p95 for the pure assembly over the 130-row five-layer
  fixture: **1.623 ms** (max 6.842 ms, 200 assemblies) — recorded in
  SB-5-VERIFICATION.md.
- **MCP tools** `graph_trace` (per-graph) and `graph_node_trace`
  (per-node) beside the graph queries, through the same
  scoped-refusal + fetch path as `graph_health`; admission class
  `read` (admission.ts) and fail-open audit decision (audit
  policy.ts), both registered per the SB-1/SB-3/SB-4 precedent — the
  two exhaustive-classification gates caught their absence on the
  first verify run and the registrations are the fix.
- **Docs**: §6 of `docs/projection-contract.md` (taxonomy,
  classification incl. the tee-marker honesty, ordering + seq spaces,
  layer statuses, the latency block). No migration, no new event
  kinds or actions, no new surfaces: EVENT_KINDS 12, SURFACES 43,
  `check:phase-close` exit 0.

## The tee finding (recorded, not fixed from here)

Swarm's tee (`swarm/substrate_tee.py:build_event`) copies only
`correlation_id` / `msg_id` / `swarm_type` into the substrate payload —
a tee'd F1 `loop.transition` arrives with its table/from/to/seq
**dropped**. The assembly therefore reports such rows as swarm
**markers** (`marker-only`, with the reason named) rather than
dressing them up as transitions. Carrying the F1 fields is Swarm's
program's fix (their SW-1/X10 line owns the tee); the moment they
land in the payload, this surface classifies them with no change
here — the classifier's F1 path is proven against the real
`build_transition_event` shape.

## NOT done (stands)

- **No production five-layer stream exists yet to assemble.** UT-6
  (Ultrathink envelope emission) has not started in the sibling
  program, and the tee drops F1 fields today (above). The done-when
  is met in the fixture-graph form the issue allows: rows byte-shaped
  from both emitters' real contracts assemble a complete five-layer
  trace through the same handlers the MCP tools serve. The
  production form lands when the siblings' emissions do; nothing
  here blocks it.
- No brief section for the trace (a brief change with its own budget
  accounting — named as a follow-up in SB-5-CONTEXT).
- No board query for trace completeness (SB-7.3 owns cross-project
  rollups).
- The seed/operator precedent is untouched: nothing was run against
  production.

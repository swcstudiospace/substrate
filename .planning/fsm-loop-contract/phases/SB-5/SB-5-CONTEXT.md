# SB-5 CONTEXT — Trace Assembly (F4) · SPE-45223

## Locked decisions (discuss step, from UPLIFT.xml + repo/sibling evidence)

1. **One trace concept across the stack.** The layer taxonomy is Swarm
   X10's (`swarm/loop_trace.py`, shipped): `LAYERS = (ultrathink, swarm,
   workbook, realm, pstack)`, same names, same canonical order. F4 is
   the cross-project feature; substrate's hosted assembly and Swarm's
   local assembly must agree on what a layer is, or the five-layer
   trace is two dialects. This module adopts the taxonomy and the
   absent-marker convention (decision 5) rather than inventing a
   second one.
2. **Sources are the graph's ledger rows, classified by payload
   shape.** The assembly reads the graph's ledger rows once
   (`queryEventsFor`, payloads included, ascending) and classifies
   each transition-shaped row into exactly one layer:
   - **F1 contract events** — `payload.kind === "transition"` with a
     string `payload.table`: the table's prefix names the owning
     layer (`swarm.*` → swarm, `realm.*` → realm, `pstack.*` →
     pstack, `ultrathink.*` → ultrathink), with one exception:
     `swarm.workbook` → **workbook** (workbook is a layer, not a
     project). A table with any other prefix is **unclassified**:
     counted, and named by table in the answer — never forced into a
     layer.
   - **Substrate envelope transitions** — `payload.action ===
     "loop.transition"`, parsed by `parseLoopTransition` (the same
     parser the graph queries use; refused rows are counted, never
     thrown): a `from_state`/`to_state` carrying the `pstack:` prefix
     (the loop-pstack mapper preserves the host state as
     `pstack:<state>`) → **pstack**; otherwise → **ultrathink** (the
     GSPL phase loop is the reference FSM's layer; the entry carries
     the event's `phase`).
   - **Tee markers** — rows with `payload.swarm_type ===
     "loop.transition"` that carry no F1 fields. Verified in
     `swarm/substrate_tee.py` (`build_event`): today's tee copies
     only `correlation_id` / `msg_id` / `swarm_type` (+ a `status`
     string when present), so a tee'd F1 transition arrives with its
     table/from/to/seq **dropped**. Such a row evidences the swarm
     layer without transition detail: it is counted as a swarm
     **marker**, never dressed up as a transition entry. Fixing the
     tee is Swarm's program's work; this surface classifies the full
     contract shape when it arrives and says `marker-only` until then.
   - Every other row is not trace material (the ledger holds every
     kind; the trace is a transition view) and is ignored.
3. **Ordering is the ledger stream position.** Entries sort by
   `ledger_pos` — the row's 0-based position in the graph's ascending
   ledger stream (the Greptime ledger order the program names). Each
   entry also carries its native `seq` when the source event has one,
   plus `seq_space` (`"envelope"` or `"f1:<table>"`): the envelope's
   per-graph seq and Swarm's per-ledger seq are different spaces and
   are never silently merged into one numbering.
4. **Node key:** `row.node_id ?? payload.node_id ?? payload.entity.id`
   (F1 events name their node through the entity). The per-node form
   filters on it; the per-graph form groups entries by node key
   (nodes ordered by first `ledger_pos`, entries within a node by
   `ledger_pos`).
5. **Layer status, per node and per graph:** `present` (≥1 transition
   entry) · `marker-only` (≥1 marker, no transitions) · `absent`
   (with a reason, X10-style, substrate-worded — e.g. realm: "no
   realm-layer events recorded for this graph; Realm reaches the
   ledger only by host-carried projection and none has been carried
   for this graph"). Absent markers sort after present entries, in
   layer order (the X10 convention). A layer is never synthesised:
   no entry is invented to fill a layer.
6. **Redaction (the projection-contract rule):** ids, states, phases,
   tables, counters and timestamps only — never payload bodies,
   summaries or evidence content. The same rule the graph queries
   answer under.
7. **Drift is the graph queries' drift.** The answer carries the same
   `DriftSection` (`stale`, `projectedThroughSeq`, `fsmSeq`, `lagMs`)
   computed by the same path `graph_frontier` uses (the stored graph
   view + the envelope transition stream). The trace never reports a
   fresher picture than the projection it was assembled beside.
8. **Latency is measured, not asserted (SB-5.3).** The handler
   measures assembly with an injected clock; every answer carries
   `latency: { assemblyMs, budgetMs, withinBudget }` with
   `budgetMs = DEFAULT_GRAPH_BRIEF_BUDGET_MS` (1200 — the T10 brief
   budget from `brief-loop-compose.ts`). The p95 is measured in a
   dedicated test over the fixture corpus with a real clock and the
   measured number is recorded in SB-5-VERIFICATION.md.
9. **Truncation honesty.** The row fetch is capped
   (`MAX_QUERY_LIMIT`, the graph queries' cap). When a graph's stream
   hits the cap the answer carries `truncated: true` and the cap —
   never a silent partial trace.
10. **No storage, no vocabulary growth.** No migration (assembly is a
    pure read over ledger rows), no new event kinds or actions, no
    new surfaces. Two MCP read tools beside the graph queries —
    `graph_trace` (per-graph) and `graph_node_trace` (per-node) —
    through the same scoped-refusal + fetch path as `graph_health`.
11. **Done-when honesty.** No sibling run has yet landed a complete
    five-layer stream for a production graph in the ledger (UT-6
    envelope emission has not started in the ultrathink program; the
    Swarm tee drops F1 fields today — decision 2). The phase's proof
    is therefore the fixture-graph form the issue allows: ledger rows
    built byte-shaped from both emitters' real contracts (the
    envelope schema in `loop-event.ts`; the F1 event shape from
    `swarm/loop_contract.py:build_transition_event`, copied as data
    with its source named) assembling a complete trace from this
    surface alone, plus the marker-only path proven against today's
    real tee shape. The production gaps are named in the SUMMARY as
    sibling-side follow-ups, not fixed from here.

## Gray areas deferred by default

- No brief section for the trace in this phase: the brief already
  carries five ordered loop sections; a trace section is a brief
  change with its own budget accounting, named here as a follow-up
  rather than smuggled in.
- No board query for trace completeness in this phase (SB-7.3 owns
  the cross-project rollups; a completeness finding can ride that
  surface later).
- Cross-graph traces (a Swarm child graph nested in a parent run)
  are SB-7/SW-4 territory; this surface is one graph per answer.

## Done when (from the program prompt)

One real node from a sibling program's run assembles a complete
trace from this surface alone (fixture-graph form if no sibling run
has landed yet, recorded honestly). The fixture form is the expected
landing per decision 11: a fixture graph whose rows are the two
emitters' real shapes, with all five layers present, assembled
through the same handler the MCP tools serve.

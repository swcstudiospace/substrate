# UX specification — Agent-Substrate operator pages (v1.1.0, PROVISIONAL, lofi)

Source of truth for machine-checkable specs: `docs/design/ux-spec.json`.
Tokens: `design/tokens.json` v1.1.0 (single-writer A04; chart series
`color.chart.series-1..3` added, additive minor bump, no breaking change).
Brand guide: **missing** — system default theme applied, every spec flags
`provisional: true`, `fidelity: lofi`. Figma unavailable (E-DEP): ASCII
lofi wireframes below stand in for frames.

19 screens cover AC-1…AC-31: the original 10 (AC-1…AC-20) plus 9 new
screens for US-11…US-19 / F1…F7 (AC-21…AC-31), appending below.
Data screens (F1…F7) render charts as data tables first (accessible
text equivalent); series colours are the chart tokens, never the sole
encoding — every status also carries a text label.

## Global rules (apply to every screen)

- One level-1 heading per page, child headings in strict sequence
  (NFR-A1). Every image carries alt text; decorative images get `alt=""`.
- Focus order is document order; the focus ring is `color.focus.ring`
  `#1a56db` (6.18:1 on white, 5.68:1 on blue-50, 5.07:1 on blue-100 —
  `ux_focus_contrast_check`). On inverse surfaces (`#111827`, 2.87:1 —
  FAIL at 3:1) the ring is `#93c5fd` (9.84:1 on `#111827`,
  4.84:1 on `#1e40af` — `ux_focus_contrast_check`); every spec below
  names the inverse ring where an inverse surface appears.
- Every interactive target ≥ 44×24 px (checked compliant via
  `ux_target_size_check`; WCAG SC 2.5.8 minimum 24×24 plus spacing).
- Motion budget 300 ms max, every animation has a reduced-motion variant
  (`ux_motion_duration_check`): panel-fade 150, drawer-slide 200,
  chart-morph 300.
- Breathing room: spacing tokens are multiples of 4 px, base 4
  (`ux_spacing_scale_check`: 4,8,12,16,24,32,48 on scale).
- Breakpoints in order base 0, sm 640, md 768, lg 1024, xl 1280
  (`ux_breakpoint_order_check`).
- Ink flows: this repo is operator tooling, so flows are `operator` /
  `auditor` / `sre` / `security-reviewer`, never guest checkout.

## SCR-Closeout-Audit

- AC: AC-20 (AC-4, AC-6, AC-11, AC-17 human_needed rows shown deferred).
- Flow: operator reviews phase verdicts; each deferred row carries its
  resume command verbatim (D71…D68, spec.md §9).
- Wireframe (lofi):
  ```
  +--------------------------------------------------------+
  | H1 Closeout audit                                      |
  | H2 Phase verdicts (table)                              |
  |  phase | status        | evidence      | resume        |
  |  71    | human_needed  | link          | D71 cmd       |
  |  46    | deferred      | link          | D46 cmd       |
  | H2 Defect guard: 0 silent passes (AC-20)               |
  +--------------------------------------------------------+
  ```
- States: default, loading, error.network, error.validation,
  empty.phase, success.
- Focus order: h1-title, filter-input, row-evidence-link,
  row-resume-link, primary-action.
- Components: ds/Table@1.0, ds/StatusChip@1.0, ds/Link@1.0, ds/Input@1.0.

## SCR-Session-Boundary

- AC: AC-1, AC-2. Flow: operator runs suites; security-reviewer reads
  the 404-uniformity result.
- States: default, loading, error.network, error.validation,
  empty.suites, success. Empty state names the missing
  `SUBSTRATE_TEST_PG_URL` and routing to D71; never a bare blank.
- Focus order: h1-title, suite-filter, run-suites-button,
  result-table, evidence-link.
- Components: ds/Table@1.0, ds/Button@1.0, ds/StatusChip@1.0,
  ds/Input@1.0.

## SCR-CrossRepo-Ops

- AC: AC-3, AC-4. Flow: operator inspects the fan-out operation and
  step rows; the route decision (AC-4) is a manual entry with a
  validation error state until the operator records it.
- States: default, loading, error.network, error.validation,
  empty.operations, success.
- Focus order: h1-title, operation-filter, step-table,
  record-decision-button, decision-input, submit-decision.
- Components: ds/Table@1.0, ds/Button@1.0, ds/Input@1.0,
  ds/StatusChip@1.0.

## SCR-Reconcile-Report

- AC: AC-5, AC-6. Flow: operator reads per-layer counts on a clean
  tick; a dirty tick names the first mismatching key in words
  (never colour-only).
- States: default, loading, error.network, error.validation,
  empty.ticks, success.
- Focus order: h1-title, tick-select, counts-table, evidence-link.
- Components: ds/Table@1.0, ds/Select@1.0, ds/StatusChip@1.0,
  ds/Link@1.0.

## SCR-Reflect-Citations

- AC: AC-7, AC-8. Flow: auditor verifies the bounded redacted
  retrieval row and the shadow-mode re-rank report; authority score is
  rendered as a number plus its four weights (0.35/0.20/0.15/0.30), so
  the AC-8 formula is readable, not a bare badge.
- States: default, loading, error.network, error.validation,
  empty.retrieval, success.
- Focus order: h1-title, query-input, run-search, citations-list,
  rerank-report.
- Components: ds/Input@1.0, ds/Button@1.0, ds/List@1.0,
  ds/StatusChip@1.0.

## SCR-Steering-Brief

- AC: AC-9, AC-10, AC-11. Flow: operator reads sessions / steering /
  handoff sections inside the compact byte cap; the omitted line names
  dropped sections in words; 503 audit-refusal is a named error state
  with the directive "still queued" copy, not a silent retry.
- States: default, loading, error.network, error.validation,
  empty.brief, success.
- Focus order: h1-title, profile-select, queue-directive, ack-button,
  brief-output.
- Components: ds/Select@1.0, ds/Button@1.0, ds/TextArea@1.0,
  ds/StatusChip@1.0.

## SCR-Worktree-Fleet

- AC: AC-12, AC-13. Flow: operator reads the merge order and the
  shared-file pairs as a table with branch names; prune results show
  removed / kept (dirty + primary) explicitly.
- States: default, loading, error.network, error.validation,
  empty.worktrees, success.
- Focus order: h1-title, fleet-filter, conflict-table, prune-button,
  prune-result.
- Components: ds/Table@1.0, ds/Button@1.0, ds/Input@1.0,
  ds/StatusChip@1.0.

## SCR-Ingest-Evidence

- AC: AC-14, AC-15. Flow: auditor checks per-repository graph
  presence; each of the 12 non-empty repositories shows sampled
  entities/relations; each of the 3 empty repositories shows its one
  recorded reason; the dry-run marker is visible on all 15 rows.
- States: default, loading, error.network, error.validation,
  empty.graph, success.
- Focus order: h1-title, repo-filter, presence-table,
  sample-entities-link, sample-relations-link.
- Components: ds/Table@1.0, ds/Input@1.0, ds/Link@1.0,
  ds/StatusChip@1.0.

## SCR-Tracker-Mirror

- AC: AC-16, AC-17; NFR-A1; NFR-I1. Flow: operator verifies every
  tracked phase has one Linear SPE- issue plus one Notion mirror row
  plus one evidence link; the DoD gate blocks Done (a disabled action
  with a named reason, focusable and announced) until the gate verdict
  is recorded. Tracker text round-trips UTF-8 — no truncated glyphs.
- States: default, loading, error.network, error.validation,
  empty.mirror, success.
- Focus order: h1-title, parity-filter, issue-table,
  evidence-link, gate-verdict, done-action.
- Components: ds/Table@1.0, ds/Input@1.0, ds/Link@1.0,
  ds/Button@1.0, ds/StatusChip@1.0.

## SCR-Ops-Quality

- AC: AC-18, AC-19; NFR-P1, NFR-S1, NFR-C1. Flow: sre reads
  idempotency replay results, breaker state (closed/open/half-open
  after 5 failures and a 30 s probe), and the redaction audit chain.
- States: default, loading, error.network, error.validation,
  empty.quality, success.
- Focus order: h1-title, plane-filter, quality-table,
  breaker-state, evidence-link.
- Components: ds/Table@1.0, ds/Select@1.0, ds/StatusChip@1.0,
  ds/Link@1.0.

## SCR-Decomposition-Proposals

- AC: AC-21, AC-22. Flow: operator reviews 10 Linear issue proposals
  (phases 46, 61, 66, 67, 68, 71, 74, 76, 77, 78), 20+ sub-issue
  proposals and 10 Notion mirror proposals; each row shows its stable
  trace key `substrate:m<ver>:p<num>` and one of 8 canonical status
  enum values. The sync/approval action stays disabled with a named
  reason until the operator confirms Notion DB identity, Linear
  team/key and mapping approval — 0 external creates before that.
  Duplicate trace keys or non-enum statuses are `error.validation`.
- States: default, loading, error.network, error.validation,
  empty.proposals, success.
- Focus order: h1-title, proposal-filter, proposals-table,
  trace-key-link, approval-action.
- Components: ds/Table@1.0, ds/Button@1.0, ds/StatusChip@1.0.

## SCR-History-Partitioning (F1, AC-23)

- Flow: sre reads partition rows (rows, compressed rows, pruned,
  query p95); the 1000 rows older than 30 days must show compressed.
  Empty state names the missing history range. Chart series-1.
- States: default, loading, error.network, error.validation,
  empty.history, success.
- Focus order: h1-title, window-select, partition-table, evidence-link.
- Components: ds/Table@1.0, ds/Select@1.0, ds/StatusChip@1.0.

## SCR-Rollup-Freshness (F2, AC-24)

- Flow: operator compares source vs rollup counts for ledger, index
  and cache (diff must be 0) and rollup age < 60 s; stale is a named
  status, never colour-only. Series-2 for the fresh marker.
- States: default, loading, error.network, error.validation,
  empty.rollups, success.
- Focus order: h1-title, layer-filter, rollup-table, evidence-link.
- Components: ds/Table@1.0, ds/StatusChip@1.0.

## SCR-Telemetry-Views (F3, AC-25)

- Flow: sre compares raw vs hourly-downsampled bucket aggregates
  (within 1%) and 30-day raw fidelity at 100%. Series-3.
- States: default, loading, error.network, error.validation,
  empty.telemetry, success.
- Focus order: h1-title, view-select, bucket-table, evidence-link.
- Components: ds/Table@1.0, ds/Select@1.0.

## SCR-Burn-Forecast (F4, AC-26)

- Flow: operator reads forecast error (within 20% on the 30-day
  golden set) and forecast p95 < 2000 ms; pushdown is named per row.
- States: default, loading, error.network, error.validation,
  empty.forecast, success.
- Focus order: h1-title, window-select, forecast-table, evidence-link.
- Components: ds/Table@1.0, ds/StatusChip@1.0.

## SCR-Event-Log-HitRate (F5, AC-27)

- Flow: operator reads hit rate per read path (brief 300 s, memory
  600 s, graph 60 s lifetimes; hit rate ≥ 80%), replay duplicates
  (0) and degraded-authoritative reads (0 blocks).
- States: default, loading, error.network, error.validation,
  empty.eventlog, success.
- Focus order: h1-title, path-filter, hitrate-table, evidence-link.
- Components: ds/Table@1.0, ds/StatusChip@1.0.

## SCR-Causal-Recall (F6, AC-28)

- Flow: auditor verifies 50/50 recalled items each carry source +
  chain link; forget is a danger action requiring confirmation, and
  propagation to 3/3 banks is shown per item.
- States: default, loading, error.network, error.validation,
  empty.recall, success.
- Focus order: h1-title, recall-input, recall-list, forget-button,
  evidence-link.
- Components: ds/Table@1.0, ds/List@1.0, ds/Button@1.0 (danger).

## SCR-Hybrid-Retrieval (F7, AC-29)

- Flow: auditor runs a query over docs/planning content; every answer
  carries its cited source (100/100); metrics table shows recall@5
  ≥ 0.6 and ingest throughput ≥ 0.2 doc/s against thresholds.
- States: default, loading, error.network, error.validation,
  empty.retrieval, success.
- Focus order: h1-title, query-input, run-search, citations-list,
  metrics-table.
- Components: ds/Input@1.0, ds/List@1.0, ds/Table@1.0.

## SCR-Quality-Gate (AC-30, AC-31)

- Flow: operator reads tsc / bun test / verify + locks results
  against baselines (31 verify-parity, 113 phase-group) and the
  draft-PR + Greptile gate (0 unaddressed, 0 failed/skipped);
  a blocked gate names its blocker in words.
- States: default, loading, error.network, error.validation,
  empty.gates, success.
- Focus order: h1-title, gate-filter, gates-table, pr-link,
  greptile-link.
- Components: ds/Table@1.0, ds/StatusChip@1.0, ds/Link@1.0.

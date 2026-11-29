# N5 — Missing-info register (planning only)

Source task: SPE-41242 n5 · Notion `427bc1a0c7ae817d9361c3bcb4f71187`.
Grounding (read, no edits): `N2-DECOMP.md`, `N3-DESIGNS.md`, `N4-OPTIONS.md`
in this folder; ROADMAP phases 92–99; projection-unknown header-format
sources are the ultrathink program's Phase 1/4 references only.

No code changes, no commits, no merges. This doc is the deliverable.

## Settled owner decisions (use, do NOT re-ask)

These are closed per N4 §Settled defaults and the assignment brief.
They appear below only as fallbacks, never as open questions:

- **Backup destination:** Owner SSH host. Only the **hostname** is pending
  (named at Phase 5). Key = owner key, rotation 7 daily + 4 weekly,
  secrets-by-reference (names only).
- **Retention:** Auto 30-day gated, abstraction-verified; holds beat age.
- **Eval rule:** 5% recall standby OK (H1; H2 mirrors it — see A3).
- **Freshness labels:** 5m warn / 15m stale wherever a staleness threshold appears.

Where ROADMAP text still says "undecided" (e.g. Phase 96 "destination, key
custody, retention undecided"), N4 + this register supersede it except for
the hostname. Do not gate 96-U1 or any non-U2 work on re-asking settled values.

## How to read each entry

- **Unknown:** the exact missing fact.
- **Blocks:** which N2 unit(s) / N3 design section(s) / ROADMAP criterion
  cannot be closed without it.
- **Question:** the single HITL/discuss question that unblocks it.
- **Fallback:** the default that lets work proceed without an answer
  (PLAN.md records which fallback was assumed; VERIFICATION.md flags it).

---

### A1 — Projection header wire format (field names, order, encoding)

- **Unknown:** The exact on-disk header format: delimiter/comment marker,
  field names and order, checksum scope (which canonical bytes), `generated-at`
  syntax, and whether `correlation-id` is one field or two. N2 92-U1 and
  N3(a) give field *semantics* (runtimeId, seq, checksum, generated-at,
  correlation-id; all optional on read) but no wire syntax. The only
  authoritative source is the ultrathink program's Phase 1/4 references —
  **do not invent a format** from the graph_bindings `correlation_id`
  (swarm-level `1..200 chars [A-Za-z0-9._:-]`, ADR-0001) or from recall
  envelopes; those are different ids.
- **Blocks:** 92-U1 (parser + fixture matrix per missing-field case);
  92-U2 (which columns are nullable vs derived); 92-U4 (backfill must emit
  the same header); N3(a)/(b) implementation phases (parser module shape).
  Without the wire format, fixtures test an invented contract.
- **Question:** "Paste or link the Phase 1/Phase 4 header spec (exact field
  names, order, comment syntax, checksum scope); if no spec exists, confirm
  `N3(a) field table is the spec` and freeze it."
- **Fallback:** Implement exactly the N3(a) field table as the spec
  (opaque `runtimeId`/`correlation-id` ≤64 chars, `seq` int ≥ 0, sha256 hex,
  ISO-8601 `generated-at`; missing header → `legacy-unverified` +
  `missing-header`; never throw), and mark every fixture `spec-assumed`
  until the Phase 1/4 reference is cited in PLAN.md.

### A2 — Correlation-id format (ultrathink Phase-4) + backfill scope

- **Unknown:** (i) The Phase-4 correlation-id string shape (charset/length/
  examples) — N2 98-U1 and ROADMAP 98-1 cite "claude-ultrathink Phase 4
  format" without reproducing it. (ii) How far the "best-effort backfill
  from Linear/Notion links" goes (which link fields, what counts as
  fabricated vs linked).
- **Blocks:** 98-U1 (nullable columns + write-path validation + backfill);
  92-U1/U2 to the extent they pre-create the column; N3(e) id-passthrough
  (mint/rewrite rules). Conflating this id with the swarm
  `graph_bindings.correlation_id` would corrupt the ledger-adjacent write path
  N2 flags as sensitive (phase-73 tamper-evidence adjacency).
- **Question:** "Provide the Phase-4 correlation-id spec (charset, max
  length, 2–3 examples) and the backfill source list (e.g. Linear issue id +
  Notion page id only); confirm additive-nullable-columns-only, no
  chain/hash change."
- **Fallback:** Opaque string ≤64 chars, shape-validated only (length/
  charset), never dereferenced; legacy rows NULL + marked; backfill fills
  only ids already present on the row's Linear/Notion links, everything else
  stays NULL (never fabricated). Scoping stays additive-nullable per N2
  re-scope note 4.

### A3 — Eval thresholds (Y), measurement points, blinding scope

- **Unknown:** (i) H2's Y: 5% or absolute-ms bound — N4(b) recommends
  mirroring H1 but leaves Y open to rerun time. (ii) `recall@k`: which k
  (ROADMAP says recall@k; CI guards recall@5 −0.02 / MRR −0.03; N4 inconclusive
  path mentions "wider k"). (iii) RSS/disk measurement points (per-store peak
  RSS method — N4(a) notes no 7-day series exists in-repo). (iv) Blinding
  scope: what "where the harness supports it" (N2 94-U2) actually covers.
- **Blocks:** 94-U1 (pre-registration is void without X/Y, k, metrics
  points, corpus freeze, decision rule); 94-U2 (blinded runs); 94-U3
  (ADR numbers table). Measuring first and registering after = eval failure.
- **Question:** "Pre-register: H1 X=5% confirmed? H2 Y (=5% or explicit ms)?
  recall@k k value(s) + precision definition? Peak-RSS/disk measurement
  method? Which harness legs are blinded vs declared unblinded?"
- **Fallback:** X = 5% on recall@k and precision (settled); Y = 5% on p95
  (mirror H1) with absolute ms reported alongside; k = 5 (matches CI guard)
  + report k = 1/10 as context; peak RSS per store recorded by the rerun
  itself (no pre-existing series assumed); blind topology labels wherever
  the harness supports it and list every unblinded leg in PLAN.md. Any wider-k
  rerun is bounded and pre-registered, never rounded up to a pass.

### A4 — SLO numbers and semantics (lag definition, breach window, steering action)

- **Unknown:** (i) Numeric SLOs: ROADMAP 93-2 suggests p95 ingest < 5 min /
  brief staleness < 15 min; N3(d) proposes `provenance_lag ≤ 3600s` +
  `drift_open = 0 for > N polls (suggest 3)` — which pair governs, and is the
  5m/15m settled label pair (warn/stale) the same as the SLO pair or a
  display-only overlay? (ii) Lag definition inputs: "newest unreflected
  change" clock source + end-to-end file-change → graph latency sampler.
  (iii) "Alert once per breach window": window length + quiet-period length.
  (iv) Steering "labels/withholds above threshold": label text vs withhold
  scope (N3(d) says only the tag is withheld, never the line — confirm).
- **Blocks:** 93-U1 (instrumentation), 93-U2 (SLO + alert-once), 93-U3
  (brief header + steering read), 93-U4 (timing proof tolerances), N3(d)
  implementation. L0-1 explicitly requires SLO values recorded from discuss,
  no invented numbers.
- **Question:** "Confirm the two SLO numbers + breach-window/quiet lengths +
  lag clock source, and that withhold = tag-only (line still serves)?"
- **Fallback:** SLOs = ROADMAP suggestion (p95 ingest < 5 min, brief
  staleness < 15 min); display labels = settled 5m warn / 15m stale; drift
  breach = `> 0 for > 3 polls`; alert once per breach window with quiet
  period observed silent; steering appends `(stale)` / withholds only the
  `[prov …]` tag, never the line (fail-open read). All marked
  `discuss-assumed` until PLAN.md records real answers.

### A5 — Limits headroom, cold-start accounting, duplicate-PG closeout

- **Unknown:** (i) Headroom margin: N2 95-U2 and N4(e) require
  "discuss-decided headroom" as % + absolute MB from measured 7-day peak RSS
  — the number itself is pending, and no 7-day RSS series exists yet (N4(a)).
  (ii) Cold-start accounting: image-present vs cold-pull, per-run vs amortized
  (N4(d) says measure both, ROADMAP 95-3 says report it — the reporting shape
  is unset). (iii) Duplicate-PG: N4(f) already verdicts canonical =
  `SUBSTRATE_TEST_PG_URL` (action-owned), path (1) a legacy image-pin — but
  the *removal-vs-justify* evidence step (N2 95-U0) still needs its compose
  history + referencing-configs citation in-phase.
- **Blocks:** 95-U0 (duplicate-PG evidence closeout); 95-U1 (ephemeral stack
  + cold-host double-green); 95-U2 (limits on every container incl. prod +
  sizing evidence; a weekly-OOM limit = failure); SUMMARY reclaimed-RAM/disk
  + cold-start numbers.
- **Question:** "Set headroom (% + MB over measured 7-day peak RSS) and
  cold-start reporting basis (image-present and cold-pull seconds); confirm
  N4(f) canonical-URL verdict or reopen it with evidence?"
- **Fallback:** Headroom-inclusive (limit = peak + max(20%, 128 MB),
  stated per container; tight only with a recorded OOM-free parallel soak);
  7-day peak measured by the phase itself (no pre-existing series assumed);
  cold-start reported both ways (warm-image and cold-pull seconds per run);
  duplicate-PG closes per N4(f) (canonical `SUBSTRATE_TEST_PG_URL`, no second
  stack started/budgeted; compose profile, if added, sources the same URL
  contract).

### A6 — Backup host detail (only open item; decision otherwise settled)

- **Unknown:** Only the Owner SSH **hostname** (explicitly TBD at Phase 5).
  Destination class (SSH host), key custody (owner key), retention
  (7 daily + 4 weekly), secrets-by-reference, and inventory scope are settled
  (N4(g)); ROADMAP 96's "undecided" text is stale on those three points.
  Residual sub-unknown: Hindsight-bank choice at Phase 5 (back up vs accept
  re-retain, N4(g) table).
- **Blocks:** 96-U2 (nightly job cannot run until the hostname lands in
  PLAN.md — N2 gates U2 on HITL); 96-U3 first-drill supervision needs a
  reachable host. 96-U1 (inventory) and drill scaffolding are explicitly
  NOT blocked — proceed per N2 re-scope note 3.
- **Question:** "What is the Owner SSH backup hostname (and confirm
  Hindsight banks ride the same backup vs re-retain)?"
- **Fallback:** None for U2 execution — U2 waits for the hostname (that is
  the designed gate). Proceed with U1 inventory + U3 scaffolding against a
  clearly-marked placeholder host; nightly job and first supervised drill
  run only after the real hostname is recorded. Never close Phase 96 on an
  unrestored backup.

### A7 — Retention per-source defaults, abstraction checks, hold signals

- **Unknown:** (i) Default mismatch: ROADMAP 97-1 says raw transcripts expire
  at **7 days** default; settled decision says **auto 30-day** gated —
  which number governs, and per-source overrides for which sources?
  (ii) "Verified abstraction" predicate: what counts (lessons extracted +
  skill updates written + recall-verified — who attests each, and where is
  the bit stored?). (iii) Hold signals: exact FSM/collector predicates for
  open HITL / open Linear issues / active loops (N2 97-U2 says state, not
  age — the predicate list is unwritten). (iv) State-DB assessment list:
  which paths beyond `~/.hermes/state.db` + Omp history DBs count as
  "similar".
- **Blocks:** 97-U1 (policy text — no fork of governance doc); 97-U2
  (expiry engine + holds); 97-U3 (state-DB assessment + accelerated-clock
  first cycle + steady-state numbers). Expiry before backup (depends 96) is
  out of scope regardless.
- **Question:** "Resolve 7d-vs-30d default + per-source overrides; define the
  abstraction-verified predicate (attester + stored bit); list the hold
  FSM/collector predicates; enumerate the state-DB paths in scope?"
- **Fallback:** Settled 30-day gated default governs (7-day text treated as
  stale until amended); per-source configurable; expiry only when the
  abstraction predicate (lessons + skill updates + recall-verified) is
  attested, otherwise queue to the backlog metric and never expire; holds
  keyed off FSM/collector live state, never raw age; unparseable-date or
  unknown-class rows never expire. First full cycle on an accelerated clock
  before close.

### A8 — MCP delta (new fields vs new tools)

- **Unknown:** The "unless MCP review justifies otherwise" threshold in
  N2 98-U2 / ROADMAP 98-2: what evidence justifies a new tool instead of new
  fields on existing tools (`memory_brief`/`memory_recall`/`docs_search`
  response fields only, per N2/N3(e)). Scope overlap with 99-U2 (every read
  tool's response schema pinned; schema change = versioned, announced event).
- **Blocks:** 98-U2 (recall provenance carry); 99-U2 (surface pins +
  failure receipts). Building a new tool without the review justification
  violates the contract; pinning the wrong tool set wastes the phase.
- **Question:** "Confirm field-only default for 98-U2 and the justification
  bar for any new tool; confirm the 99-U2 pin list = every read tool's
  response schema?"
- **Fallback:** Fields-only on existing tools; no new tool without a written
  MCP-review justification in PLAN.md; 99-U2 pins every read tool's response
  schema with versioned, announced changes; receipts per N2 (MCP-down =
  fail-open with visible notice; kill-during-write = fail-closed, no partial
  state).

### A9 — Coverage floor method and schema scope

- **Unknown:** (i) "Realm template method" steps for setting floors at
  baseline (ROADMAP 99-1 cites it without reproducing it). (ii) Baseline
  scope: `packages/mcp-server` + collectors/dispatcher, write paths + brief
  path first — exact dir/file list and per-file vs aggregate floor shape.
  (iii) Which CI gate leg enforces floors (N2 99-U3 says "CI gate leg" +
  `package.json` scripts section only).
- **Blocks:** 99-U1 (baseline-now vs floors-later split per N2 re-scope
  note 5 — measuring only at the end lets phases 93–98 move the floor);
  99-U3 (floors enforced + L0). Mis-scoping the baseline invalidates the
  "shipped system" proof.
- **Question:** "Reproduce the Realm floor-setting steps; confirm baseline
  dir list + per-file-vs-aggregate shape + enforcing CI leg?"
- **Fallback:** U1 measures the pre-baseline immediately (write + brief
  paths first, full `packages/mcp-server` + collectors/dispatcher published
  as counts); U3 sets per-scope floors at baseline after Phase 98 with the
  method cited in PLAN.md; floors enforced on the CI gate leg with baseline
  report + floors file + two failure-mode receipts green in CI. Later phases
  cannot move the floor unnoticed.

---

## Cross-phase notes (not new ambiguities)

- N2 re-scopes are adopted as written (95-U0 first; 96-U1 ungated;
  98-U1 additive-nullable only; 99-U1 baseline-now + U3 floors-after-98);
  ROADMAP text is unchanged.
- `brief.ts` touches across 92-U3 → 93-U3 → 98-U3 stay sequenced by the
  Depends chain, never parallelized across phases (N2 §Validation-6).
- Phase 94 eval honesty: `planes/lightrag.ts` in 94-U2 is config-flags only;
  any topology edit belongs to 94-U3 with ADR evidence (N2 §Validation-7).
- Every phase ends with L0: discuss-before-PLAN with real answers (no invented
  numbers — this register's fallbacks are labelled assumptions, not answers),
  per-criterion VERIFICATION.md with command + exit-code evidence, one live
  dogfood recall query, and SUMMARY counts (no content/secrets).

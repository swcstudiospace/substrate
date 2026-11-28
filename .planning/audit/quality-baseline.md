# Quality baseline — outstanding phases (2026-11-23)

Source: `audit/02-codebase-quality.md` (12-dimension matrix, read-only),
`package.json`, `scripts/verify.ts` + `scripts/verify.test.ts`,
`.github/workflows/ci.yml`, `.planning/ROADMAP.md` Phase Details,
`.planning/audit/outstanding-phases.md`.
No verdict above evidence; unknowns marked UNKNOWN. Redacted: env-var names only.

## Global baseline (verified)

- Monorepo: bun workspaces, `packageManager: bun@1.4.0`, `private: true`,
  **12 workspaces** (`package.json:8-21`): mcp-server, cli, host, collectors,
  projector, ledger, observability, audit, evidence, worktree-snapshot, fleet, corpus.
  Plane split (runtime/memory/skills/ledger, `package.json:7`) is real; residual flatness:
  `packages/mcp-server/src/` ~298+ entries, boundary discipline by naming, not package splits (audit dim 2, Low).
- Scale: **695 `*.test.ts`** files across `packages/`+`scripts/`;
  **10,555 `*.ts`** files (audit/02 recorded 10,055 at its cut; delta is inventory growth, not a regression).
  v1.8 closeout suite: **12,615 pass / 0 fail** on PR #223 (squash `b487b306`, 2026-11-21).
- Verify gate: `bun run verify` → `scripts/verify.ts` GATE_STEPS
  (install/types/lint/tests/python/locks + opt-in audit, `scripts/verify.ts:33-45`).
  `bun test scripts/verify.test.ts` drift-proofs CI parity between `GATE_STEPS` and the workflow:
  **31 pass** on the parity/drift suite (already run, green at this baseline).
  Phase 71 re-verification group: **113 pass / 33 PG skip** (no `SUBSTRATE_TEST_PG_URL`,
  so restart suites skip) — 31 (verify-parity) vs 113 (phase-group) is parity vs phase scope, not a conflict.
- Types/lint (audit dim 3, Low — strongest dimension): `tsconfig.json:11-19` strict +
  `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` + `noUnusedLocals/Params`;
  `biome.json` `noExplicitAny: error`, `noNonNullAssertion: error`.
  Ratchet baseline (`scripts/code-ratchet.baseline.json`): `explicit_any: 0`,
  `non_null_assertions: 0`, `empty_catch: 0`. Any new `any`/non-null assertion is a ratchet regression.
- Config surface (audit dim 7, High): `.env.example` **1,144 lines**;
  `docs/config-reference.md` generated from `flag-registry.ts` with `--check` drift test.
  Shell-read vars (Python dispatcher, `infra/vps/*.sh`) are **not covered** by the registry (UNKNOWN coverage).
- Fail-open defaults (audit dims 1, 11, Medium): `admission.ts` DEFAULT_ADMISSION_BREAKER_POLICY
  all fail-open; degraded reads silently pass; fail-closed is opt-in per class. `runStep`
  (`scripts/verify.ts:189-206`) never throws for a failing command; 15-min step timeout (`:48`).
- Unit drift (cross-cutting finding 2): repo units under `infra/vps/` vs. `/etc/systemd/system`
  can diverge; `deploy-preflight` is report-by-default (detection, not enforcement).
  Fresh-surface debt: PR #223 added 8 runtime features; 5 of 8 v1.8 phases ended `human_needed` (71/74/76/77/78).

## Gate baseline — what changed since audit/02

audit/02 (dims 5, 8) recorded `boot-gate` as report-only (`continue-on-error: true`,
gated on `BOOT_GATE`) and `dependency-audit` as never gating PRs (weekly/schedule only).
**Current `.github/workflows/ci.yml` supersedes both** — this baseline adopts the new state:

- **boot-gate now required (not continue-on-error)**: `ci.yml:119-126` — comment
  "No `continue-on-error`: a red run blocks." Still behind `vars.BOOT_GATE == 'true'` and
  off-schedule, so a red boot **blocks a PR when enabled**, but is **skipped (not failed) when unset**.
  Baseline metric: `continue-on-error` occurrences in `ci.yml` = 0; boot-gate PR-blocking = conditional on `BOOT_GATE`.
  Target: `BOOT_GATE` removed as a second opt-in once the native-process backend exists, with
  `verify.test.ts` parity updated in the same commit; until then no phase may claim "boot proof" from a skipped job.
- **dependency-audit on PR (new)**: `ci.yml:97-117` — "Gate on every push and same-repo PR so a new
  unlisted high/critical fails the PR", runs `bun scripts/audit-gate.ts`. 5 high advisories remain
  accepted-risk (`.github/audit-accepted-risk.json`, `review_by 2027-01-19`).
  Baseline metric: PRs with a new unlisted high/critical = fail; accepted-risk entries = 5 with owner + expiry.
  Target: zero unlisted high/critical on any PR; accepted-risk expiry (2027-01-19) stays a tracked time-bomb, not silent debt.
- `CI_ENABLED` kill-switch remains (`ci.yml:7-10`): unset = whole gate silently skipped (reported skipped, not failed; dim 12, Medium).
  Target (P3): scheduled liveness job fails if `CI_ENABLED` unset >7 days; no phase may treat "skipped" as "green".

## Severity map (P1–P3, from audit/02 remediation)

- **P1 — Make signals blocking** (dims 5, 8, both High): boot-gate required + dependency-audit on PR.
  Status above: workflow edits landed; residual is `BOOT_GATE` unset-skips and accepted-risk expiry.
- **P1 — Enforce unit-drift** (cross-cutting 2): flip `deploy-preflight` default report→enforce for unit
  files; install-time hash check in `deploy-release.sh` before symlink swap.
- **P2 — Shrink env blast radius** (dim 7, High): split `.env.example` into minimal-host vs. optional-plane
  profiles; register shell-read vars with a `--check` test.
- **P2 — Default-tighten breakers** (dims 1, 11, Medium): read-class breaker default fail-open→fail-closed
  behind a flag-promotion runbook entry; SLO burn alert rules next to
  `infra/vps/dashboards/substrate-slo.json` (alert wiring UNKNOWN today).
- **P3 — Reduce `mcp-server` flatness** (dim 2, Low): split `packages/mcp-server/src/` per plane; keep
  `redact.ts` single-chokepoint rule. Large effort, do last.
- **P3 — `CI_ENABLED` liveness** (dim 12, Medium): trivial, above.

## Per-phase baselines

Each Phase entry: quality surface | anti-pattern to avoid | baseline metric | measurable target.
"Target" is the phase-close gate; a Phase is not done while its target is red or unproven.

### Phase 46: LightRAG hybrid RAG with Hindsight context and the RAG-backend migration

- **Quality surface:** Retrieval correctness (docs plane): `docs_search` hybrid + Hindsight context
  (`packages/mcp-server/src/planes/lightrag.ts`, `hindsight.ts`), parity gate, migration/cutover reversibility.
  Dims 5 (failure-path coverage, High) + 6 (observability, Medium).
- **Anti-pattern:** Shipping retrieval on a dead-backend fallback path — `SearchDeps.hindsight` never
  wired on the retired path (`service.ts:4507-4532` passes no `hindsight` key), so degraded answers
  pass silently. Also: declaring parity without a comparator (criterion 4 NOT met, no parity comparator exists).
- **Baseline metric:** Criterion 1 met in-repo; criterion 3 live naive-mode pass (Run 11, 2026-10-28);
  criterion 4 NOT met (parity comparator absent); criterion 5 partial (cutover done, RAG-backend removal operator-gated);
  `RAG-backend` service deleted 2026-10-25 (verified empty, no datasets); verify-parity 31 pass (dim 5 group evidence).
- **Measurable target:** `PARITY_GATE` comparator exists and passes before any ingestion:
  zero mismatches on dataset/source-URL/version per migrated record; fixed PLAN-listed query sample
  returns citations from the same source documents at the PLAN-set match rate; every live step
  (deploy/ingestion/cutover/storage-deletion) carries a per-run operator approval record (criterion 6).
  Fail-open guard: any docs retrieval with the plane down must surface degraded status, never a silent
  unlabelled answer (target: 0 silent-degraded retrievals in phase tests).

### Phase 61: Session rollback to an exact chat moment with file revert

- **Quality surface:** Restore integrity: tree-hash equality across added/deleted/renamed/mode-changed/
  symlinked/untracked files; interrupted restore lands at pre-rollback or post-recovery state, never partial,
  retry succeeds. Dims 1 (correctness, Medium) + 5 (failure-path coverage, High).
- **Anti-pattern:** Partial-restore-as-success and drift-without-detection: restore proceeding when files
  changed outside the session, or skipping the always-first safety snapshot. Also claiming criterion 3
  (live host hook install/fire) from repo tests — merged (PRs #128/#129/#146/#148), criterion 3 still
  PARTIAL, no rollback rehearsed against the live server or ledger.
- **Baseline metric:** Criteria 1, 2, 4, 5, 6 met in-repo; criterion 3 PARTIAL (operator must install the
  printed hook config); checkpoint refs pinned at `refs/substrate/checkpoints/*` (ADR 0005);
  `runStep` never-throws pattern is the analogous failure-mode concern (verify.ts:189-206, dim 1).
- **Measurable target:** Tree-hash equality suite covers all six file-shape classes (add/delete/rename/mode/symlink/untracked)
  and interrupted-restore endings (pre-rollback or recovered-target, 0 partial-end states);
  dry-run lists exact changes; out-of-session drift refused without explicit force (0 force-less drift restores);
  live rollback rehearsal against the ledger with an unanchored-report assertion when the chain is unreachable (criterion 6).

### Phase 66: Docs Reflect

- **Quality surface:** Learning-loop integrity: bounded redacted retrieval telemetry, idempotent
  audited `docs_feedback`, pure `scoreDocument`, supersession citations with `stale`/`superseded_by`,
  per-repo digest + gap list. Dims 6 (observability, Medium) + 7 (config surface, High).
- **Anti-pattern:** Unbounded telemetry growth and per-process state that leaks across restarts:
  feedback/manifest propagation at 60s/30s by design with a per-process state bound as the open repo gap;
  also re-rank bias — applying rank changes with `SUBSTRATE_DOCS_RERANK=off` as default but no shadow-mode
  evidence that the ranking is safe.
- **Baseline metric:** Shipped PR #184 (2026-10-30), PARTIAL; repo gaps closed (5f705aab, ff7a7b9f)
  except the per-process state bound (60s feedback / 30s manifest propagation by design);
  `corpus_retrievals` telemetry owned by its own migration step with retention; live reflect + migration
  rehearsal operator-gated. `docs/config-reference.md` 525 lines generated (dim 9, Low).
- **Measurable target:** Every `docs_search` with `SUBSTRATE_DOCS_TELEMETRY=on` appends exactly one bounded
  redacted row (0 unbounded rows); `docs_feedback` idempotent per session+document (replay writes nothing new);
  `scoreDocument` pure-function test matrix over tier/kind/recency/supersession/feedback = all green;
  shadow mode records would-change deltas before `on` is ever default. Operator-gated live reflect stays flagged
  human_needed until its approval record exists.

### Phase 67: Live Steering GA

- **Quality surface:** Live delivery + cross-session visibility: steering CLI over admission-guarded REST,
  bounded redacted `session_context` digest, durable `steering_sessions`, `checkpoint_hint` hook,
  long-poll `GET /steering/wait`. Dims 1 (correctness, Medium) + 11 (operational readiness, Medium).
- **Anti-pattern:** Agents authoring directives, or the long-poll holding an unbounded admission slot:
  the long-poll admission slot still needs a contract decision in `admission.ts`; hooks not installed so
  no live delivery to a real session has been shown. Also unbounded digest — the digest must stay within
  the existing size bound behind `SUBSTRATE_BRIEF_SESSIONS`.
- **Baseline metric:** Shipped PRs #180/#192, PARTIAL in delivery; repo gaps closed (dfd7a2f0, 37e4063b;
  durable restart hint via step 45 in b9ecd215); criterion 4 owner+PG (per outstanding-phases: gaps_found);
  steering + isolation group 113 pass / 33 PG skip (134 total) with restart suites skipped for want of
  `SUBSTRATE_TEST_PG_URL` (dim 5, High — live PG tests skip without the URL).
- **Measurable target:** `substrate steer sessions|status|queue|ack|list|listen` parity with MCP tools
  (audit + admission + operator guard identical, agents cannot author directives — 0 authorable-directive paths);
  `session_context` digest redacted and bounded (size-bound assertion in tests); session state survives
  restart with TTL+cap enforced (PG restart proof with disposable `SUBSTRATE_TEST_PG_URL`, 0 skipped restart suites
  claimed as proof); long-poll timeout bounded and admission-slot contract recorded in `admission.ts`.

### Phase 68: Worktree Fleet

- **Quality surface:** Inventory accuracy + safe pruning: `SUBSTRATE_WORKTREE_ROOTS` replaces the hard-coded
  root in `worktree-graph.ts`, registry report, prune safety (clean/pushed/idle/ancestor-or-merged-PR),
  conflict forecast via `merge-tree`, disk floor. Dims 2 (separation, Low) + 11 (operational, Medium).
- **Anti-pattern:** Pruning worktrees that hold ignored-file work (`.planning/`, local notes — deleted
  silently by `git worktree remove`; only regenerable dirs like `node_modules` exempt), pruning a branch
  that advanced after its PR merged (never `safe`), and trust-without-origin: a repository with no origin
  trusting local ancestry. The dispatcher ignoring `SUBSTRATE_WORKTREE_ROOTS` is the criterion-1 gap.
- **Baseline metric:** Shipped PRs #178/#185/#188/#189/#190/#193, PARTIAL (criterion 1);
  repo gaps closed (45550f94: dispatcher roots, report entry point, disk floor, no-origin trust);
  open: no scheduler runs the fleet report; merge-back check-then-note race needs an external lock;
  guard has no caller (wiring it would refuse every worktree). Disk floor `SUBSTRATE_WORKTREE_MIN_FREE_GB`
  enforced in `provision` + dispatcher `ensure_worktree`.
- **Measurable target:** `SUBSTRATE_WORKTREE_ROOTS` honored (0 hard-coded roots in `worktree-graph.ts`;
  linked worktrees outside roots found via `git worktree list --porcelain`);
  prune never removes a primary checkout, current directory, or post-merge-advanced branch
  (test with post-merge-advanced branch = never `safe`, 0 unsafe prunes in tests);
  every removal writes one ledger note; conflict forecast lists overlapping pairs with a `merge-tree`
  prediction per pair; check-then-note race closed by an external lock or recorded as a named
  needs-attention result (never silent).

### Phase 71: Multi-Session boundary (HARD-S1)

- **Quality surface:** Authenticated session isolation: foreign/unknown live session IDs return
  indistinguishable 404s (status + body + headers) on every private read/write, no state change on
  refusal; ≥128-bit session identities, tombstones prevent reissue, fail-closed authority.
  Dims 4 (security, Medium) + 1 (correctness, Medium).
- **Anti-pattern:** Alias bypass — a legacy unkeyed command shape or directive-list surface that silently
  skips the binding check; Principal-keyed limiting after (not before) binding lookup; volatile-identity
  fallback when the authority is unavailable (must fail closed). Also refusal audits that record private
  session bodies instead of hashing requested identifiers.
- **Baseline metric:** 3/5 must-haves, `human_needed` (re-verified 2026-11-19): live-session-isolation
  34 pass, `mcp.steering` 21 pass, admission 58 pass = **113 pass / 33 PG skip**;
  remaining: PG restart durability (disposable `SUBSTRATE_TEST_PG_URL`), regression/digest/acceptance group,
  Greptile unavailable (owner 2026-11-19 — Green CI only); Desk Quality waiver 2026-11-12 stands.
  This 113/33 and the 31-pass verify-parity suite are the two committed numeric baselines for Phase 71.
- **Measurable target:** 404-indistinguishability test matrix over all private surfaces (directive lists,
  wait/listen, MCP steering tools, docs-session transitions, steering augmentation — 0 distinguishable responses);
  refusal makes 0 state changes; session identity ≥128 bits entropy with post-restart ownership proofs
  (PG restart suite running, 0 skipped-as-proof); operator-only queue/ack + legacy unkeyed shape unchanged;
  redacted `session_context` digest (Phase 67) still available after the boundary — regression file set re-run
  with pass/skip counts recorded.

### Phase 74: Cross-repo compensating actions (HARD-R1)

- **Quality surface:** Multi-repo atomicity: durable per-repo step state persisted before effects,
  stable dedupe keys, idempotent per-step retry, partial failure → compensated state or durable
  needs-attention naming unfinished compensation steps, never silent partial success. Dims 1 + 11 (Medium each).
- **Anti-pattern:** Reporting success for a partial fan-out; silently repeating a completed effect on retry;
  overwriting an outside ref change during recovery. Step state written after effects (instead of before).
- **Baseline metric:** Engine + route landed (96d451a4); 3/3 criteria verified (re-verified 2026-11-19);
  route `cross_repo_fanout` (mcp.ts:1681) + `POST /cross-repo/fanout` (server.ts:1843), admission/route-policy/observe wired;
  `human_needed` only for migration step 43 rehearsal on a restored dump (operator-gated).
  Origin trick: fail-open defaults (dim 1) must not leak into the fan-out — every retreat is explicit.
- **Measurable target:** Forced failure at step N yields compensated pre-operation state or a durable
  needs-attention record naming every unfinished/failed compensation step (0 silent partial successes in tests);
  each retry idempotent (dedupe-key replay applies 0 duplicate effects); recovery cannot overwrite an
  outside ref change (external-change test = 0 overwrites); migration step 43 rehearsal on a restored dump
  passes with its operator approval record before the Phase leaves `human_needed`.

### Phase 76: Telemetry buffer and dead-letter

- **Quality surface:** No silent event loss: failed GreptimeDB writes enter a bounded buffer, retry with
  backoff, then land in a dead-letter store with hash; buffer/dead-letter depth in `/healthz` bounded by a flag.
  Dims 6 (observability, Medium) + 11 (operational, Medium).
- **Anti-pattern:** Silent drops (the exact failure this Phase exists to remove); unmemoised `/healthz`
  depth reads that perturb the signal (health memoised per `admission.test.ts:575-631`, dim 6 evidence);
  buffer growth without a flag bound (unbounded memory mirrors the Phase 62 soak criterion: bounded memory
  and handle counts across multi-day simulated runs).
- **Baseline metric:** EventBuffer + backoff + dead-letter with hash; `/healthz` depth; flag-bounded.
  Verified 2/2 in-repo (2026-11-19); `human_needed` for systemd buffer/dead-letter paths,
  claim-withdrawal policy, D76-01 scope decision. `/healthz` is an unauthenticated monitor route
  (`admission.ts:228`) with `Retry-After` ≥1 on refusal (`admission.ts:159,394`).
- **Measurable target:** 0 silently dropped events under buffer-full + retry-budget-exhausted injection
  (every exhausted event lands in dead-letter with hash, 0 unaccounted); buffer depth reported in `/healthz`
  and bounded by a flag with a soak assertion (bounded memory/handles);
  systemd buffer/dead-letter paths + claim-withdrawal policy installed and rehearsed with the operator
  approval record, or the Phase stays `human_needed` (no claim of live proof without it).

### Phase 77: Steering idempotency and ordering

- **Quality surface:** Exactly-once application + delivery order: keyed steering commands apply once
  across retries, replay returns the original result with the same sequence, distinct commands deliver
  in sequence order, unkeyed commands unchanged (owner decision 2026-10-30). Dims 2 (boundaries, Low)
  + 11 (operational, Medium).
- **Anti-pattern:** Re-applying on replay (double-apply); exposing a sequence that drifts between
  `SteeringInbox` internals and `restDirective` (today `restDirective` omits the sequence though the inbox
  tracks one internally); breaking the legacy unkeyed shape while wiring keys.
- **Baseline metric:** Implemented (c26b1ef3 in process; b9ecd215 durable via migrations 44 and 45);
  verified 5/6 in-process (2026-11-19); restart durability + migration 44/45 rehearsal remain operator-gated.
  Phase 71 dependency holds (session binding from Phase 71 must not be bypassed by unkeyed commands —
  target below is measured jointly with Phase 71's 404-indistinguishability suite).
- **Measurable target:** Replayed keyed command returns the original result and writes nothing (0 duplicate writes);
  replay returns the identical sequence number (0 sequence mismatches); two distinct keyed commands deliver
  in sequence order (order assertion in tests, 0 inversions);
  unkeyed commands work unchanged (legacy-shape test green, 0 regressions);
  restart durability + migration 44/45 rehearsal pass on a restored dump with the operator approval record.

### Phase 78: Cross-layer reconciliation

- **Quality surface:** Reported-not-auto-repaired drift across ledger↔index and cache↔index pairs:
  scheduled read-only reconcile reports per-layer counts and the first mismatching key, writes nothing on a
  clean run; repair is a separate confirmed step with a plan record following the corpus delete rules.
  Dims 6 (observability, Medium) + 11 (operational, Medium).
- **Anti-pattern:** Destructive auto-repair without a confirmed plan; a scheduled run that silently mutates
  on clean state; reporting counts without the first-mismatch key (unactionable drift);
  unit staged but uninstalled while the schedule claims coverage.
- **Baseline metric:** Implemented (forget pair + graph pairs in `cross-layer-reconcile-pairs.ts`:
  index→ledger detection-only, cache→index confirmed-plan repair); scheduled read-only run with
  confirmed-plan repair exists; verified 2/4 (2026-11-19); unit staged under `infra/vps`, not installed
  (operator gate); scheduled only when `SUBSTRATE_RECONCILE_GRAPHS` names graphs. Directly related to
  unit drift (P1 — baseline: repo unit vs. installed unit divergence is the detection, not enforcement).
- **Measurable target:** Clean scheduled run writes exactly 0 rows and reports per-layer counts + no
  first-mismatch (clean-run test); injected mismatch reports the first mismatching key with evidence;
  repair executes only via a confirmed plan record (0 unplanned repairs in tests);
  unit installed (hash matches repo unit, install-time check per P1) and `SUBSTRATE_RECONCILE_GRAPHS`
  scheduling scope recorded before the Phase leaves `human_needed`.

## Phase-to-severity cross-reference

| Phase | Primary P-item | Dim (severity) | Baseline number | Target in one line |
|---|---|---|---|---|
| Phase 46 | P2 (env blast radius) | 5 (High), 6 (Medium) | parity comparator absent; verify-parity 31 pass | PARITY_GATE passes pre-ingestion; 0 silent-degraded retrievals |
| Phase 61 | P2 (breaker tightening — unanchored reporting) | 1 (Medium), 5 (High) | criterion 3 PARTIAL; 0/6 file shapes proven live | 6/6 file-shape tree-hash equality; live rollback rehearsal |
| Phase 66 | P2 (env surface) | 6 (Medium), 7 (High) | 60s/30s propagation; 525-line generated reference | 1 bounded redacted row per telemetry-on search; 0 unbounded rows |
| Phase 67 | P1 (signals blocking — durable proof) | 1, 11 (Medium) | 113 pass / 33 PG skip (134 total) | 0 skipped restart suites claimed as proof; digest bounded |
| Phase 68 | P1 (unit-drift enforcement analog: pruning) | 2 (Low), 11 (Medium) | 0/1 criteria (roots ignored); runbooks PRs #178–#193 | 0 unsafe prunes; roots honored; race closed or named |
| Phase 71 | P1 (signals blocking — security) | 4 (Medium), 1 (Medium) | 113 pass / 33 PG skip; 31-pass verify parity | 0 distinguishable 404s; 0 state change on refusal |
| Phase 74 | P1/P2 (fail-open default must not leak) | 1, 11 (Medium) | 3/3 criteria verified; 0 silent partial successes | step-N failure → compensation or named needs-attention |
| Phase 76 | P2 (breaker tightening — health signal) | 6, 11 (Medium) | 2/2 in-repo; 0 silently dropped events | dead-letter hash on 100% of exhausted events |
| Phase 77 | P1 (blocking: ordering proof) | 2 (Low), 11 (Medium) | 5/6 in-process; 0 duplicate applies | replay writes 0 rows; 0 sequence inversions |
| Phase 78 | P1 (enforce unit-drift) | 6, 11 (Medium) | 2/4 verified; clean run = 0 writes | clean run writes 0; repair only via confirmed plan |

## Acceptance check

Every outstanding Phase (Phase 46, Phase 61, Phase 66, Phase 67, Phase 68, Phase 71, Phase 74,
Phase 76, Phase 77, Phase 78) carries a measurable per-Phase target above; no generic statements.
Global gates (12 workspaces, 695 tests, 10,555 TS files, verify gate + biome + tsc strict,
boot-gate required, dependency-audit on PR, 1,144-line `.env` surface, fail-open defaults, unit drift)
and the verify numbers (31 pass parity, 113 pass / 33 PG skip with config) are recorded with sources.

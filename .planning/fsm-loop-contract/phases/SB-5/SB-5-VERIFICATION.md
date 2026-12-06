# SB-5 VERIFICATION — Trace Assembly (F4) · SPE-45223

## Gates

- Targeted suites: `loop-trace.test.ts` + `loop-trace.p95.test.ts`
  **13 pass / 0 fail** (48 expect() calls); after the gate fix,
  `packages/audit/src/policy.test.ts` **21/21** and
  `packages/mcp-server/src/admission.test.ts` **58/58**.
- `bunx tsc --noEmit`: exit 0 (as the verify run's Typecheck step,
  30.9 s).
- Biome: 0 warnings on the new/changed files; verify's Lint step ok.
- `bun run check:phase-close`: exit 0 — EVENT_KINDS unchanged at 12,
  SURFACES 43.
- Full `bun run verify`: **exit 0** on the second run — test suite
  **14,312 pass, 317 skip, 0 fail** (439.4 s; the SB-3 baseline was
  14,295, +17 net new: 13 trace tests + the gate suites' growth).
  The first run failed on exactly
  two tests — the exhaustive admission-class and audit-decision
  gates, both naming the two new tools; the fix is the registrations
  themselves (admission.ts `read` ×2, audit policy fail-open ×2),
  re-verified by their own suites before the re-run. No test was
  weakened and no baseline was raised.
- The backup-drill timings file the verify runs rewrite was
  reverted before commit (RUNLOG lesson 4).

## Done-when evidence

- **Complete trace from this surface alone (fixture-graph form):**
  the `graph_trace` suite assembles a fixture graph whose rows are
  byte-shaped from the two real emitter contracts (the envelope
  schema in `loop-event.ts`; the F1 event from
  `swarm/loop_contract.py:build_transition_event`, copied as data)
  and finds all five layers `present`, grouped by node, ordered by
  ledger position, each entry carrying its native seq + seq space.
- **Layer-absence honesty:** an envelope-only graph reports
  swarm/workbook/realm/pstack `absent` with reasons (the realm
  reason names the host-carried projection); a node whose swarm
  events arrived as today's tee markers reports `marker-only` with
  the tee reason — never `present`.
- **Drift honesty:** the trace's drift section is
  `projectWithDrift`'s output; a lagging-projection fixture reads
  `stale: true, projectedThroughSeq: 1, fsmSeq: 2` through the trace
  surface, and the same inputs through the folding projector read
  fresh.
- **p95 latency (SB-5.3), measured not asserted:** 200 assemblies of
  the 130-row five-layer fixture with the real clock —
  **p95 = 1.623 ms, max = 6.842 ms**, budget 1200 ms
  (`DEFAULT_GRAPH_BRIEF_BUDGET_MS`). The suite prints the numbers on
  every run (`SB-5.3 trace assembly over 130 rows: ...`).

## Classification spot-checks (from the suites)

- `swarm.workbook` → workbook layer (not swarm); `realm.machine` →
  realm; `ultrathink.phase-loop` → ultrathink; `pstack:`-prefixed
  envelope states → pstack.
- Tables `other.thing` / `acme.custom` → unclassified, named, counted
  (2 + 1), zero entries.
- A junk `loop.transition` payload → refused count 1, no throw; an
  `loop.htil.ask` row and a `task.transition` tee marker are not
  trace material.

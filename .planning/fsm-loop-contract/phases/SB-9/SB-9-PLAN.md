# SB-9 PLAN — Embedding Economics Across Planes · SPE-45232

Branch: `fsm/sb-9-embedding-economics` from
`fsm/loop-contract-program` (22b65f8f). One PR, Greptile skipped
(recorded), merge only on all-green CI.

## SB-9.1 (SPE-45281) — per-plane telemetry on the health surface
- [ ] Router stats: attempts/served/failures/by-reason/
      fallovers-served + 128-ring p50/p95 per plane;
      `EmbedPlaneSnapshot.stats`.
- [ ] `FabricHealthView.embedding` + service snapshot wiring via
      `embeddings.planes()`; fabric tests updated where the shape
      is pinned.

## Measurement window (evidence for 9.2 + the verdict)
- [ ] Live local leg: timed singles + batches vs 127.0.0.1:8080
      through the repo client; numbers recorded in
      `measurement-window.md`.
- [ ] Harness leg: `embed-window.test.ts` — scripted planes at
      measured characteristics, mixed workload, an outage phase;
      asserts local-first share, fall-over completeness, and the
      batch-amortisation arithmetic the policy cites.

## SB-9.2 (SPE-45283) — the tuned selection policy
- [ ] Spillover rule (bulk batch + local p95 over the RTT bound +
      tailnet eligible → tailnet first for that call), defaults
      from the window; router header policy text cites the
      numbers; service wiring passes the defaults when dual-plane.

## The breaker verdict
- [ ] Decided from the window's failure data; implemented either
      way; recorded in the router header + docs; tests pin the
      isolation (tailnet failures never touch the local gate;
      down-window attempt bound).

## SB-9.3 (SPE-45284) — D6 budget surface, two planes
- [ ] `embed-economics.ts`: declared per-plane cost model,
      economics rows (served share + cost basis), D6-style panel
      renderer that never fabricate; the fabric view carries the
      rows.
- [ ] Docs: `docs/embedding-fabric.md` gains the SB-9 section
      (telemetry, window numbers, tuned policy, cost model,
      breaker verdict).

## Gates
- [ ] Targeted suites green; `check:phase-close` exit 0; full
      `bun run verify` exit 0 (code-ratchet watch: no new
      `as unknown as`).
- [ ] SUMMARY + VERIFICATION in this folder; PR; CI green; merge.
- [ ] Linear SPE-45281/45283/45284 + SPE-45232 Done (verified);
      Notion mirrors; RUNLOG entry + phase-table row; program
      branch fast-forwarded; phase branch deleted.

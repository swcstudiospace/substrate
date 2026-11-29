# Phase 92 CONTEXT — Projection contract, consumer side

Date: 2026-11-29. Milestone v1.11. Worktree `/root/src/worktrees/as-v111-p92`, branch `gsd/v1-11-92-projection` (from main `bb17b3f3`; disjoint from all unmerged audit/v1.10 work — verified: none of the wave/phase files overlap the ingest/index paths).

## Goal (ROADMAP.md Phase 92)

Ingest .planning markdown as projection of FSM truth: headers verified, provenance stored and surfaced, drift found and graphed visibly, legacy files marked not rejected. Census by project in SUMMARY.

## Sources (all read, no assumptions)

- Graph Wave 1 (n1, SPE-41236): live reality verified — ingest paths (`packages/mcp-server/src/corpus/ingest.ts`, `docs-ingest.ts`, `planning-hash-store.ts`, brief-recall fanout), no header/provenance/drift fields anywhere in ingest today; loopback-only posture confirmed (`ss`: 7410 bound to bun, all stores on 127.0.0.1); eval harness entry `bun scripts/docs-eval.ts` + baseline json.
- N2-DECOMP (units + file ownership), N3-DESIGNS (header/provenance/drift/lag/brief/trace designs), N4-OPTIONS (eval/threshold grounding), N5-AMBUGUITIES (A1–A9 with fallbacks), N6-RISKS (R1–R9 + failure proofs).
- Settled owner decisions: backup = Owner SSH host (host TBD Phase 5); retention = auto 30-day gated; eval = 5% recall standby OK; freshness = 5m/15m label stale. q3/q4 defaults apply where referenced.

## Work breakdown (this phase only)

- **Wave 1 (parallel, file-disjoint):** U1 header parse (`corpus/ingest.ts` + test; `legacy-unverified` + reason codes, never reject); U2 provenance store (`index-store.ts` + test; sidecar fields + row mapping carry); U3-core pure drift verdicts (NEW `corpus/drift.ts` + test; NO ingest wiring yet).
- **Wave 2 (after Wave 1):** drift wiring into ingest + backfill census runner + full verification (fixture suite incl. hand-edited catch, recall class surfacing, real-corpus census).
- Fixtures: verified / legacy / hand-edited / seq-regressed under the corpus fixtures dir, following existing fixture conventions.

## Invariants

- Consumer-only: never edit Ultrathink FSM or generation paths (not in this repo anyway); no second reconciler (findings feed the brief surface only).
- Fail-open reads (unparseable → drifted/legacy with reason, bounded retry, never silent), fail-closed writes.
- Redaction: ids, counts, checksum prefixes, enums only — no content, prompts, secrets.
- No live host changes, no production writes; fixture-only proofs.

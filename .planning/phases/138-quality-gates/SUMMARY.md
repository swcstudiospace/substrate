# Phase 138 — Quality gates and delivery (XFD-91…100) — SUMMARY

Implemented on `gsd/v119-p138-quality-gates` (SWC-680). Parked items are recorded, not built.

## Implemented

| Item | What landed | Proof |
| --- | --- | --- |
| XFD-91 | `skipNote` in `scripts/verify.ts` now names every unset gate env var (`SKIP_GATE_ENV_VARS`: `SUBSTRATE_TEST_PG_URL`, `SUBSTRATE_TEST_NATS_URL`, `SUBSTRATE_CONFORMANCE_REDIS_URL`, `SUBSTRATE_CONFORMANCE_DRAGONFLY_URL`, `SUBSTRATE_REHEARSAL_NAME`) that explains skips; all gates set -> no note; a skip is never a pass | `bun test scripts/verify.test.ts` (skipNote both ways + `main` noted/unnoted) |
| XFD-93 (plane-location only) | R5 in `scripts/architecture-fitness.test.ts`: a plane implementation file (plane-token basename, or a stem that already exists inside `planes/`) outside `packages/mcp-server/src/planes/` fails; five pre-existing exceptions allowlisted with reasons (router, fake, controller, analytics, forget adapter). The xstate-import rule is phase 134's R4 on another branch — not duplicated here | `bun test scripts/architecture-fitness.test.ts` (planted-violation predicate cases + tree scan; R1/R2/R3 unchanged) |
| XFD-95 (main truth only) | `docs/data-planes.md`: Revised date 2026-12-22; the 2026-09-30 six-services table superseded row-by-row for the twelve planes on main today (GreptimeDB, TimescaleDB, DragonflyDB, Hindsight, LightRAG, TEI, Anda, Databend, NATS, Qdrant, Redpanda, ClickHouse), env names only. Rows for unmerged v1.19 phases (129 backbone etc.) are pending, not written as fact | `bun test scripts/docs-golden.test.ts scripts/docs-lint.test.ts` |
| XFD-96 | `.github/pull_request_template.md`: per-phase proof-command table (baseline every phase + plane/registry/docs/CI rows) | Template reviewed in PR; `bun test scripts/verify.test.ts` gate-matches-CI unchanged |
| XFD-99 | `scripts/xfd-milestone-audit.ts` renders `.planning/milestones/v1.19-XFD-MILESTONE-AUDIT.md` from the catalogue JSON (date from the catalogue `created`, never the clock; sorted counts per phase/flag/proof; open HITL Q2–Q6/Q8 from Appendix B; parked items from phase SUMMARYs) | `bun test scripts/xfd-milestone-audit.test.ts` (regeneration matches committed draft byte-for-byte) |

## Evidence-only (run on main, changed only where this diff required it)

| Item | Evidence |
| --- | --- |
| XFD-92 | `bunx tsc --noEmit` clean (strict in tsconfig); `biome-config.test.ts` promoted-rule lock passes; `code-ratchet` baseline unchanged in this diff (`as_unknown_as` 26, `json_parse_casts` 49, `lint_suppressions` 10, all other counters 0 — see `scripts/code-ratchet.baseline.json`) |
| XFD-94 | `flag-registry.test.ts` + `config-reference --check` pass. Three harness gate vars newly named by `scripts/verify.ts` (`SUBSTRATE_TEST_NATS_URL`, `SUBSTRATE_CONFORMANCE_REDIS_URL`, `SUBSTRATE_CONFORMANCE_DRAGONFLY_URL`) registered in `flag-registry.ts` and `docs/config-reference.md` regenerated, so the scan stays clean |
| XFD-97 | `.github/workflows/ci.yml` pins Bun 1.4.0, checksum-verified uv install, frozen install, and the `check:phase-close` step; `verify.test.ts` "the gate matches the CI workflow" passes. No CI change needed |

## Parked (do not build here)

| Item | Why parked |
| --- | --- |
| XFD-98 Linear/Notion identity sync with read-back | User scope for this run: local `.planning` only, no Linear/Notion sync |
| XFD-100 v1.17/v1.18 archive decisions | Owner-held: MF16 (v1.17 Nexus exact-read) and NF21 (v1.18 producer-only partial) stay open; the audit draft carries them open and never claims COMPLETE over them |

## Proof commands (this branch)

Results are recorded in the PR body.

- `bunx tsc --noEmit`
- `bun test scripts/verify.test.ts scripts/architecture-fitness.test.ts scripts/code-ratchet.test.ts scripts/biome-config.test.ts packages/mcp-server/src/flag-registry.test.ts scripts/config-reference.test.ts scripts/xfd-milestone-audit.test.ts`
- `bun test scripts/docs-golden.test.ts scripts/docs-lint.test.ts`
- `bun scripts/config-reference.ts --check` and `bun scripts/xfd-milestone-audit.ts --check`
- `bunx biome lint` on touched files
- `bun run check:phase-close`

## Principles applied

Smallest change; deletion before addition (no new suite, no new CI step); name the data shape first (`SKIP_GATE_ENV_VARS`, the R5 predicate, `AuditInput`); prove against the real artifact (generators run, drafts byte-compared, gates run on the real tree); no new suppressions — the code-ratchet baseline does not grow.

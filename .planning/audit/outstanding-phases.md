# Outstanding phases audit (Wave 1, n1) — 2026-11-23

Source: `.planning/ROADMAP.md` + `.planning/STATE.md` + `gsd-tools query init.manager` (re-queried after full regen).

| # | Phase | Verification | Status |
|---|---|---|---|
| 46 | LightRAG hybrid RAG (v1.5) | gaps_found | in-progress (gaps open) |
| 61 | Session rollback (v1.6) | human_needed | in-progress (human verify) |
| 66 | Docs Reflect (v1.7) | human_needed | in-progress |
| 67 | Live Steering GA (v1.7) | gaps_found | in-progress (criterion 4 owner+PG) |
| 68 | Worktree Fleet (v1.7) | human_needed | in-progress |
| 71 | Multi-Session boundary (v1.8) | human_needed | in-progress |
| 74 | Cross-repo compensating (v1.8) | human_needed | in-progress |
| 76 | Telemetry buffer (v1.8) | human_needed | in-progress |
| 77 | Steering idempotency (v1.8) | human_needed | in-progress |
| 78 | Cross-layer reconciliation (v1.8) | human_needed | in-progress |

All 61 phases: 6 `passed` (44,55,56,57,58,60); v1.8 milestone closed 2026-11-22 (awaiting next milestone). No `not-started` runnable phases remain in v1.8.  DAMAGED blockers cleared: 66 YAML unparseable, 76/77 duplicate-dir ambiguity, 46 missing — all re-verified this session. Trace spine: `substrate:m<ver>:p<num>`.

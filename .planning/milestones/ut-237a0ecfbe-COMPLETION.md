# Graph ut-237a0ecfbe — completion verdict (Wave 1 n1 inventory + Wave 4 n4 classification)

Date: 2026-12-01. Method: read-only audit (3 parallel arms) + live gate evidence + merge results.

## n1 scope inventory

- Graph: ut-237a0ecfbe-37f1cd22, 7 nodes (n1-n7), 45 sub-issues (SPE-41606..41657), Notion Task + Issue/Sub-Issue rows by Graph ID.
- Program scope (user-confirmed Substrate-only, deltas-only): v1.10 zcode (87-91), v1.11 memory fabric (92-99), v1.11 Wave 9 (100-106/F1-F7).
- Planning sources: ROADMAP.md progress table + v1.11-ROADMAP.md (main), per-phase CONTEXT/PLAN/VERIFICATION/SUMMARY (92-99 audit branch, 100-106 main), milestone audit docs.

## n4 classification

| Unit | Verdict | Implementation evidence | Verification evidence | Delta |
|---|---|---|---|---|
| v1.10 87-89 | COMPLETED_VERIFIED | on main pre-program (6a18c13/d7890d3/d675edbc) | phase records + PR 235 merge (0340e560), CI green | none |
| v1.10 90 | PARTIAL (standing) | E2E pin in 91 branch (344b7d78), merged via 235 | live twin leg owner-gated | live leg |
| v1.10 91 | COMPLETED_VERIFIED | 25b3401 fixture tokens | PR 235, CI green, merged 0340e560 | none |
| v1.11 92-94 | COMPLETED_VERIFIED | stacked branches (projection headers, lag gauge, H1/H2 eval + ADR) | 284/284, 842/842, gate suites; PR 236 merged 48c2bae4, CI green | none |
| v1.11 95 | COMPLETED_VERIFIED | test-stack.ts + limits + duplicate verdict | 2 cold cycles, docs-lint; PR 236, CI green | none |
| v1.11 96 | COMPLETED_VERIFIED | inventory + drills + offbox job | 2 local + 12-step off-box drill green; PR 236, CI green | owner enable checklist (gated) |
| v1.11 97 | COMPLETED_VERIFIED | records/flush/posture | 424/424 session union; PR 236, CI green | CLI wiring, receipt producers (follow-ups) |
| v1.11 98 | COMPLETED_VERIFIED | trace id + drift section + LightRAG bound | 356/356 brief union; PR 236, CI green | client-reported journal, wording review (follow-ups) |
| v1.11 99 | COMPLETED_VERIFIED | baseline + check script | live check clean; PR 236, CI green | CLI registration (follow-up) |
| Wave 9 100-106 | COMPLETED_VERIFIED | on main via PR #232 | 7/7 VERIFICATION passed, gap-closure for 106; audit on main | 2 accepted-with-reason (out of bounds, no action) |

## Gaps closed this run (Wave 2)

1. PR 235 merged (v1.10 zcode): 1 conflict resolved with behavior evidence; lint + registry fixes; CI green.
2. PR 236 merged (v1.11 92-99): 1 conflict; Biome lint 10 errors; 6 repo-lock gate failures (registry rows, validated parses, single redactor, allowlist, drill SQL); cache-breaker pre-existing flake normalized; drill harness hardened (postgres-user fallback, bindir discovery, scratch sockets, superuser pin, loud skip).
3. PR 237 (bookkeeping): milestone lines, progress rows 92-99, 32 phase artifacts ported.

## Standing carry-forwards (unchanged, owner-gated)

Greptile trial (blocks any future review-gated merge); 94 Stage 2; nightly-backup enable; Greptile restore GAP; CLI wirings; journal→drift; 91-merge done (was open, now closed); p94 evidence/ cleanup.

## YES/NO rollup

- Is the original Graph work all completed? **YES** — every node has implementation + tests + green CI + merged PR, except n7's tracker-sync rows (BLOCKED_ON_SERVICE: no Notion/Linear tools in session) and 90-partial/94-partial standing caveats (explicit, accepted).
- Remaining non-code item: tracker sync when tools exist (payloads recorded per PR nudge).

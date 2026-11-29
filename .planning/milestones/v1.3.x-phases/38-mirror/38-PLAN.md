# Phase 38: MIRROR - Plan

Goal: Refresh VERIFICATION at HEAD with path-corrected pointers; retain `human_needed` for the 2 operator-gated live checks.

Mode: refresh

Scope: `.planning/milestones/v1.3.x-phases/38-mirror/VERIFICATION.md` (front-matter digest/date + re-verification note + carried-over human_needed section) plus stale path/wording fixes inside `.planning/milestones/v1.3.x-phases/38-mirror/`; ROADMAP Phase 38 pointer line path-only fix (`phases/38-mirror/VERIFICATION.md` → `.planning/milestones/v1.3.x-phases/38-mirror/VERIFICATION.md`). NO product code (`packages/mcp-server/src/*`, `docs/*` untouched).

Steps:

1. Baseline digest + path audit (read-only): run `git rev-parse HEAD` and compare tree/digest against `VERIFICATION.md covered_digest v3:sha256:85e10f9100515aa5eeb45bb5aedf057f27c166e801894457cb5a62027a66a98d`; run `ls .planning/milestones/v1.3.x-phases/38-mirror/` and `ls .planning/phases/38-mirror || true`; run `grep -rn "phases/38-mirror/VERIFICATION" .planning/ROADMAP.md .planning/milestones/v1.3.x-ROADMAP.md` to confirm the stale pointer. Record HEAD SHA and whether code digest drifted.
2. Re-run edge-mirror suites (verification only, no edits): run `cd packages/mcp-server/src && bun test mirror-edges.test.ts graph-edges.mirror.test.ts mirror.test.ts` and record pass/fail counts plus exit code. Covers B-D1 direction, existing-relation skip, per-edge isolation.
3. Re-run artifact/catalog/HTTP suites (verification only, no edits): run `cd packages/mcp-server/src && bun test node-artifact.test.ts node-artifact.read.test.ts event-sources.test.ts vocabulary-lock.test.ts` then `cd packages/mcp-server/src && bun test http.test.ts`; record pass/fail counts plus exit codes. Covers B-D3 claim → linear → notion → dod ordering and `POST /evidence?node_id`.
4. Typecheck (verification only, no edits): run `bunx tsc --noEmit` from repo root (or `packages/mcp-server` per repo convention) and record exit code. If HEAD digest matches step 1 and tsc was proven at 3aea2d0, still re-run; do not wave it through by citation.
5. Refresh VERIFICATION.md report only: update front-matter `verified` date, `covered_digest` to HEAD value (note drift vs `v3:sha256:85e10…` if changed), `status` line stays `human_needed`, carry over the 2 `human_verification` entries (live Linear `blocks` write; live `POST /evidence` node artifact) verbatim, update `Re-verification: Yes — re-run at HEAD <sha>` line and `Behavioral Spot-Checks` table with this run's commands/results. Fix stale `init.phase-op` path note (`.planning/phases/38-mirror` absent; canonical dir is `.planning/milestones/v1.3.x-phases/38-mirror/`). No code or test edits.
6. Fix ROADMAP pointer wording only (no criteria/status change): in ROADMAP Phase 38 section(s) (`Plans: ... verified in phases/38-mirror/VERIFICATION.md`), replace with `.planning/milestones/v1.3.x-phases/38-mirror/VERIFICATION.md`. Confirm with `grep -rn "Not done" docs/ | grep -i coordin || true` that the SC1 coordination line stays closed. Leave G3/G4/`mirror.failed`-session gaps recorded as-is per CONTEXT decision 7.

Acceptance: `bun test mirror-edges.test.ts graph-edges.mirror.test.ts mirror.test.ts`, `bun test node-artifact.test.ts node-artifact.read.test.ts event-sources.test.ts vocabulary-lock.test.ts`, `bun test http.test.ts`, and `bunx tsc --noEmit` all exit 0 at HEAD (or failures honestly recorded); `VERIFICATION.md status` remains `human_needed` with the 2 operator-gated live checks (Linear blocks write, live node artifact) carried over; G3/G4 left as recorded gaps; ROADMAP pointer path-corrected.

AI-SPEC verdict: N/A — verification-refresh of shipped Linear-mirror/artifact code; no new AI integration, so no AI-SPEC.md.

Research note: Re-verification must confirm at execute time whether HEAD digest still equals `v3:sha256:85e10…` (path-only refresh) or drifted (then the named suites + tsc above are the re-proof); must confirm ROADMAP stale pointer and `.planning/phases/38-mirror` absence; must NOT re-run live Linear write or live server artifact run (operator-gated per CONTEXT G2).

Patterns note: No new code — closest analog is the prior 2026-11-12 af4c4278 re-verification recorded in VERIFICATION.md (same named suites + vocabulary-lock + http + tsc citation pattern).

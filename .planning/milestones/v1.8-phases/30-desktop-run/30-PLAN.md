# Phase 30: desktop_run - Plan

**Goal:** Re-confirm the 4/5 source-verified desktop_run criteria and carry over the live pixel proof (DESK-05) as human_needed unless an operator runs it.

**Mode:** owner-validation

**Scope:**
- May touch: `.planning/milestones/v1.8-phases/30-desktop-run/30-VERIFICATION.md` (status/score/evidence refresh only) and stale path/wording fixes within `.planning/milestones/v1.8-phases/30-desktop-run/`.
- May read (no edits): `packages/mcp-server/src/desktop/{actions,driver}.ts`, `scripts/desktop-smoke.ts`, `infra/desktop/substrate-desktop.sh`, v1.3 `30-PROOF.md`.
- NO product code changes. If the live run fails, file findings only; any capture fix is out of scope for this plan.

**Steps:**
1. Re-read source evidence for criteria 1–4 (no execution): confirm `DesktopAction` 4-type union + `actions.max(50)` + timeout 1–120 + fixed `docker exec` argv in `packages/mcp-server/src/desktop/actions.ts`; mutex/0600/200-run retention + one `tool.call` per action with hash-only details in `driver.ts`; allowlist fail-closed gate in `service.ts`/`config.ts`; 10 GiB/`--pull never`/loopback-6081/unprivileged/no-socket gates in `infra/desktop/substrate-desktop.sh`.
2. Re-run targeted pre-flight tests (execute time): `bun test packages/mcp-server/src/desktop scripts/substrate-desktop.test.ts scripts/desktop-smoke.test.ts` (expect 115 pass) and `bun test packages/mcp-server/src/http.test.ts -t "desktop_run at the HTTP gate"` (expect 6 pass); record exact counts in VERIFICATION.md.
3. Attempt/record the owner-gated live proof chain in an operator window (execute time, operator only): `bun run rehearsal up --name p30 --surfaces omp,cursor --desktop-surfaces omp` → `bun run smoke:desktop --name p30` → `bun run check:phase-close` → `bun run rehearsal down --name p30`; check ≥1500 nonce-RGB band pixels in returned block and not in baseline, block=file=event sha256 per shot, 5 `tool.call` rows under `desktop:<run_id>`, unlisted-token refusal with no new row, no-token and bare-6081 401s, `recruitment-desktop` inspect identical before/after. If no live display/operator is available, leave fields NOT-RUN and keep `human_needed`.
4. Refresh `.planning/milestones/v1.8-phases/30-desktop-run/30-VERIFICATION.md` only: update verified date, HEAD, score, test counts, and `human_verification` carry-over; set `status: human_needed` if criterion 5 remains unrun, `passed` only if live pixel proof evidence is recorded.

**Acceptance:** Targeted gates `bun test packages/mcp-server/src/desktop scripts/substrate-desktop.test.ts scripts/desktop-smoke.test.ts` (115 pass) and `bun test packages/mcp-server/src/http.test.ts -t "desktop_run at the HTTP gate"` (6 pass) green; `30-VERIFICATION.md` `status: human_needed` carried over while DESK-05 live proof is NOT-RUN (or `passed` only with recorded ≥1500-pixel band evidence).

**AI-SPEC verdict:** N/A — no new AI integration; closed-vocabulary desktop driver re-verification only.

**Research note:** Re-verification must confirm criteria 1–4 still hold at current HEAD and that criterion 5 (DESK-05 pixel proof) still has no live evidence, so `human_needed` remains honest.

**Patterns note:** No new code; closest analog is the v1.3 desktop_run implementation (`packages/mcp-server/src/desktop/driver.ts` + `scripts/desktop-smoke.ts` band-finder pattern).

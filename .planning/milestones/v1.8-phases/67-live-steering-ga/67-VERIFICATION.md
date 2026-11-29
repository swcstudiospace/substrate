---
phase: 67-live-steering-ga
verified: 2026-11-29T00:02:38Z
status: human_needed
score: 6/6 success criteria satisfied in-repo under amended criterion-4 wording; Postgres restart proof + live legs human_needed (blocked-carry-over, no SUBSTRATE_TEST_PG_URL)
covered_files: [".planning/milestones/v1.8-phases/67-live-steering-ga/67-SUMMARY.md", "packages/cli/src/session/hook-config.ts", "packages/cli/src/session/hook-install.ts", "packages/cli/src/session/hook.ts", "packages/cli/src/steer/client.ts", "packages/cli/src/steer/index.ts", "packages/mcp-server/src/brief-sessions.ts", "packages/mcp-server/src/config.ts", "packages/mcp-server/src/flag-registry.ts", "packages/mcp-server/src/index-store.ts", "packages/mcp-server/src/planning/steering-sessions-store.ts", "packages/mcp-server/src/planning/steering-store.ts", "packages/mcp-server/src/planning/steering-tools.ts", "packages/mcp-server/src/planning/steering-waiters.ts", "packages/mcp-server/src/server.ts", "packages/mcp-server/src/session-context.ts"]
covered_digest: "v3:sha256:977b6df896a3bd461dd29b8065c0729a9f532f8608352bcbf83b27e2ecb61ee9"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "4 of 6 VERIFIED, 1 PARTIAL (criterion 3), 1 FAILED (criterion 4); recorded 2026-11-18T12:26:31Z at main 357d6b15"
  previous_record: "67-VERIFICATION.md dated 2026-11-18T12:26:31Z, candidate HEAD 357d6b15"
  gaps_closed:
    - "Criterion 3: brief-sessions.test.ts 'the compact byte cap holds with all four live sections beside a full cached brief, and the omitted line says what was dropped' passes at HEAD (44 pass, 0 fail; targeted run 1 pass); the combined brief with live sections is proved inside MIN_COMPACT_BYTES and DEFAULT_COMPACT_BYTES"
    - "Restart hint after acknowledgement: migration step 45 planning_steering_movements at HEAD (index-store.ts:994), recordSessionOutcome written after the session port answers (steering-tools.ts recordSession), readClosed joins it (steering-store.ts:520, 539, 572), so a directive acknowledged before a restart is listed with its checkpoint hint (b9ecd215)"
    - "Route-level audit-refusal test: server.steering.test.ts 'operator queue and acknowledge: a refused audit write is 503 audit-unavailable and leaves the inbox as it was' passes at HEAD (31 pass, 0 fail)"
    - "Stale presence rows excluded from the digest: session-context.test.ts progress at HEAD (28 pass, 0 fail)"
  gaps_remaining:
    - "Criterion 4 under amended wording: owner record now in .planning (ROADMAP Phase 67 amendment note, STATE.md, MILESTONES.md, 67-CRITERION-4-AMENDMENT.md) and in-repo design confirmed at HEAD cafc58e6; Postgres restart proof still not run (restart 18 skip, authority 15 skip without SUBSTRATE_TEST_PG_URL) — blocked-carry-over"
  regressions: []
gaps:
  - truth: "Session state lives in `live_session_bindings` (mandatory, migration v42), survives a restart, and expiry is enforced in SQL (`expires_at`, at most `EXPIRY_PASS_LIMIT = 100` per pass); `steering_sessions` v37 retained as inert history; 1,000-row cap clause stated and dropped (amended per owner decision 2026-11-19, recorded 2026-11-28 — supersedes the former `steering_sessions`/TTL/cap wording)"
    status: blocked
    reason: "At HEAD cafc58e6 the steering_sessions table is migration 37 with its own opt-in, but nothing reads or writes it at runtime. flag-registry.ts:544 describes SUBSTRATE_STEERING_SESSIONS_TABLE as 'Runtime cache removed; never grants live authority'. steering-sessions-store.ts header says the table 'has no runtime adapter or authorization role'. Session authority is the mandatory live_session_bindings table (index-store.ts:898, migration v42, EXPIRY_PASS_LIMIT=100 per pass at steering-sessions-store.ts:169); step 45 planning_steering_movements (index-store.ts:994) records restart hints. No live-session count cap exists. The owner record is now in .planning (ROADMAP Phase 67 amendment note + criterion 4 text, STATE.md entry, MILESTONES.md entry, 67-CRITERION-4-AMENDMENT.md). Remaining: the Postgres run of both pg suites (restart 18 skip, authority 15 skip without SUBSTRATE_TEST_PG_URL at this HEAD) — blocked-carry-over, never faked."
    artifacts:
      - path: "packages/mcp-server/src/planning/steering-sessions-store.ts"
        issue: "Header states the historical steering_sessions table has no runtime adapter; the authority reads and writes live_session_bindings; EXPIRY_PASS_LIMIT=100 bounds a pass"
      - path: "packages/mcp-server/src/flag-registry.ts"
        issue: "SUBSTRATE_STEERING_SESSIONS_TABLE is documented as migration selection only, with the runtime cache removed"
      - path: "packages/mcp-server/src/index-store.ts"
        issue: "steering_sessions migration (v37, opt-in) is retained by migration history; live_session_bindings (v42) is the table in use; step 45 records restart hints"
    missing:
      - "DONE 2026-11-28: owner record in .planning accepting supersession (a) — ROADMAP Phase 67 criterion 4 amended + amendment note, STATE.md entry, MILESTONES.md entry, 67-CRITERION-4-AMENDMENT.md; cap clause stated and dropped."
      - "A Postgres run of live-session-restart.pg.test.ts (18 skip, 0 fail at HEAD cafc58e6) and planning/live-session-authority.pg.test.ts (15 skip, 0 fail) — both skip without SUBSTRATE_TEST_PG_URL; needs the operator-provided URL. Blocked-carry-over."
deferred: []
behavior_unverified_items: []
coincidental_reliance_items: []
human_verification:
  - test: "Install the printed `steering` and `context` hook configuration (`substrate session hook-config`) in one real host and drive a directive through `substrate steer queue` / `steer listen` to that session."
    expected: "The directive is delivered to the live session, the checkpoint_hint writes its checkpoint, and the context trigger prints the digest inside that session."
    why_human: "Delivery to a real session has never been exercised; ADR 0007 maps no host event to these triggers. Operator-gated."
  - test: "Run the Postgres suites with SUBSTRATE_TEST_PG_URL set: live-session-restart.pg.test.ts and live-session-authority.pg.test.ts. Then restart a live server during a held `/steering/wait` and confirm the wait ends and the session state survives."
    expected: "Owner proof, canonical state and terminal tombstones survive the restart. The held wait ends on close. Expired rows stay closed."
    why_human: "Needs a live Postgres and a real server restart; the verifier was not to run the live stack. Also needed for STEER-04."
  - test: "Rehearse migration steps 44 and 45 on a restored production dump before enabling SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE in production."
    expected: "Steps 44 and 45 apply cleanly; acknowledged directives from before the restart list with their checkpoint hints."
    why_human: "Operator-gated rehearsal on a restored dump; the coding change (b9ecd215) is in, the rehearsal is not run."
audit_acknowledged:
  milestone: v1.8
  at: 2026-11-23
  status: gaps_found
---

# Phase 67: Live Steering GA Verification Report

**Phase Goal:** Live Steering is something an operator can see and use, and a session can learn what the other sessions of its repository are doing.
**Verified:** 2026-11-29T00:02:38Z (gap-closure refresh at HEAD `cafc58e6`)
**Status:** human_needed
**Re-verification:** Yes. The 2026-11-23T08:44:54Z record (gaps_found, 5/6, candidate HEAD 658c3463) is superseded. Owner record for the criterion-4 supersession is now in `.planning` (ROADMAP amendment + criterion text, STATE.md, MILESTONES.md, `67-CRITERION-4-AMENDMENT.md`). Regression gates re-run green at HEAD `cafc58e6` (444 pass combined, tsc clean, phase-close pass). The Postgres restart/authority suites still skip without `SUBSTRATE_TEST_PG_URL` (restart 18 skip, authority 15 skip) — blocked-carry-over, never faked — so the status is `human_needed`, not `passed`.

## Goal Achievement

### Success Criteria

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| 1 | `substrate steer sessions\|status\|queue\|ack\|list\|listen` work over REST routes with the same audit, admission and operator guard as the MCP tools; agents cannot author directives | ✓ VERIFIED | Routes in `packages/mcp-server/src/server.ts`: GET/POST `/steering/sessions` (2451), POST `/steering/sessions/heartbeat`/`/close` (2441), GET `/steering/directives` (2462), POST `/steering/queue` (2474), POST `/steering/acknowledge` (2486), GET `/steering/wait` (2497). Each passes `steeringRouteOpen` (749), 404 while `SUBSTRATE_PLANNING_STEERING` is off. No route takes an author field. `steer/index.ts:101-103` SUBCOMMANDS includes sessions, status, queue, ack, list, listen. `server.steering.test.ts`: 31 pass, 0 fail (includes refused-audit-write 503 case). `steer/index.test.ts`: 235 pass, 0 fail. `steering-wiring.test.ts`: 34 pass, 0 fail. |
| 2 | `session_context` (MCP tool and `GET /session/context`) returns a bounded, redacted digest of the other live sessions of the caller's repository: presence, worktree and branch, claims, recent events, handoffs, planning changes, each with source and age | ✓ VERIFIED | `packages/mcp-server/src/session-context.ts`: `SESSION_CONTEXT_LIMITS`, `SESSION_CONTEXT_MAX_BYTES = 24_000` (32), `SESSION_CONTEXT_BUDGET_MS = 2_000` (38), `SESSION_CONTEXT_DISABLED` (44). GET `/session/context` at server.ts 2538, refusing with `session-context.disabled` when `SUBSTRATE_BRIEF_SESSIONS` is off (audited). Stale presence rows left out of the live list. `session-context.test.ts`: 28 pass, 0 fail. `session-context.service.test.ts`: 12 pass, 0 fail. |
| 3 | `memory_brief` gains `sessions`, `steering`, `handoffs` sections behind `SUBSTRATE_BRIEF_SESSIONS`, within the existing size bound | ✓ VERIFIED | Flag: `config.ts:778, 1305`. Sections: `brief-sessions.ts` `sessionsSection`, `steeringSection`, `handoffsSection`, and `composeLiveSections`. Each is held to `BRIEF_SESSIONS_SECTION_MAX_CHARS = 1_200`. Compact-cap proof: `brief-sessions.test.ts:536` "the compact byte cap holds with all four live sections beside a full cached brief, and the omitted line says what was dropped" (targeted run: 1 pass, 0 fail). `brief-sessions.test.ts`: 44 pass, 0 fail (was 42 at prior HEAD). |
| 4 | **Amended (owner decision 2026-11-19, recorded 2026-11-28):** session state lives in `live_session_bindings` (mandatory, migration v42), survives a restart, and expiry is enforced in SQL (`expires_at`, at most `EXPIRY_PASS_LIMIT = 100` expiries per pass). `steering_sessions` v37 is inert history; the cap clause is stated and dropped. | ? BLOCKED (proof) | Migration v37 `steering_sessions` is opt-in (`index-store.ts:788`); nothing reads or writes it at runtime. `flag-registry.ts:544` says "Runtime cache removed; never grants live authority". Authority is `live_session_bindings` (v42, `index-store.ts:898`). Owner record now in `.planning` (ROADMAP amendment + criterion text, STATE.md, MILESTONES.md, `67-CRITERION-4-AMENDMENT.md`). `live-session-restart.pg.test.ts`: 18 skip, `planning/live-session-authority.pg.test.ts`: 15 skip (no `SUBSTRATE_TEST_PG_URL` at HEAD `cafc58e6`) — blocked-carry-over. See frontmatter `gaps`. |
| 5 | `substrate session hook` reads `checkpoint_hint` from an acknowledged directive and writes the named checkpoint; a `context` trigger prints the digest; `hook-config` prints all five triggers | ✓ VERIFIED | `packages/cli/src/session/hook.ts`: `checkpoint_hint` reader (195-199), `context` trigger returns the digest. `hook-config.ts:15`: `HOOK_CONFIG_TARGETS = ["claude-code", "git-post-commit", "steering", "baseline", "context"]`, five targets. `hook-install.ts` installer exists (dry-run default, `--write` with backup, idempotent). `hook.test.ts`: 85 pass, 0 fail (was 82). `hook-install.test.ts` + `hook-config.test.ts`: 41 pass, 0 fail. |
| 6 | `GET /steering/wait` long-polls for one session's directive with a bounded timeout; `steer listen` uses it | ✓ VERIFIED | Route at server.ts 2497-2520, timeout clamped by `SUBSTRATE_STEERING_WAIT_MAX_MS` (`config.ts:1309`, default 30,000, range 1,000-120,000). 204 with `x-steering-wait-ms` on timeout, 429 past the waiter bounds. `steer/client.ts` calls `/steering/wait`. `planning/steering-waiters.test.ts`: 21 pass, 0 fail. |

**Score:** 6/6 satisfied in-repo under the amended criterion-4 wording (criteria 1, 2, 3, 5, 6 as before; criterion 4 design confirmed, owner record filed). Live proof (Postgres restart/authority suites, delivery, held-wait restart, dump rehearsal) remains operator-gated → `human_needed`.

### Requirements Coverage

| Requirement | Description | Status | Evidence |
|---|---|---|---|
| STEER-01 | `substrate steer` lists sessions and steering state, and queues, acknowledges and lists directives | ✓ SATISFIED | Criterion 1 evidence. |
| STEER-02 | Bounded, redacted digest of peer sessions | ✓ SATISFIED | Criterion 2 evidence. |
| STEER-03 | `memory_brief` sections behind a flag | ✓ SATISFIED | Criterion 3 evidence at HEAD (44 pass). |
| STEER-04 | Steering session state survives a server restart (amended: authority is `live_session_bindings`, not `steering_sessions`) | ? NEEDS HUMAN | Design confirmed in-repo (v42 authority, SQL `expires_at`, `EXPIRY_PASS_LIMIT=100`, v37 inert, step-45 restart hints). Owner record filed 2026-11-28. The Postgres restart/authority tests were not run (restart 18 skip, authority 15 skip without `SUBSTRATE_TEST_PG_URL`) — blocked-carry-over. |
| STEER-05 | Hook reads `checkpoint_hint` and a context trigger injects the digest | ✓ SATISFIED | Criterion 5 evidence. |
| STEER-06 | Long poll for a directive | ✓ SATISFIED | Criterion 6 evidence. |

### Required Artifacts

| Artifact | Expected | Status | Details |
|---|---|---|---|
| `packages/mcp-server/src/server.ts` | Steering and session-context REST routes | ✓ VERIFIED | Routes at 2435-2538. |
| `packages/mcp-server/src/session-context.ts` | Bounded, redacted digest | ✓ VERIFIED | Limits and byte cap present; stale rows excluded. |
| `packages/mcp-server/src/brief-sessions.ts` | Live brief sections | ✓ VERIFIED | Sections bounded to 1,200 characters; compact cap proven. |
| `packages/mcp-server/src/planning/steering-sessions-store.ts` | Durable session state | ⚠️ PRESENT, NOT THE CITED DESIGN | The live authority is `live_session_bindings`. Its header says the `steering_sessions` table has no runtime role. |
| `packages/mcp-server/src/index-store.ts` | Steering sessions migration step | ⚠️ PRESENT, INERT | v37 is opt-in and unused at runtime; v42 (`live_session_bindings`) and v45 (`planning_steering_movements`) are in use. |
| `packages/cli/src/session/hook.ts` | `checkpoint_hint` reader and context trigger | ✓ VERIFIED | Present, 85 tests pass. |
| `packages/cli/src/steer/index.ts` and `client.ts` | `steer` subcommands and listen over `/steering/wait` | ✓ VERIFIED | Present, 235 tests pass. |

### Key Link Verification

| From | To | Via | Status | Details |
|---|---|---|---|---|
| `steer listen` | `GET /steering/wait` | `steer/client.ts` | ✓ WIRED | |
| `memory_brief` | `composeLiveSections` | `service.ts` `liveBriefSections` | ✓ WIRED | Gated on `briefSessions`. |
| `GET /session/context` | `sessionContext` | `server.ts` 2538 to `service.sessionContext` | ✓ WIRED | Off → audited refusal, 503. |
| Steering session authority | `steering_sessions` table | none | ✗ NOT WIRED | Authority reads and writes `live_session_bindings`. |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|---|---|---|---|---|
| `session_context` digest | sessions, claims, events, handoffs | presence, graph claims, ledger, handoff reads | Yes (`session-context.test.ts` 28 pass) | ✓ FLOWING |
| Brief sections | sessions, steering, handoffs | `composeLiveSections` sources | Yes (`brief-sessions.test.ts` 44 pass) | ✓ FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result (refresh 2026-11-28/29 @ `cafc58e6`) | Status |
|---|---|---|---|
| Regression gate bundle (steering routes, session-context, brief-sessions, hook, steer CLI, waiters) | `bun test packages/mcp-server/src/server.steering.test.ts packages/mcp-server/src/session-context.test.ts packages/mcp-server/src/brief-sessions.test.ts packages/cli/src/session/hook.test.ts packages/cli/src/steer/index.test.ts packages/mcp-server/src/planning/steering-waiters.test.ts` | 444 pass, 0 fail across 6 files (prior per-file counts at 658c3463: 31+28+44+85+235+21) | ✓ PASS |
| Typecheck | `bunx tsc --noEmit` | clean, exit 0 | ✓ PASS |
| Phase lock gate | `bun run check:phase-close` | pass: 4 lock files green; EVENT_KINDS unchanged at 12; SURFACES at 42 | ✓ PASS |
| Durable restart on Postgres | `bun test packages/mcp-server/src/live-session-restart.pg.test.ts` (no `SUBSTRATE_TEST_PG_URL`) | 18 skip, 0 fail | ? SKIP → human (blocked-carry-over) |
| Authority survival on Postgres | `bun test packages/mcp-server/src/planning/live-session-authority.pg.test.ts` (no `SUBSTRATE_TEST_PG_URL`) | 15 skip, 0 fail | ? SKIP → human (blocked-carry-over) |

Prior per-file runs (2026-11-23 @ `658c3463`, retained): session-context 28 pass; session-context.service 12 pass; brief-sessions 44 pass; compact-cap targeted 1 pass; server.steering 31 pass; migrate-optin 11 pass; steering-wiring 34 pass; hook 85 pass; hook-install+config 41 pass; steer CLI 235 pass; waiters 21 pass.

### Probe Execution

No probe scripts declared for this phase. Not applicable.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|---|---|---|---|---|
| `packages/mcp-server/src/flag-registry.ts` | 544 | `SUBSTRATE_STEERING_SESSIONS_TABLE` documented as selecting an inert migration | ⚠️ Warning | Operators can enable a flag that does nothing at runtime |
| `.planning/milestones/v1.8-phases/67-live-steering-ga/67-VERIFICATION.md` (prior) | criterion 4 | Cited tests no longer in the tree | ⚠️ Warning | The previous record cannot be audited against HEAD |

No TBD, FIXME or XXX markers found in the phase-67 implementation files reviewed.

### Human Verification Required

### 1. Delivery to a real session

**Test:** Install the `steering` and `context` hook configuration from `substrate session hook-config` in one host. Queue a directive with `substrate steer queue` and receive it with `steer listen`.
**Expected:** The directive reaches the live session. The checkpoint_hint writes its checkpoint. The context trigger prints the digest there.
**Why human:** Never exercised. ADR 0007 maps no host event to these triggers.

### 2. Restart survival on Postgres (criterion 4 / STEER-04 live proof)

**Test:** With operator-provided `SUBSTRATE_TEST_PG_URL`, run `bun test packages/mcp-server/src/live-session-restart.pg.test.ts` and `bun test packages/mcp-server/src/planning/live-session-authority.pg.test.ts` (expect 0 fail), then restart a live server during a held `/steering/wait`.
**Expected:** Owner proof, canonical state and terminal tombstones survive. The held wait ends on close. Expired rows stay closed.
**Why human:** Needs a live Postgres and a real restart. At HEAD `cafc58e6` without the URL: restart 18 skip, authority 15 skip, 0 fail — blocked-carry-over, recorded 2026-11-28/29.

### 3. Migration rehearsal for the restart hint

**Test:** Rehearse migration steps 44 and 45 on a restored production dump before `SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE` is enabled in production.
**Expected:** Steps 44/45 apply cleanly; acknowledged directives from before the restart list with their checkpoint hints.
**Why human:** Operator-gated rehearsal; code (b9ecd215) landed, rehearsal pending.

### Gaps Summary

All six criteria are satisfied in-repo under the amended criterion-4 wording: the REST routes and CLI, the bounded session digest, the brief sections, the hook reader and context trigger, the long-poll, and the `live_session_bindings` session authority with SQL-time expiry (owner record filed 2026-11-28). The restart hint is in code (step 45, `recordSession`, `readClosed` join) subject to the migration rehearsal above.

No in-repo gaps remain. The status is not `passed` because the Postgres restart/authority proof (human item 2) needs an operator-provided `SUBSTRATE_TEST_PG_URL`, plus the live delivery (item 1) and dump rehearsal (item 3) legs — all operator-gated.

---

_Verified: 2026-11-29T00:02:38Z (gap-closure refresh; HEAD `cafc58e6`)_
_Verifier: gsd-executor (Regen67Gaps lineage) · Refresh: execute-12 (2026-11-28/29, docs-only owner record + read-only checks, no product-code changes)_

## Re-verification detail, 2026-11-23

Candidate HEAD: `658c3463` (`merge(origin/main): reconcile closeout commits with merged plugin PRs`). Targeted suites run once each, alone; Postgres suites skip without `SUBSTRATE_TEST_PG_URL`.

**What changed since the 2026-11-18 record (357d6b15):** criterion 3 moved PARTIAL → MET. Brief suite grew 42 → 44 tests; the compact-cap test at `brief-sessions.test.ts:536` pins the combined brief inside `MIN_COMPACT_BYTES` and `DEFAULT_COMPACT_BYTES` with all four live sections present. Server steering suite grew 29 → 31 (route-level audit-refusal test present). Session-context suite grew 26 → 28. Hook suite grew 82 → 85. Steering wiring 34 pass. `steering-idempotency.pg.test.ts` exists at `packages/mcp-server/src/planning/` (7 tests, Postgres-gated). Step 45 (`planning_steering_movements`), `recordSession` in `steering-tools.ts`, and the `readClosed` join in `steering-store.ts:520` confirm the restart-hint closure (b9ecd215) is on this HEAD, subject to the migration rehearsal.

**What did not change:** criterion 4 remains FAILED against its literal wording. `steering_sessions` (v37) is inert; `live_session_bindings` (v42) is the authority; SQL-time expiry is capped at `EXPIRY_PASS_LIMIT = 100` per pass; no count cap exists. No owner decision amending criterion 4 / STEER-04 was found in `.planning/STATE.md`, `.planning/MILESTONES.md`, or `.planning/ROADMAP.md` as of this run.

**Why not `gsd plan-phase 67 --gaps` in this run:** the remaining gap is not a code gap this executor can plan — it is (a) an owner decision to record in `.planning`, and (b) a Postgres run needing `SUBSTRATE_TEST_PG_URL`. Both are listed in `gaps[0].missing` and `human_verification`; a plan-phase round would re-derive the same two items. This refresh is the `execute-phase` verification step of that loop, scoped to this file per assignment.

## Re-verification detail, 2026-11-28/29 (gap-closure)

Candidate HEAD: `cafc58e6`. No product-code changes; docs-only owner record + read-only checks.

**Step 1 (owner record, DONE):** ROADMAP Phase 67 criterion 4 amended to the `live_session_bindings` wording + amendment note (ROADMAP Phase 67 section); STATE.md and MILESTONES.md entries appended; dir-local `67-CRITERION-4-AMENDMENT.md` created. `grep -rn "live_session_bindings" .planning/ROADMAP.md .planning/STATE.md .planning/MILESTONES.md` hits all three. Research-note confirmations re-verified: v37 inert (`flag-registry.ts:544`), v42 authority (`index-store.ts:898`), `EXPIRY_PASS_LIMIT=100` (`steering-sessions-store.ts:169`), step 45 `planning_steering_movements` (`index-store.ts:994`).

**Steps 2–3 (Postgres, BLOCKED-carry-over):** `live-session-restart.pg.test.ts` → 18 skip, 0 fail; `planning/live-session-authority.pg.test.ts` → 15 skip, 0 fail; both skip without `SUBSTRATE_TEST_PG_URL`, which is unset in this environment. Never faked.

**Step 4 (regression gates, all green):** named 6-file bundle → 444 pass, 0 fail; `bunx tsc --noEmit` → clean; `bun run check:phase-close` → 4 lock files green, EVENT_KINDS unchanged at 12, SURFACES at 42.

**Why `human_needed`, not `passed`:** per the plan, `passed` requires the PG suites green with the URL set. Only the operator-gated legs remain (PG proof, real-session delivery, held-wait restart, steps-44/45 dump rehearsal).

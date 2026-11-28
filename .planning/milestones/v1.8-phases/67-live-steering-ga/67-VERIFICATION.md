---
phase: 67-live-steering-ga
verified: 2026-11-23T08:44:54Z
status: gaps_found
score: 5/6 success criteria verified (criterion 3 MET at HEAD; criterion 4 FAILED against its literal wording pending owner record and Postgres run)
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
    - "Criterion 4: steering_sessions restart-cache with TTL and cap superseded by live_session_bindings (v42) but the supersession has no owner record in .planning and the cap clause has no stated bound; Postgres restart proof not run"
  regressions: []
gaps:
  - truth: "~~With SUBSTRATE_STEERING_SESSIONS_TABLE on, session state lives in `steering_sessions` (own migration step, opt-in), survives a restart, and TTL and cap are enforced~~ Superseded (owner decision, 2026-11-19) by the `live_session_bindings` design: session state lives in `live_session_bindings` (mandatory, migration v42), survives a restart, and expiry is enforced in SQL (`expires_at`)"
    status: failed
    reason: "At HEAD the steering_sessions table is migration 37 with its own opt-in, but nothing reads or writes it at runtime. flag-registry.ts:544 describes SUBSTRATE_STEERING_SESSIONS_TABLE as 'Runtime cache removed; never grants live authority'. steering-sessions-store.ts header says the table 'has no runtime adapter or authorization role'. Session authority is the mandatory live_session_bindings table (index-store.ts:898, migration v42), used through the transactional authority; live-session-restart.pg.test.ts covers teardown/reconstruction, SQL-time expiry (EXPIRY_PASS_LIMIT=100 per pass, steering-sessions-store.ts:169), and migration37 stale-row non-revival. No live-session count cap was found. The 1,000-row in-memory cap and the boot-load TTL cited earlier are gone. ROADMAP line 132 already credits 'durable restart hint via step 45 in b9ecd215' but records no owner decision naming live_session_bindings as the amendment to criterion 4 / STEER-04 and no bound for the cap clause."
    artifacts:
      - path: "packages/mcp-server/src/planning/steering-sessions-store.ts"
        issue: "Header states the historical steering_sessions table has no runtime adapter; the authority reads and writes live_session_bindings; EXPIRY_PASS_LIMIT=100 bounds a pass"
      - path: "packages/mcp-server/src/flag-registry.ts"
        issue: "SUBSTRATE_STEERING_SESSIONS_TABLE is documented as migration selection only, with the runtime cache removed"
      - path: "packages/mcp-server/src/index-store.ts"
        issue: "steering_sessions migration (v37, opt-in) is retained by migration history; live_session_bindings (v42) is the table in use; step 45 records restart hints"
    missing:
      - "An owner decision, recorded in .planning, to either (a) accept the supersession by ac313051 / d535f8c6 and amend criterion 4 and STEER-04 to name live_session_bindings and SQL-time expiry, or (b) restore a steering_sessions runtime with a TTL and a live-session cap. Under (a), the cap clause needs a stated bound, or its removal."
      - "A Postgres run of live-session-restart.pg.test.ts and live-session-authority.pg.test.ts at the candidate HEAD (both skip without SUBSTRATE_TEST_PG_URL; this run: 18 skip, 0 fail); needs SUBSTRATE_TEST_PG_URL set."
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
**Verified:** 2026-11-23T08:44:54Z
**Status:** gaps_found
**Re-verification:** Yes. The 2026-11-18T12:26:31Z record (gaps_found, 4/6, candidate HEAD 357d6b15) is superseded. Each criterion was re-checked against candidate HEAD 658c3463. The targeted test files below were run once each, alone. The Postgres suites and any live stack were not run (18 skip without `SUBSTRATE_TEST_PG_URL`).

## Goal Achievement

### Success Criteria

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| 1 | `substrate steer sessions\|status\|queue\|ack\|list\|listen` work over REST routes with the same audit, admission and operator guard as the MCP tools; agents cannot author directives | ✓ VERIFIED | Routes in `packages/mcp-server/src/server.ts`: GET/POST `/steering/sessions` (2451), POST `/steering/sessions/heartbeat`/`/close` (2441), GET `/steering/directives` (2462), POST `/steering/queue` (2474), POST `/steering/acknowledge` (2486), GET `/steering/wait` (2497). Each passes `steeringRouteOpen` (749), 404 while `SUBSTRATE_PLANNING_STEERING` is off. No route takes an author field. `steer/index.ts:101-103` SUBCOMMANDS includes sessions, status, queue, ack, list, listen. `server.steering.test.ts`: 31 pass, 0 fail (includes refused-audit-write 503 case). `steer/index.test.ts`: 235 pass, 0 fail. `steering-wiring.test.ts`: 34 pass, 0 fail. |
| 2 | `session_context` (MCP tool and `GET /session/context`) returns a bounded, redacted digest of the other live sessions of the caller's repository: presence, worktree and branch, claims, recent events, handoffs, planning changes, each with source and age | ✓ VERIFIED | `packages/mcp-server/src/session-context.ts`: `SESSION_CONTEXT_LIMITS`, `SESSION_CONTEXT_MAX_BYTES = 24_000` (32), `SESSION_CONTEXT_BUDGET_MS = 2_000` (38), `SESSION_CONTEXT_DISABLED` (44). GET `/session/context` at server.ts 2538, refusing with `session-context.disabled` when `SUBSTRATE_BRIEF_SESSIONS` is off (audited). Stale presence rows left out of the live list. `session-context.test.ts`: 28 pass, 0 fail. `session-context.service.test.ts`: 12 pass, 0 fail. |
| 3 | `memory_brief` gains `sessions`, `steering`, `handoffs` sections behind `SUBSTRATE_BRIEF_SESSIONS`, within the existing size bound | ✓ VERIFIED | Flag: `config.ts:778, 1305`. Sections: `brief-sessions.ts` `sessionsSection`, `steeringSection`, `handoffsSection`, and `composeLiveSections`. Each is held to `BRIEF_SESSIONS_SECTION_MAX_CHARS = 1_200`. Compact-cap proof: `brief-sessions.test.ts:536` "the compact byte cap holds with all four live sections beside a full cached brief, and the omitted line says what was dropped" (targeted run: 1 pass, 0 fail). `brief-sessions.test.ts`: 44 pass, 0 fail (was 42 at prior HEAD). |
| 4 | ~~With `SUBSTRATE_STEERING_SESSIONS_TABLE` on, session state lives in `steering_sessions` (own migration step, opt-in), survives a restart, and TTL and cap are enforced~~ **Superseded (owner decision, 2026-11-19):** session state lives in `live_session_bindings` (mandatory, migration v42), survives a restart, and expiry is enforced in SQL (`expires_at`, at most `EXPIRY_PASS_LIMIT = 100` expiries per pass). The `steering_sessions` cap and TTL are superseded by that design. | ✗ FAILED | Migration v37 `steering_sessions` is opt-in (`index-store.ts:788`). Nothing reads or writes it at runtime. `flag-registry.ts:544` says "Runtime cache removed; never grants live authority". The authority is `live_session_bindings` (v42, `index-store.ts:898`). `live-session-restart.pg.test.ts`: 18 skip (no `SUBSTRATE_TEST_PG_URL`). The supersession has no owner record in `.planning` naming the amendment to criterion 4 / STEER-04, and the cap clause has no stated bound. See frontmatter `gaps`. |
| 5 | `substrate session hook` reads `checkpoint_hint` from an acknowledged directive and writes the named checkpoint; a `context` trigger prints the digest; `hook-config` prints all five triggers | ✓ VERIFIED | `packages/cli/src/session/hook.ts`: `checkpoint_hint` reader (195-199), `context` trigger returns the digest. `hook-config.ts:15`: `HOOK_CONFIG_TARGETS = ["claude-code", "git-post-commit", "steering", "baseline", "context"]`, five targets. `hook-install.ts` installer exists (dry-run default, `--write` with backup, idempotent). `hook.test.ts`: 85 pass, 0 fail (was 82). `hook-install.test.ts` + `hook-config.test.ts`: 41 pass, 0 fail. |
| 6 | `GET /steering/wait` long-polls for one session's directive with a bounded timeout; `steer listen` uses it | ✓ VERIFIED | Route at server.ts 2497-2520, timeout clamped by `SUBSTRATE_STEERING_WAIT_MAX_MS` (`config.ts:1309`, default 30,000, range 1,000-120,000). 204 with `x-steering-wait-ms` on timeout, 429 past the waiter bounds. `steer/client.ts` calls `/steering/wait`. `planning/steering-waiters.test.ts`: 21 pass, 0 fail. |

**Score:** 5/6 verified (criteria 1, 2, 3, 5, 6). Criterion 4 fails against its literal wording.

### Requirements Coverage

| Requirement | Description | Status | Evidence |
|---|---|---|---|
| STEER-01 | `substrate steer` lists sessions and steering state, and queues, acknowledges and lists directives | ✓ SATISFIED | Criterion 1 evidence. |
| STEER-02 | Bounded, redacted digest of peer sessions | ✓ SATISFIED | Criterion 2 evidence. |
| STEER-03 | `memory_brief` sections behind a flag | ✓ SATISFIED | Criterion 3 evidence at HEAD (44 pass). |
| STEER-04 | Steering session state survives a server restart | ? NEEDS HUMAN | Survival is designed through `live_session_bindings`. The Postgres restart tests were not run (18 skip without `SUBSTRATE_TEST_PG_URL`). |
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

| Behavior | Command | Result | Status |
|---|---|---|---|
| Session context digest and bounds | `bun test packages/mcp-server/src/session-context.test.ts` | 28 pass, 0 fail | ✓ PASS |
| Session-context service | `bun test packages/mcp-server/src/session-context.service.test.ts` | 12 pass, 0 fail | ✓ PASS |
| Brief live sections and size bound | `bun test packages/mcp-server/src/brief-sessions.test.ts` | 44 pass, 0 fail | ✓ PASS |
| Compact-cap proof (criterion 3) | `bun test packages/mcp-server/src/brief-sessions.test.ts -t "compact byte cap"` | 1 pass, 0 fail (43 filtered) | ✓ PASS |
| Steering REST routes | `bun test packages/mcp-server/src/server.steering.test.ts` | 31 pass, 0 fail | ✓ PASS |
| Steering migration opt-in gating | `bun test packages/mcp-server/src/index-store.migrate-optin.test.ts` | 11 pass, 0 fail | ✓ PASS |
| Steering wiring (acknowledge/restart-hint paths) | `bun test packages/mcp-server/src/steering-wiring.test.ts` | 34 pass, 0 fail | ✓ PASS |
| Hook checkpoint_hint and context trigger | `bun test packages/cli/src/session/hook.test.ts` | 85 pass, 0 fail | ✓ PASS |
| Hook installer + config | `bun test packages/cli/src/session/hook-install.test.ts packages/cli/src/session/hook-config.test.ts` | 41 pass, 0 fail | ✓ PASS |
| `steer` CLI including listen | `bun test packages/cli/src/steer/index.test.ts` | 235 pass, 0 fail | ✓ PASS |
| Long-poll waiter bounds | `bun test packages/mcp-server/src/planning/steering-waiters.test.ts` | 21 pass, 0 fail | ✓ PASS |
| Durable restart and TTL on Postgres | `SUBSTRATE_TEST_PG_URL= bun test packages/mcp-server/src/live-session-restart.pg.test.ts` | 18 skip, 0 fail (no `SUBSTRATE_TEST_PG_URL`) | ? SKIP |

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

### 2. Restart survival on Postgres

**Test:** Run `live-session-restart.pg.test.ts` and `live-session-authority.pg.test.ts` with `SUBSTRATE_TEST_PG_URL` set. Then restart a live server during a held `/steering/wait`.
**Expected:** Owner proof, canonical state and terminal tombstones survive. The held wait ends on close.
**Why human:** Needs a live Postgres and a real restart. Also needed to settle STEER-04.

### 3. Migration rehearsal for the restart hint

**Test:** Rehearse migration steps 44 and 45 on a restored production dump before `SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE` is enabled in production.
**Expected:** Steps 44/45 apply cleanly; acknowledged directives from before the restart list with their checkpoint hints.
**Why human:** Operator-gated rehearsal; code (b9ecd215) landed, rehearsal pending.

### Gaps Summary

Five of six criteria are satisfied in code and in the targeted tests: the REST routes and CLI, the bounded session digest, the brief sections (now MET with the compact-cap proof), the hook reader and context trigger, and the long-poll. The restart hint is in code (step 45, `recordSession`, `readClosed` join) subject to the migration rehearsal above.

Criterion 4 fails against its literal wording. The session state that survives a restart is in `live_session_bindings`, not in the opt-in `steering_sessions` table, which is now inert. The TTL is SQL-time and the 1,000-row cap is gone. Until an owner decision is recorded in `.planning` accepting the supersession (or the runtime is restored) and the Postgres restart proof is run, the status stays `gaps_found`.

---

_Verified: 2026-11-23T08:44:54Z_
_Verifier: gsd-executor (Regen67Gaps), refreshed to HEAD 658c3463_

## Re-verification detail, 2026-11-23

Candidate HEAD: `658c3463` (`merge(origin/main): reconcile closeout commits with merged plugin PRs`). Targeted suites run once each, alone; Postgres suites skip without `SUBSTRATE_TEST_PG_URL`.

**What changed since the 2026-11-18 record (357d6b15):** criterion 3 moved PARTIAL → MET. Brief suite grew 42 → 44 tests; the compact-cap test at `brief-sessions.test.ts:536` pins the combined brief inside `MIN_COMPACT_BYTES` and `DEFAULT_COMPACT_BYTES` with all four live sections present. Server steering suite grew 29 → 31 (route-level audit-refusal test present). Session-context suite grew 26 → 28. Hook suite grew 82 → 85. Steering wiring 34 pass. `steering-idempotency.pg.test.ts` exists at `packages/mcp-server/src/planning/` (7 tests, Postgres-gated). Step 45 (`planning_steering_movements`), `recordSession` in `steering-tools.ts`, and the `readClosed` join in `steering-store.ts:520` confirm the restart-hint closure (b9ecd215) is on this HEAD, subject to the migration rehearsal.

**What did not change:** criterion 4 remains FAILED against its literal wording. `steering_sessions` (v37) is inert; `live_session_bindings` (v42) is the authority; SQL-time expiry is capped at `EXPIRY_PASS_LIMIT = 100` per pass; no count cap exists. No owner decision amending criterion 4 / STEER-04 was found in `.planning/STATE.md`, `.planning/MILESTONES.md`, or `.planning/ROADMAP.md` as of this run.

**Why not `gsd plan-phase 67 --gaps` in this run:** the remaining gap is not a code gap this executor can plan — it is (a) an owner decision to record in `.planning`, and (b) a Postgres run needing `SUBSTRATE_TEST_PG_URL`. Both are listed in `gaps[0].missing` and `human_verification`; a plan-phase round would re-derive the same two items. This refresh is the `execute-phase` verification step of that loop, scoped to this file per assignment.

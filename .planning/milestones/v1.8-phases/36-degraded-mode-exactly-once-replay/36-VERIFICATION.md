---
phase: 36-degraded-mode-exactly-once-replay
verified: 2026-11-28T00:00:00Z
status: passed
score: 4/4 must-haves verified
behavior_unverified: 0
overrides_applied: 1
overrides:
  - must_have: "A skill approve replay answers exists with the existing record; a skill propose replay answers existing with no second push or PR"
    reason: "Amended ROADMAP criterion 1 (owner decision 2026-10-21): skills have no idempotency key; they dedupe on their natural key (approve on repo+name+pr_number, propose on content hash via the ledger). The amended wording is what is verified here."
    accepted_by: "project owner"
    accepted_at: "2026-10-21"
covered_files:
  - ".planning/ROADMAP.md"
  - ".planning/milestones/v1.4-phases/36-degraded-mode-exactly-once/CONTEXT.md"
  - ".planning/milestones/v1.4-phases/36-degraded-mode-exactly-once/SUMMARY.md"
  - ".planning/milestones/v1.4-phases/36-degraded-mode-exactly-once/36-VERIFICATION.md"
  - "packages/mcp-server/src/index-store.memory-exactly-once.test.ts"
  - "packages/mcp-server/src/memory-outage-status.test.ts"
  - "packages/mcp-server/src/server.ts"
  - "packages/mcp-server/src/service.ts"
  - "packages/mcp-server/src/index-store.ts"
  - "packages/mcp-server/src/skills-approve.test.ts"
  - "packages/mcp-server/src/skills/propose.ts"
  - "packages/mcp-server/src/skills/propose.test.ts"
  - "packages/cli/src/lessons.ts"
  - "packages/projector/omp/substrate-skills.ts"
---

# Phase 36: Degraded-mode exactly-once replay — Verification Report

**Phase Goal:** With the substrate unavailable, a dependent client finishes degraded, and queued writes apply exactly once when it recovers.
**Verified:** 2026-11-28
**Status:** passed
**Re-verification:** Yes — refresh of the 2026-11-18 v1.8 record on current HEAD. The 2026-10-21 record of the same phase is archived at `.planning/milestones/v1.4-phases/36-degraded-mode-exactly-once/36-VERIFICATION.md` and was not edited.
**Checkout:** `/root/src/repos/agent-substrate`, HEAD `cafc58e6`.

## Goal Achievement

### Observable Truths (ROADMAP success criteria, as amended 2026-10-21)

| #   | Truth | Status | Evidence |
| --- | ----- | ------ | -------- |
| 1 | Memory write with an idempotency key applies once across replays and returns the original result | ✓ VERIFIED | Ran `SUBSTRATE_TEST_PG_URL=… bun test src/index-store.memory-exactly-once.test.ts` against a throwaway Postgres 16.15 (started and removed for this check): **3 pass, 0 fail, 28 expects**. Test at `index-store.memory-exactly-once.test.ts:96` ("the same explicit key replayed twice writes one row and returns the original entry") asserts `second.deduplicated === true`, same `entry.id` and `entry.text`, and one row. `:133` (outage after commit, same-key retry) asserts no second row. |
| 1b | Skill approve replay answers `exists` with the existing record, no second row or event | ✓ VERIFIED | `bun test src/skills-approve.test.ts -t "asking again"`: **1 pass, 0 fail** (75 filtered). Test at `skills-approve.test.ts:384` asserts `{status:"exists", state:"approved", merge_sha}`, `registry.rows` length 1 and `events` length 1. Production path: `index-store.ts:2913` returns `outcome:"exists"` with the current row; `service.ts` maps it to `status:"exists"`. |
| 1c | Skill propose replay answers `existing` with no second push or PR | ✓ VERIFIED | `bun test src/skills/propose.test.ts -t "ledger idempotence"`: **25 pass, 0 fail** (86 filtered; suite grew by one test since the 24-pass record, substance unchanged). Test at `propose.test.ts:506` (recorded OPEN PR → `existing`; only `gh pr view` runs, no clone/push/create) and `:522` (versioned retry answered from the ledger before `beforeWork`). Production: `skills/propose.ts:902` (OPEN → `existing`) and `:939` (pushed-replay → `existing`) return `status:"existing"` from the ledger. |
| 1d | Propose replay still emits one `skill.propose` audit event per call (amended criterion text) | ✓ VERIFIED (code inspection; no test asserts it) | `service.ts:5091-5107`: `if (!dryRun) await this.emit({ … payload: { action: "skill.propose", status: result.status … } })` runs unconditionally for every non-dry-run call, including `existing` (emit at `:5097`). Prior citations (`service.ts:2772-2788`, then `~4863`) are stale by code motion; the substance is unchanged. |
| 2 | A write without a key behaves exactly as today | ✓ VERIFIED | `index-store.memory-exactly-once.test.ts:115` on the PG run: keyless new content writes each time (two distinct ids, one row each); a keyless identical retry dedupes (`deduplicated: true`, same id). Behaviour unchanged; the test asserts it. |
| 3 | The 503 path is covered by a test | ✓ VERIFIED | `bun test src/memory-outage-status.test.ts`: **3 pass, 0 fail, 10 expects**. `:18` index refuses claim → `store.write-failed` → `memoryWriteStatus` = 503. `:34` no index → `store.unavailable` → 503 (not 403). `:45` policy refusal (`rbac.no-grant`) with index present → 403. Mapping is `server.ts:607-620`: any `store.*` reason → 503 (return at `:619`). Prior citation `:587-599` is stale by +20 lines. |
| 4 | Dependent client's local queue is built for the identified client, or recorded as a decision request with a default | ✓ VERIFIED (decision recorded) | The step is recorded as STOPPED in `.planning/milestones/v1.4-phases/36-degraded-mode-exactly-once/SUMMARY.md` (GREY_AREA 2) and `CONTEXT.md` decision D4, with the recommended default `$SUBSTRATE_STATE_DIR/lessons-queue.jsonl` (0600, one JSON line per write, drained FIFO at the start of each `substrate lessons` run, stopping at the first 503). The criterion's "or" branch is satisfied. The Omp skill client already queues on 5xx/401/transport error (`packages/projector/omp/substrate-skills.ts:207-239`, `queue()` at `:207`, 5xx/401 → queue at `:239`), which predates this phase. |

**Score:** 4/4 criteria verified (criterion 1 covers memory, approve and propose; 1d is code-verified).
**Behavior-unverified truths:** 0. Every replay and 503 truth above has a passing behavioural test that was run for this record.

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `packages/mcp-server/src/index-store.memory-exactly-once.test.ts` | Real-PG memory replay tests | ✓ VERIFIED | 3 tests (`:96`, `:115`, `:133` — all line numbers current); 3 pass on temp PG 16.15. Skips without `SUBSTRATE_TEST_PG_URL`. |
| `packages/mcp-server/src/memory-outage-status.test.ts` | 503 path tests | ✓ VERIFIED | 3 tests (`:18`, `:34`, `:45` — current); 3 pass. |
| `packages/mcp-server/src/skills-approve.test.ts` | Approve `exists` replay test | ✓ VERIFIED | 1 pass with `-t "asking again"` (`:384` — current). |
| `packages/mcp-server/src/skills/propose.test.ts` | Propose ledger replay tests | ✓ VERIFIED | 25 pass with `-t "ledger idempotence"` (describe at `:505`; key tests at `:506`/`:522`). |
| `packages/mcp-server/src/server.ts` | `memoryWriteStatus` 503 mapping | ✓ VERIFIED | `:607-620` (was `:587-599`); exercised by `memory-outage-status.test.ts`. |
| `packages/mcp-server/src/index-store.ts` | Claim/replay on the store | ✓ VERIFIED | `claimWrite` at `:2173` (was `:1909`); `exists` outcome at `:2913` (was `:2566`). |
| `packages/cli/src/lessons.ts` | Dependent-client queue (step 3) | ⚠️ NOT BUILT (decision recorded) | `interpret()` `denied` arm at `:760-761` maps a 503-carrying `denied` reply to `denied`, not `unreachable`. This is the dependent-client bug recorded in SUMMARY.md. Criterion 4 accepts the recorded-decision branch. |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| `POST /memory` route | `Substrate.writeMemory` | passes `idempotency_key` in body | ✓ WIRED | `server.ts` parses `idempotency_key` (`:2101-2128` region, lightrag-adjacent route shape; memory route passes the key through to the gate). |
| `Substrate.writeMemory` | `IndexStore.claimWrite` | index claim before insert | ✓ WIRED | `service.ts:3247` (`store.unavailable` when no index) → `governMemoryWrite` → `index-store.ts:2173`; `store.write-failed` at `service.ts:3281`. Prior citations (`:3256`/`:3307`/`:3273`) shifted by a few lines. |
| `memoryWriteStatus` | HTTP 503 | `store.*` reason prefix | ✓ WIRED | `server.ts:619`; exercised by `memory-outage-status.test.ts`. |
| `skills.propose` ledger | propose `existing` reply | ledger read before work | ✓ WIRED | `propose.ts:902/939`; exercised by `propose.test.ts:522`. |
| `approveSkill` | `exists` reply | `registry` exists outcome | ✓ WIRED | `index-store.ts:2913`; exercised by `skills-approve.test.ts:384`. |
| Omp skill client | local pending queue | 5xx / 401 / transport error → `queue()` | ✓ WIRED | `packages/projector/omp/substrate-skills.ts:207-239`. Predates this phase. |

### Data-Flow Trace (Level 4)

Not applicable to this phase: it changes no UI or rendered data. The replay results are data returned from the store and asserted by the tests above.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Memory same-key replay writes one row, returns original | `SUBSTRATE_TEST_PG_URL=postgres://postgres:postgres@127.0.0.1:55439/postgres bun test src/index-store.memory-exactly-once.test.ts` (temp PG 16.15) | 3 pass, 0 fail, 28 expects | ✓ PASS |
| 503 path for outage vs. policy | `bun test src/memory-outage-status.test.ts` | 3 pass, 0 fail, 10 expects | ✓ PASS |
| Approve replay → `exists`, one row, one event | `bun test src/skills-approve.test.ts -t "asking again"` | 1 pass, 0 fail | ✓ PASS |
| Propose replay → `existing`, no push/PR | `bun test src/skills/propose.test.ts -t "ledger idempotence"` | 25 pass, 0 fail | ✓ PASS |

Each command ran once, targeted to the named test(s). The temporary Postgres cluster was stopped and its data directory removed afterward. No `tsc`, lint, or formatter runs (union gate, orchestrator-owned).

### Probe Execution

No `scripts/*/tests/probe-*.sh` is declared for this phase. Skipped.

### Requirements Coverage

| Requirement | Source | Status | Evidence |
| ----------- | ------ | ------ | -------- |
| uplift-7 audit row: "With the substrate unavailable, a dependent client finishes degraded; queued writes apply exactly once" | ROADMAP Phase 36 | ✓ SATISFIED (as amended) | Criteria 1–4 above. |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| Prior verification record | old citation ranges | Stale line citations by code motion (`service.ts:2772-2788` → `:5091-5107`; `server.ts:587-599` → `:607-620`; `index-store.ts:1909` → `:2173`, `:2566` → `:2913`; `propose.ts:864/901` → `:902/939`; `propose.test.ts:501/517` → `:506/522`) | ℹ️ Info | Citations only; substance unchanged. Fixed in this refresh. Test-file lines (`memory-exactly-once.test.ts:96/133/115`, `skills-approve.test.ts:384`, `memory-outage-status.test.ts:18/34/45`) are still current. |
| `packages/cli/src/lessons.ts` | 760-761 | 503-carrying `denied` reply is reported as `denied`, not `unreachable` | ⚠️ Warning | The lessons CLI does not tell the caller the substrate is down. Criterion 4 accepts a recorded decision, so this is not a gap against the criteria. It is a known dependent-client bug, recorded in SUMMARY.md, and remains open per PLAN scope (explicitly not fixed here). |

### Human Verification Required

None. Nothing in the criteria requires a live operator action. The criterion 1 skills amendment was an owner decision recorded on 2026-10-21 and is applied as written.

### Gaps Summary

No gaps. All four success criteria are met on the codebase at HEAD `cafc58e6`, and each replay and 503 truth has a passing behavioural test that was run for this record.

Notes for the orchestrator:
- This refresh edited only `36-VERIFICATION.md` in `.planning/milestones/v1.8-phases/36-degraded-mode-exactly-once-replay/`. No product code touched. The earlier record at `.planning/milestones/v1.4-phases/36-degraded-mode-exactly-once/36-VERIFICATION.md` was not edited.
- The `bun test` run without `SUBSTRATE_TEST_PG_URL` skips the memory replay tests. They pass only with a real Postgres, so the memory half of criterion 1 was verified against a temporary PG 16.15 (`initdb` trust auth, port 55439) for this record; the cluster was stopped and `/tmp/pg36data` removed afterward.
- `bun test src/skills/propose.test.ts -t "ledger idempotence"` now reports **25 pass** (was 24): the `describe("proposeSkill ledger idempotence")` block gained one test. Still 0 fail; the acceptance threshold is met as a superset.
- Per PLAN scope, the known `lessons.ts` 503-reported-as-`denied` bug was left untouched as deferred debt.

---

_Verified: 2026-11-28_
_Verifier: Claude (gsd-executor, Phase 36 refresh)_

---
phase: 40-docs-memory
verified: 2026-11-28T00:00:00Z
status: human_needed
score: 2/3 must-haves verified (criteria 1 and 3 verified in-repo; criterion 2 operator-gated, not met)
covered_files: [".planning/milestones/v1.3.x-phases/40-docs-memory/40-PLAN.md", "docs/runbooks/memory-mcp-retirement.md", "packages/mcp-server/src/brief-recall-fanout.test.ts", "packages/mcp-server/src/brief-recall.test.ts", "packages/mcp-server/src/brief.ts", "packages/mcp-server/src/cache.ts", "packages/mcp-server/src/config.test.ts", "packages/mcp-server/src/config.ts", "packages/mcp-server/src/index.ts", "packages/mcp-server/src/memory-recall.ts", "packages/mcp-server/src/mental-model-refresh.test.ts", "packages/mcp-server/src/mental-model-refresh.ts", "packages/mcp-server/src/recall-snapshot.ts", "packages/mcp-server/src/service.ts"]
covered_digest: "none-computed-refresh-only"
behavior_unverified: 0
overrides_applied: 0
---

# Phase 40 (DOCS-MEMORY) Verification Report (refresh, 2026-11-28)

**Phase Goal:** Re-verify the one-memory-plane state in-repo (D-D1 bounded cached fan-out, D-D3 runbook-only retirement, narrowed D-D4 weekly refresh) without new product code.
**Verified:** 2026-11-28 (re-verification; prior report 2026-11-12 was human_needed; re-run against HEAD `cafc58e6` with fresh code evidence)
**Status:** human_needed
**Mode:** refresh — no product code changed by this verification.

## Goal Achievement

### Observable Truths

| #   | Truth (ROADMAP criterion, as amended) | Status | Evidence |
| --- | ------------------------------------- | ------ | -------- |
| 1   | D-D1: brief recall is a bounded, cached fan-out over the `sub-*` banks | ✓ VERIFIED (in-repo; no live effect) | `recall-snapshot.ts:46` `BRIEF_RECALL_CAP_MS = 3000`; `brief.ts:184` `boundedRecall`, called at `:315` with `capMs ?? BRIEF_RECALL_CAP_MS`; `memory-recall.ts:189` `recallAcrossBanks`, `:349` `fanOutBriefRecall`; `service.ts:2721` `recallFanout`, `:2793` `briefFanoutOf`, `:2811` recall wiring, `:2484` remaining-cap `capMs`; cache keyed on `gen:memory` / `gen:recall` (`cache.ts:84`, `:93`). Targeted tests pass (see Behavioral Spot-Checks). Live fan-out not run. |
| 2   | Claude Code `hindsight` MCP and Hermes supermemory retired once `sub-*` banks answer, restore routes recorded first | ✗ NOT MET (operator-gated) | Restore routes recorded in `docs/runbooks/memory-mcp-retirement.md` section 1. Status lines: restore routes recorded 2026-10-21; drill (section 2) OPERATOR-RUN, not run by this phase; retirement (section 3) NOT EXECUTED — steps 1–4 each marked NOT EXECUTED. Routed to human verification, not `passed`. |
| 3   | Weekly refresh of config-named mental models through the refresh endpoint, without `reflect` (owner-accepted narrower scope, 2026-10-22) | ✓ VERIFIED (in-repo; live pass not run) | `config.ts:2617` `loadMentalModelConfig`, wired at `:1289`; `mental-model-refresh.ts:23` `REFRESH_INTERVAL_MS` = 7 days; `:82-88` `start` sets an unref'd interval with no run at boot; `:91` `stop`; `:129` POST to `/v1/default/banks/{bank}/mental-models/{id}/refresh`; `index.ts:204` construction, `:210` start, `:231` stop on shutdown. No `reflect` call in the refresh path (grep for `reflect\(` returns no match in `mental-model-refresh.ts`, `memory-recall.ts`, `recall-snapshot.ts`, or the runbook). Targeted tests pass. Live refresh not run. |

**Score:** 2/3 truths verified (0 behavior-unverified)

**Stale line-number corrections vs the 2026-11-12 report:** `brief.ts` boundedRecall `:179` → `:184`, cap call `:310` → `:315`; `config.ts` `loadMentalModelConfig` `:2596` → `:2617`, wiring `:1299` → `:1289`; `index.ts` start `:209` → `:210`, stop `:230` → `:231`; `service.ts` `recallFanout` wiring `:2620` → `:2721`/`2811`, cap `:2484`. `memory-recall.ts:189` `recallAcrossBanks` / `:349` `fanOutBriefRecall` unchanged.

### Deferred Items

None. Criterion 2 is not addressed by a later phase; it is operator-gated within this phase.

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `packages/mcp-server/src/brief-recall-fanout.test.ts` | Fan-out cap, key, cache and forgotten-entry behaviour | ✓ VERIFIED | Exists; passes in the targeted run |
| `packages/mcp-server/src/mental-model-refresh.ts` | Weekly unref'd refresh | ✓ VERIFIED | Exists; constructed `index.ts:204`, started `:210`, stopped `:231` |
| `packages/mcp-server/src/config.ts` | `HINDSIGHT_MENTAL_MODELS` parser | ✓ VERIFIED | `loadMentalModelConfig` at `:2617`, wired at `:1289` |
| `docs/runbooks/memory-mcp-retirement.md` | Restore routes and drill steps; no retirement | ✓ VERIFIED | Exists; section 1 records restore routes; status lines say drill not run, retirement NOT EXECUTED |
| `packages/mcp-server/src/recall-snapshot.ts` | `BRIEF_RECALL_CAP_MS` 3000 ms | ✓ VERIFIED | `:46` |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| `service.ts` brief | `memory-recall.ts` fan-out | `recallFanout` → `fanOutBriefRecall` | ✓ WIRED | `service.ts:2721`, `:2739` |
| `brief.ts` | cap | `boundedRecall(..., BRIEF_RECALL_CAP_MS)` | ✓ WIRED | `brief.ts:315` |
| `index.ts` | mental-model refresh | `mentalModelRefresh.start()` / `.stop()` | ✓ WIRED | `index.ts:210`, `:231` |
| `config.ts` | refresh models | `mentalModels: loadMentalModelConfig(env)` | ✓ WIRED | `config.ts:1289` |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Fan-out, cap, cache, refresh and config tests | `bun test packages/mcp-server/src/brief-recall.test.ts packages/mcp-server/src/brief-recall-fanout.test.ts packages/mcp-server/src/mental-model-refresh.test.ts packages/mcp-server/src/config.test.ts` | 266 pass, 0 fail, 1437 expect() calls, 14.23 s | ✓ PASS |
| Typecheck | `bunx tsc --noEmit` | 2 errors, both in `packages/mcp-server/src/notion.test.ts` (lines 201, 212: `Property 'updatePage' does not exist on type 'NotionClient'`); no errors in any phase-40 covered file | ✗ FAIL (outside phase scope; both files show uncommitted working-tree modifications by other work, not by this verification — this verification changed no product code) |
| Full `bun test` suite | not run (targeted suites only) | - | ? SKIP |

### Probe Execution

No probes declared for this phase (no `scripts/*/tests/probe-*.sh` referenced in PLAN or SUMMARY). Skipped.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ---------- | ----------- | ------ | -------- |
| D-D1 | PLAN.md | Cross-surface brief recall, bounded and cached | ✓ SATISFIED (in-repo) | Truth 1; tests pass; live proof human |
| D-D3 | PLAN.md | One memory plane; retire duplicate MCPs with restore routes first | ✗ BLOCKED (operator-gated) | Truth 2; runbook only, nothing retired |
| D-D4 | PLAN.md | Weekly refresh of named mental models | ✓ SATISFIED (in-repo, narrowed scope) | Truth 3; tests pass; live proof human |

No orphaned requirements: D-D1, D-D3 and D-D4 are all claimed by PLAN.md.

### Anti-Patterns Found

None in the covered files. Grep for `TBD|FIXME|XXX` across `mental-model-refresh.ts`, `memory-recall.ts`, `recall-snapshot.ts` and the runbook returned no matches; grep for `reflect\(` returned no match in the refresh path. No stub returns in the covered modules.

### Human Verification Required

### 1. Live brief recall fan-out under `enforce`
**Test:** On the VPS, operator sets `SUBSTRATE_BRIEF_RECALL=enforce` and `HINDSIGHT_BANKS` to the `sub-*` names, restarts, then requests a brief for a repo with memory.
**Expected:** Brief contains a recall section drawn from more than one bank; recall never holds the brief past 3000 ms.
**Why human:** Needs live Hindsight and operator-set env. Not run. No env was set and no live system contacted in this check (all three operator env names confirmed unset in this shell).

### 2. Mental-model refresh against Hindsight
**Test:** Operator sets `HINDSIGHT_MENTAL_MODELS` (names and counts only; never print the key). After the first scheduled pass, seven days after start, check the ledger.
**Expected:** One `memory.mental_model.refresh` note per named model with an accepted or failed outcome.
**Why human:** Live endpoint and a seven-day timer. No refresh was run here.

### 3. Criterion 2: restore drill and retirement approval
**Test:** Operator runs the restore drill in runbook section 2, confirms every `sub-*` bank answers, and approves retirement; then executes section 3.
**Expected:** Both restore routes proven restorable; the Claude Code `hindsight` MCP and supermemory entries removed only after approval.
**Why human:** Operator-gated. Criterion 2 is not met in the repository and must not be reported as passed.

### 4. Criterion 3 scope acceptance on record
**Test:** Owner confirms the narrowed criterion 3 wording stands as the accepted scope.
**Expected:** Owner acknowledgement on record (2026-10-22 per the prior report).
**Why human:** Scope acceptance is an owner decision.

### Gaps Summary

No must-have is FAILED against the amended ROADMAP wording. Criteria 1 and 3 are verified in-repo by code inspection and passing targeted tests. Criterion 2 is not met as written: retirement has not been executed, and its drill and approval are operator-gated. Operator-gated items route to `human_needed`, not `passed`. The `tsc` failure is outside this phase's covered files (`notion.test.ts` only) and does not change the criterion verdicts, but it is recorded here verbatim rather than treated as a pass.

Status is `human_needed` because human items exist (items 1 to 4). It is not `gaps_found` because no must-have is FAILED against the amended criteria. Criterion 2 remains an open item and the phase must not be closed as `passed`.

---

_Verified: 2026-11-28_
_Verifier: execute-23 (refresh re-verification, HEAD `cafc58e6`)_

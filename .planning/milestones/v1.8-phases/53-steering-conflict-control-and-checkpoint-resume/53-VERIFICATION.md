---
phase: 53-steering-conflict-control-and-checkpoint-resume
verified: 2026-11-28T00:00:00Z
status: passed
score: 4/4 must-haves verified
covered_files: ["packages/mcp-server/src/planning/steering.ts", "packages/mcp-server/src/planning/steering.test.ts", "packages/mcp-server/src/planning/steering-store.ts", "packages/mcp-server/src/planning/steering-store.test.ts", "packages/mcp-server/src/planning/steering-durable.test.ts", "packages/mcp-server/src/planning/conflicts.ts", "packages/mcp-server/src/planning/conflicts.test.ts", "packages/mcp-server/src/planning/observer.ts", "packages/mcp-server/src/planning/observer.test.ts", "packages/mcp-server/src/planning/report.ts", "packages/mcp-server/src/planning/checkpoint.ts", "packages/mcp-server/src/planning/checkpoint.test.ts", "packages/mcp-server/src/planning/checkpoint-store.ts", "packages/mcp-server/src/planning/checkpoint-store.test.ts", ".planning/milestones/v1.5-phases/53-steering-conflict-control/PLAN.md", ".planning/milestones/v1.5-phases/53-steering-conflict-control/SUMMARY.md"]
covered_digest: "v3:sha256:fc9119113ad15bab2b8d49052f12bb5c95e4129b946dd71b127072fa65868965"
behavior_unverified: 0
overrides_applied: 0
---

# Phase 53: Steering, conflict control and checkpoint/resume Verification Report

**Phase Goal:** Human-authorized steering directives are queued, acknowledged and audited in TimescaleDB before any file change; conflicts between sessions on the same parsed phase or plan id emit events and never auto-resolve; checkpoints at plan-step boundaries resume without duplicate completion.
**Verified:** 2026-11-28 at HEAD `cafc58e6` (refresh of the 2026-11-18 verification at `357d6b15`)
**Status:** passed
**Re-verification:** Yes — second refresh against the current tree. The phase was built and archived under milestone v1.5 (`.planning/milestones/v1.5-phases/53-steering-conflict-control/`), which carries its own prior `VERIFICATION.md` (status passed, against main at 31a9bb36). The 2026-11-18 record re-checked the four ROADMAP success criteria at HEAD `357d6b15`; this record re-checks them again at HEAD `cafc58e6`.

## Method

- Read the ROADMAP success criteria via `gsd-tools query roadmap.get-phase 53` (the roadmap contract). No PLAN frontmatter `must_haves` exist for this phase, so the four success criteria are the must-haves.
- Read the implementation at HEAD for each criterion: `packages/mcp-server/src/planning/{steering,conflicts,observer,report,checkpoint,checkpoint-store}.ts`.
- Ran one targeted test selection per criterion (not the full suite):
  - `bun test src/planning/checkpoint-store.test.ts src/planning/checkpoint.test.ts`: 18 pass, 0 fail.
  - `bun test src/planning/steering.test.ts -t "audit"`: 5 pass, 0 fail (was 6; one audit test removed in the post-reconcile steering alignment, commit `46177544`; all remaining audit tests pass).
  - `bun test src/planning/conflicts.test.ts src/planning/observer.test.ts -t "conflict|watcher gap|truncated scan|complete scan clears|failed scan"`: 50 pass, 0 fail.
- The SUMMARY.md in the archived phase directory was not treated as evidence.
- Gates (tsc, Biome, full suite, Python suites) were not run.

## Goal Achievement

### Observable Truths

| #   | Truth (ROADMAP success criterion)   | Status     | Evidence       |
| --- | ----------------------------------- | ---------- | -------------- |
| 1   | A directive is queued, then acknowledged, then audited; when the audit write cannot be made, the directive is held and no file changes. | ✓ VERIFIED | Audit happens before the in-memory record takes effect. In `doEnqueue`, `this.audit({event:"queued",...})` runs at `steering.ts:440`, and the record is set only after the `if (!audited.ok) return audited;` guard (`steering.ts:441`), with `records.set` at `steering.ts:445`. In `doAcknowledge`, `this.audit({event:"acknowledged",...})` runs at `steering.ts:470`, and `records.set` follows at `steering.ts:489`, after the `if (!audited.ok) return audited;` guard (`steering.ts:479`). `audit()` retries up to `STEERING_AUDIT_ATTEMPTS = 2` (`steering.ts:38`) and returns `audit-unavailable` on failure. On failure the record is not stored, or an acknowledgement stays queued and retryable. `steering.ts` has no filesystem access, so the inbox itself writes no files. Targeted run 2026-11-28 at `cafc58e6`: `steering.test.ts -t audit` 5 pass / 0 fail, including "a queue that cannot be audited stores nothing and returns a typed error" (`steering.test.ts:97`) and "an acknowledgement that cannot be audited holds the directive queued and leaves it retryable" (`steering.test.ts:123`). The durable audit table `planning_steering_audit` is in `index-store.ts:652`, and its migration is opt-in and off by default. |
| 2   | Two sessions touching the same parsed phase or plan id emit a conflict event, and neither side resolves it automatically. | ✓ VERIFIED | `detectConflicts` is at `conflicts.ts:95`. Its header states "Nothing is auto-resolved. Each conflict is `status: "open"`; the detector reports it and stops" (`conflicts.ts:14`). Phase-key and plan-key tests are `conflicts.test.ts:55` ("two sessions that touched one phase emit one open phase event...") and `conflicts.test.ts:164` ("two sessions that touched a shared plan id under different phases emit one open plan event"). The observer calls the detector at `observer.ts:1050` and announces through the ledger. Targeted run 2026-11-28: conflict selection 50 pass / 0 fail. Residuals are listed below. |
| 3   | A watcher gap marks the session view unknown until a full rescan. | ✓ VERIFIED | `observeScan` in `report.ts:31-35` sets `nextGap` from a truncated index (`scan-truncated`) or unlisted directories (`scan-unlisted`); a failed scan keeps the gap it had (`report.ts:31`). While a gap is held, the report is `unknownReport(...)`. Only a complete scan clears it (`gap: null`, with `completeReport`). The observer keeps the gap process-locally (`observer.ts:227-228`, initial `gap: null` at `observer.ts:281`; `stampReport` moves it at `observer.ts:711-715`, called at `observer.ts:582`). Behavioural tests: "a truncated scan opens the watcher gap: its heartbeat is unknown, and the read shows the same" (`observer.test.ts:968`), "a later complete scan clears the gap and returns the checkout to known" (`observer.test.ts:979`), and "a session whose report is in a watcher gap takes no part in conflict detection until its report is complete again" (`observer.test.ts:994`). Targeted run 2026-11-28 passed. The gap is scan-based, not a filesystem watch, so a change between scans is seen only at the next scan. This is the designed behaviour. |
| 4   | Kill-and-restart at a plan-step boundary yields exactly one completion record, keyed by phase id, plan step and file hash. | ✓ VERIFIED | The key is `completionKey = sha256(phase, step, fileHash)` joined with newlines (`checkpoint.ts:39`, with the test at `checkpoint.test.ts:28`). `recordCompletion` (`checkpoint.ts:71`) writes through `putIfAbsent` (`checkpoint.ts:74`). A repeat returns `exists` (`checkpoint.test.ts:41`). `DurableCompletionStore` (`checkpoint-store.ts:69-76`) writes the whole file through a temp file, fsync, rename, then directory fsync (`replaceFile` at `checkpoint-store.ts:113`). A new open rereads the file. Restart proof: "record, reopen the same directory, record the same key again: exactly one record is stored" (`checkpoint-store.test.ts:34`), which asserts one line in `completions.jsonl`. Resume: `planResume` skips completed keys and flags changed file hashes. Targeted run 2026-11-28: 18/18 pass across the checkpoint and checkpoint-store tests. This proof is reopen-level, not OS-kill (see residuals). |

**Score:** 4/4 truths verified (0 present-behaviour-unverified)

### Deferred Items

None. The ROADMAP marks live delivery into sessions and migration 33 as outside this phase. They are recorded as residuals below, not as deferred gaps.

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `packages/mcp-server/src/planning/steering.ts` | Audit-before-effect steering inbox | ✓ VERIFIED | Exists; audit precedes record storage; bounded retry. |
| `packages/mcp-server/src/planning/steering-store.ts` | Durable audit sink and restore | ✓ VERIFIED | Exists; `service.ts:3767-3776` (`startSteering`, via `restoreSteeringInboxPaged` imported at `service.ts:225`) restores the inbox from `planning_steering_audit`. |
| `packages/mcp-server/src/planning/conflicts.ts` | Pure conflict detector, open-only | ✓ VERIFIED | Exists; `detectConflicts` at line 95; gate at line 116. |
| `packages/mcp-server/src/planning/observer.ts` | Observer applying watcher-gap rule and announcing conflicts | ✓ VERIFIED | Exists; gap state at lines 227-228 and 281, `stampReport` at 711-715 (called at 582); detector call at line 1050. |
| `packages/mcp-server/src/planning/report.ts` | Scan to report, gap rules | ✓ VERIFIED | Exists; `observeScan` lines 31-35. |
| `packages/mcp-server/src/planning/checkpoint.ts` | Completion key, idempotent record, pure resume | ✓ VERIFIED | Exists; key, `recordCompletion` and `planResume` present. |
| `packages/mcp-server/src/planning/checkpoint-store.ts` | Durable store, atomic rewrite, reopen | ✓ VERIFIED | Exists; `DurableCompletionStore.open` at line 63. |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| `steering.ts` (`doEnqueue`/`doAcknowledge`) | `SteeringAuditSink.append` | `this.audit(...)` before `records.set` | ✓ WIRED | `steering.ts:440` audit / `:441` guard / `:445` set; `:470` audit / `:479` guard / `:489` set. |
| `service.ts` | `SteeringInbox` restore | `restoreSteeringInboxPaged` in `startSteering` | ✓ WIRED | `service.ts:225` (import), `:3767` (`startSteering`), `:3776` (restore call). |
| `observer.ts` | `detectConflicts` | direct call in the conflict pass | ✓ WIRED | `observer.ts:61` (import), `:1050` (call). |
| `observer.ts` | `observeScan` (gap rule) | `stampReport` | ✓ WIRED | `observer.ts:711` (`stampReport`), `:582` (call site), `:715` (gap move). |
| `service.ts` | `completionStoreView` | `PlanningReader` `checkpoints` dependency | ✓ WIRED | `service.ts:222` (import), `:1930` (`PlanningReader` wiring). This only reports whether checkpoints are durable. It does not call the store. |
| Plan-step executor | `recordCompletion` / `planResume` / `DurableCompletionStore.open` | none in production code | ✗ NOT_WIRED (out of repo) | Only tests and the module itself reference these. The archived record states the plan-step executor is outside this repo. The roadmap's target files are the modules, so this is recorded as a residual, not a gap. |

### Data-Flow Trace (Level 4)

Not applicable. The phase delivers library and inbox logic, not rendered UI. The data path for the steering queue is `enqueue` to `audit` to `records`, and the conflict path is `classifySessions` to `detectConflicts` to ledger event, both exercised by the targeted tests above.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Directive held when audit fails; audit before effect | `bun test src/planning/steering.test.ts -t "audit"` | 5 pass, 0 fail | ✓ PASS |
| Completion key, idempotent record, reopen yields one record, resume | `bun test src/planning/checkpoint-store.test.ts src/planning/checkpoint.test.ts` | 18 pass, 0 fail | ✓ PASS |
| Conflict events and watcher gap open/clear | `bun test src/planning/conflicts.test.ts src/planning/observer.test.ts -t "conflict\|watcher gap\|truncated scan\|complete scan clears\|failed scan"` | 50 pass, 0 fail | ✓ PASS |

### Probe Execution

No `scripts/*/tests/probe-*.sh` is declared or implied for this phase. Skipped.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ----------- | ----------- | ------ | -------- |
| SOTA-09 | archived PLAN.md (v1.5) | Steering, conflict control and checkpoint/resume (per ROADMAP "Requirements: [SOTA-09]") | ✓ SATISFIED | The four success criteria above are each evidenced. SOTA-09 does not appear in `.planning/REQUIREMENTS.md`, so the mapping rests on the ROADMAP requirement tag alone. |

### Anti-Patterns Found

Scoped to the phase's implementation files. A grep of the non-test implementation files for TBD, FIXME, XXX, TODO, HACK and PLACEHOLDER found no matches. No placeholder return values were seen in the inspected sections.

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| `packages/mcp-server/src/planning/conflicts.ts` | 116 | `gateConflictSensitiveWrite` has no production caller | ℹ️ Info | Carried residual. SC3 needs only the unknown view, so this does not block. The first conflict-sensitive write added later must call the gate. |
| `packages/mcp-server/src/planning/checkpoint.ts` / `checkpoint-store.ts` | n/a | `recordCompletion`, `planResume`, `DurableCompletionStore.open` have no production caller | ℹ️ Info | Carried residual. See residuals below. |

### Human Verification Required

None required for the four criteria. The live items are operator decisions and are listed as residuals, not as required checks.

### Gaps Summary

No blocking gaps. All four ROADMAP success criteria are evidenced in the current tree by code and by targeted tests that passed at HEAD `cafc58e6` (2026-11-28 refresh; prior pins `357d6b15` on 2026-11-18 and `31a9bb36` in the archived v1.5 record).

### Residuals (non-blocking, recorded for the reader)

1. **Migration 33 is opt-in and NOT applied.** The `planning_steering_audit` table is defined in `index-store.ts:652` and gated by `SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE` (default off; `flag-registry.ts:543`, `config.ts:766`). Applying it to a live database is an operator decision. Matches the ROADMAP status line.
2. **Live delivery into running sessions is NOT built by this phase.** Matches the ROADMAP status line.
3. **SC4 is proven at reopen level, not by a process kill.** No test kills a process mid-write. Atomicity rests on the temp-file, fsync and rename sequence in `checkpoint-store.ts`, and on the reopen test. Cross-process locking is not taken, per the module header.
4. **The plan-step executor is outside this repo.** `recordCompletion`, `planResume` and `DurableCompletionStore.open` have no production caller in `packages/mcp-server/src`. An end-to-end kill-and-restart across a real plan-step boundary cannot be observed here. This would need a live executor run, which is a human/operator check.
5. **SC2 default-mode limit (carried from the v1.5 record, not re-run).** With `SUBSTRATE_EVENT_IDEMPOTENCY` off (the default, `config.ts:746`), the smallest session of a conflict alone announces it. The deduplicating-ledger path removes this limit.
6. **`gateConflictSensitiveWrite` has no production caller.** Its only callers are in `conflicts.test.ts`.
7. **Phase-directory discrepancy (resolved).** ROADMAP says "PLAN.md and SUMMARY.md exist in the phase directory". They live in the archived `.planning/milestones/v1.5-phases/53-steering-conflict-control/` directory. The 2026-11-18 record was written to `.planning/phases/53-steering-conflict-control-and-checkpoint-resume/`; this refresh lives alongside its PLAN in `.planning/milestones/v1.8-phases/53-steering-conflict-control-and-checkpoint-resume/`, which the v1.8 phase tooling reports as the expected directory.

### Scope of this record

This record verifies phase 53 against its ROADMAP success criteria. It does not run the live stack, does not run the full test suite or gates, and does not change code.

---

_Verified: 2026-11-28 (refresh of 2026-11-18 verification; HEAD `cafc58e6`)_
_Verifier: Claude (gsd-verifier, autonomous refresh run)_

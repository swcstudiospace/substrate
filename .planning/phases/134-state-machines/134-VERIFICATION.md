---
phase: 134-state-machines
verified: 2026-12-24T00:00:00Z
status: human_needed
score: 3/10 must-haves verified
behavior_unverified: 0
overrides_applied: 2
overrides:
  - must_have: "XFD-51: XState appears in no server package dependency graph"
    reason: "The owner answered xstate: vendor. ADR 0028 narrows ADR 0025: the vendored packages/continuum-kernel is the only XState home; packages/mcp-server imports no xstate (fitness rule R4)."
    accepted_by: "owner (HITL 2026-12-23)"
    accepted_at: "2026-12-23T00:00:00Z"
  - must_have: "XFD-58: an xstate import outside the UI package fails fitness checks"
    reason: "Same decision: R4 allows packages/ui and packages/continuum-kernel only."
    accepted_by: "owner (HITL 2026-12-23)"
    accepted_at: "2026-12-23T00:00:00Z"
human_verification:
  - test: "XFD-52..57 and XFD-59: decide whether an ops UI package will be built"
    expected: "A UI package is planned, or the items are closed as won't-do"
    why_human: "Product decision; these features need a UI that does not exist"
---

# Phase 134: State machines (XFD-51..60) Verification Report

**Status:** gaps_found. Initial verification (no earlier VERIFICATION.md).

Paths are relative to the repo root. No tests were run: the orchestrator runs the gates. Test evidence comes from reading test source.

**UI absence:** `packages/` holds no `ui` package and no `.tsx`, `.jsx` or `.html` file. There are no `apps/` or `services/` directories. The only XState machines are in `packages/continuum-kernel/src/` (`phase-state.machine.ts`, `dispatch.machine.ts`), used on the server side, not by a UI.

## Features

| Feature | Verdict | Evidence |
|---|---|---|
| XFD-51 ADR; core FSM stays F22 | **gap** | ADR `docs/adr/0025-core-fsm-stays-f22-xstate-ui-only.md` exists. F22 holds: `packages/mcp-server/src/fsm-contract-gate.ts:88-89,123-129`, asserted by `fsm-contract-gate.test.ts:30-31,53-57`. The dependency-graph clause fails: `packages/mcp-server/package.json:8` -> `packages/continuum-kernel/package.json:12`. `SUBSTRATE_GPC` (default off, `flag-registry.ts:337`) can add a kernel check on stored loop transitions in enforce mode. |
| XFD-52 loop-run UI machine | parked | No UI package. SUMMARY.md:25; audit line 222. The kernel machines are not this UI machine. |
| XFD-53 plane-status UI machine | parked | No UI. `fabric/types.ts:53` has four states; `unknown` is a row-level widening (`fabric/status.ts:250,295,325`), as ADR 0025 records. |
| XFD-54 F22 to XState codegen (test-only) | parked | No codegen found. Still rejected under XFD-60 (no UI consumer). The park reason's "would add an xstate dependency" premise is now moot. ADR 0028 line 23 says the kernel is the only statechart. |
| XFD-55 graph snapshots diff-gated | parked | No snapshot test found in the kernel. Rejected under XFD-60, but the stated reason "no machines to snapshot" (SUMMARY.md:28) is false. See human verification. |
| XFD-56 actor lifecycle bound to components | parked | No components. A server actor now exists (`driver.ts:21`), so "no actors exist" is stale, but there is no component lifetime to bind to. |
| XFD-57 aria-live announcements | parked | No rendered UI. |
| XFD-58 pin, budget, import ban | **gap** (ban half); budget half parked | R4 covers other packages: `scripts/architecture-fitness.test.ts:1115-1119` (real-tree imports), `1191-1197` (real-tree manifests), `1122-1188` and `1200-1253` (planted violations). It exempts the continuum kernel (`226-228`, `1099-1113`). No UI bundle exists to budget. |
| XFD-59 UI replay from server seq | parked | No client. |
| XFD-60 exit criteria | satisfied | Decision record with a dated verdict (SUMMARY.md, "XFD-60 exit-criteria verdict"; ADR 0025 decision 3). The catalogue proof is a checklist item, not a test. No UI surface consumes a machine, so the rejection stands. Its "no xstate dependency exists" wording is stale (tracked under the XFD-58 gap). |

**Score:** 1/10 satisfied, 2 gaps, 7 parked.

**Tests behind the satisfied feature:** none; XFD-60 is a record. `fsm-contract-gate.test.ts` and `architecture-fitness.test.ts` prove the passing parts of XFD-51 and XFD-58.

## Wiring

| From | To | Status |
|---|---|---|
| `packages/mcp-server/src/gpc/machine.ts:218` | `createPhaseNode` (`continuum-kernel/src/driver.ts:20`) | WIRED: server code reaches XState |
| R4 real-tree tests | all sources and manifests | WIRED, with the kernel exemption |

## Gaps summary (both closed by the overrides recorded in the frontmatter)

Both gaps have one root cause: ADR 0028 (Graph Phase Continuum) put XState behind a server package after phase 134 recorded its "UI-only, no dependency anywhere" position. The narrowing is deliberate, so removing the kernel is not the obvious fix. The owner needs to accept an override, and the stale records need correcting.

To accept the deviation, add to the frontmatter:

```yaml
overrides:
  - must_have: "XFD-51: XState appears in no server package dependency graph"
    reason: "ADR 0028: the vendored continuum kernel is the single XState home reached by the server"
    accepted_by: "{name}"
    accepted_at: "{ISO timestamp}"
  - must_have: "XFD-58: any xstate import outside the UI package fails fitness checks"
    reason: "ADR 0028: R4 exempts packages/continuum-kernel only"
    accepted_by: "{name}"
    accepted_at: "{ISO timestamp}"
```

A full read of ADR 0028 was refused, so only lines returned by searches were used. `covered_files` and `covered_digest` are omitted because `gsd-tools` is refused on this host.


_Verifier: Claude (gsd-verifier)_

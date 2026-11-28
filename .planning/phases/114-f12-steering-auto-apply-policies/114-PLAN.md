# Phase 114: F12 Steering Auto-Apply Policies — Plan

**Goal:** Move consented sessions from propose-only to gated auto-apply: allowlisted TODO mutations with size limits, per-application audit with one-step revert, kill-switch halting auto-apply instantly, no self-trigger loops.

**Default:** propose-only. Auto-apply is explicit per-session opt-in recorded with session identity. Cross-session auto-steering stays out of scope (deferred).

**Tracer-first:** Task 1 lands the thinnest consent → gate → apply → audit/revert path end-to-end behind the kill-switch, all on fakes. Tasks 2–3 harden gates and safety. No task touches live sessions, real timers, or network.

**Reusable assets (Phase 104 / F5):** `packages/mcp-server/src/planning/steering.ts` (allowlist, rate-limit token bucket, audit-before-effect), `steering-delivery.ts` (audited acknowledge path), `session-state.ts` (`SessionStatePort`), `steering-waiters.ts` (timers — tests inject their own).

**Patterns:** single operator per session; fail-closed on validation; audit everything.

---

## Task 1 — Tracer: consent-gated auto-apply with audit + revert (fake-only)

**Files:**
- NEW `packages/mcp-server/src/planning/steering-auto-apply.ts` — `AutoApplyPolicy` (consent record `{ sessionId, principalId, optedInAt }`), `decide()` (default refuse unless opted-in + kill-switch off), `apply()` (audit-before-effect, returns revert handle).
- NEW `packages/mcp-server/src/planning/steering-auto-apply.test.ts` — fake-only harness: fake `SessionStatePort` (in-memory), fake audit log (array), fake clock. No live authority, no real timers.

**Steps:**
1. Define consent record + `optIn(sessionId, principalId)` / `optOut(sessionId)`; `decide()` returns `refused(propose-only)` unless opted-in.
2. Wire kill-switch check first in `decide()` (reuse fail-closed shape from `steering.ts`); when on, everything refuses — even opted-in sessions.
3. Implement `apply()` tracer path: validate → audit-before-effect (append `applied` record) → mutate fake state → return one-step `revert()` that restores prior state and appends `reverted` record.
4. Tests: propose-only default refuses; opt-in allows; kill-switch refuses opted-in; apply→audit→revert round-trips on the fake; no live imports in the test file.

**Acceptance:** `steering-auto-apply.test.ts` green; tracer proves consent → apply → audit → revert on fakes only.

## Task 2 — Gates: allowlisted TODO ops, size limits, injection validation, rate limit

**Files:**
- EDIT `packages/mcp-server/src/planning/steering-auto-apply.ts` — `ALLOWED_OPS` (TODO mutations only, e.g. `todo.add` / `todo.complete` / `todo.reorder`; everything else refused), `MAX_PAYLOAD_BYTES`, injection-validation reject (directive text that looks like an instruction override to the steering pipeline), per-session token bucket (reuse shape from `steering.ts`, injected clock).
- EDIT `packages/mcp-server/src/planning/steering-auto-apply.test.ts` — gate cases on the same fakes.

**Steps:**
1. Add op allowlist; non-TODO ops fail with `op-not-allowed` and are never audited as applied (audit the refusal only).
2. Add payload size limit; oversize fails with `payload-too-large` before any state touch.
3. Add instruction-injection validation (fail-closed; on match fail with `injection-suspect`); keep the matcher small and explicit — no heuristic engine.
4. Add per-session rate limit via injected clock/token bucket; over-limit fails with `rate-limited` + `retryAfterMs`.
5. Tests per gate: each refusal leaves fake state untouched and appends exactly one refusal audit record.

**Acceptance:** all four gates refuse fail-closed on fakes; applied path still only reachable when consent + kill-switch-off + all gates pass.

## Task 3 — Safety: kill-switch immediacy + loop guard

**Files:**
- EDIT `packages/mcp-server/src/planning/steering-auto-apply.ts` — `setKillSwitch(on)` synchronous flag read on every `decide()`/`apply()` (no caching, no debounce); `isLoopProduct(output)` guard blocking steering output that would re-trigger steering (e.g. output containing a steering directive envelope / self-referential queue key).
- EDIT `packages/mcp-server/src/planning/steering-auto-apply.test.ts` — immediacy + loop cases.

**Steps:**
1. Make kill-switch a synchronous in-memory flag checked at the top of both `decide()` and in-flight `apply()` (apply re-checks immediately before mutation so a mid-flight flip aborts).
2. Implement loop guard: if the proposed steering output would itself enqueue steering (envelope marker / same queue key / directive- shaped payload), refuse with `loop-suspect` and audit the refusal.
3. Tests: flip kill-switch mid-sequence → next apply aborts with zero state change; loop-shaped output refused even for opted-in session under limits.

**Acceptance:** kill-switch stops auto-apply within the same tick (no drain, no debounce); loop guard blocks self-trigger output; both audited.

---

## Verification harness (fake-only, no gates/formatters)

- Run ONLY: `steering-auto-apply.test.ts` (vitest) with fake state port + fake audit + fake clock.
- MUST NOT: start live sessions, use real timers/network, touch DragonflyDB/TimescaleDB, or run repo-wide suites.
- Each test asserts: refusal leaves state untouched + appends exactly one audit record; apply appends `applied`; revert restores state + appends `reverted`.

## SUMMARY spec (what SUMMARY.md must record)

- Consent model: propose-only default; per-session opt-in record shape (`sessionId`, `principalId`, `optedInAt`).
- Gate table: op allowlist, size limit value, injection rule, rate-limit parameters — with refusal codes (`op-not-allowed`, `payload-too-large`, `injection-suspect`, `rate-limited`, `loop-suspect`, propose-only refusal).
- Kill-switch semantics: synchronous flag, checked at `decide()` and re-checked pre-mutation; mid-flight flip aborts with no state change.
- Revert semantics: one-step, restores prior state, audited as `reverted`.
- Explicit non-goals kept: no cross-session/ambient auto-apply; no live-session wiring (left for consumers of F5).

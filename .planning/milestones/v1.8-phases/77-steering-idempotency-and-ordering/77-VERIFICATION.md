---
phase: 77-steering-idempotency-and-ordering
verified: 2026-11-23T08:45:00Z
status: human_needed
score: 5/8 must-haves verified
covered_files:
  - ".planning/milestones/v1.8-phases/77-steering-idempotency-and-ordering/77-01-PLAN.md"
  - ".planning/milestones/v1.8-phases/77-steering-idempotency-and-ordering/77-01-SUMMARY.md"
  - "docs/config-reference.md"
  - "docs/live-steering.md"
  - "docs/runbooks/rollback-compat.md"
  - "packages/mcp-server/src/config.ts"
  - "packages/mcp-server/src/flag-registry.ts"
  - "packages/mcp-server/src/index-store.migrate-contract.test.ts"
  - "packages/mcp-server/src/index-store.migrate-harness.test.ts"
  - "packages/mcp-server/src/index-store.migrations.digests.json"
  - "packages/mcp-server/src/index-store.ts"
  - "packages/mcp-server/src/live-session-restart.pg.test.ts"
  - "packages/mcp-server/src/mcp.ts"
  - "packages/mcp-server/src/planning/steering-durable.test.ts"
  - "packages/mcp-server/src/planning/steering-idempotency.pg.test.ts"
  - "packages/mcp-server/src/planning/steering-idempotency.test.ts"
  - "packages/mcp-server/src/planning/steering-idempotency.ts"
  - "packages/mcp-server/src/planning/steering-rest.test.ts"
  - "packages/mcp-server/src/planning/steering-rest.ts"
  - "packages/mcp-server/src/planning/steering-store.test.ts"
  - "packages/mcp-server/src/planning/steering-store.ts"
  - "packages/mcp-server/src/planning/steering-tools.test.ts"
  - "packages/mcp-server/src/planning/steering-tools.ts"
  - "packages/mcp-server/src/planning/steering-waiters.test.ts"
  - "packages/mcp-server/src/planning/steering-waiters.ts"
  - "packages/mcp-server/src/planning/steering.test.ts"
  - "packages/mcp-server/src/planning/steering.ts"
  - "packages/mcp-server/src/server.steering.test.ts"
  - "packages/mcp-server/src/server.ts"
  - "packages/mcp-server/src/service.ts"
covered_digest: "v3:sha256:3da5abeee0ff2104b9526756663cc519f1c6f9740bc87bdbd62bc8f994dc1be4"
behavior_unverified: 3
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: 5/8
  previous_verified: 2026-11-19T00:00:00Z
  previous_commit: ee998735dce82872df0302501e8b0a49c9914648
  current_commit: 658c3463ae6c0d79858966292d9efbe3c757222e
  gaps_closed:
    - "D-1: concurrent keyed loser consuming a sequence number is closed by design — inbox duplicate check (steering.ts:426) runs before sequence allocation (:439), and concurrent identical keyed retries are serialized by the per-key lane (steering-idempotency.ts serialize)"
    - "Old replay/sequence tables (planning_steering_replay, planning_steering_sequence) are gone; durable replay now answers from the audit row under migration 44 partial unique key — no dangling store references"
  gaps_remaining:
    - "T5: durable replay and sequence through Postgres: PG test skipped, no Postgres in this environment (SUBSTRATE_TEST_PG_URL unset)"
    - "T6: audit-plus-claim atomicity through Postgres: unexecuted"
    - "T7 (W2): cross-process single winner through Postgres: unexecuted"
    - "Migrations 44-45 rehearsal: forward/rollback on a restored dump not run (operator-gated)"
    - "HARD-H1 ownership: REQUIREMENTS.md maps HARD-H1 to phase 77; PLAN 77-01 has no requirements field"
  regressions: []
behavior_unverified_items:
  - truth: "Keyed replay records and the per-session sequence counter survive a restart through the Postgres steering audit row (migration 44 delivery_sequence + idempotency columns, savedKeyedQueue)"
    test: "Set SUBSTRATE_TEST_PG_URL, migrate with steering-audit on, then run steering-idempotency.pg.test.ts once. Also queue a keyed command through one process, restart, repeat the key, then queue a distinct command."
    expected: "The saved replay is returned exactly by the second instance with no second queued row. The distinct command takes the next number."
    why_human: "steering-idempotency.pg.test.ts is describe.skip without SUBSTRATE_TEST_PG_URL, and no Postgres is available here. Migration 44 and the store's savedKeyedQueue have never executed."
  - truth: "A lost or refused audit reply cannot double-apply a keyed command: the audit row and the durable key commit together"
    test: "On Postgres, force an audit insert to fail inside a keyed queue, then retry the same key. Separately, lose the reply after commit and retry."
    expected: "A refused audit leaves no queued row and no durable key, and the retry queues once. A reply lost after commit replays on retry and is never queued twice."
    why_human: "Atomicity rests on the audit insert carrying the idempotency payload inside the inbox enqueue transaction (steering.ts doEnqueue, steering-store.ts). In-process tests use a memory store with no transaction to roll back. The PG path is skipped here."
  - truth: "Two processes that accept the same keyed command concurrently queue exactly one directive, and both get its reply"
    test: "Run steering-idempotency.pg.test.ts against Postgres with two instances racing one key."
    expected: "One queued audit row for the session. One caller queues fresh, the other replays, with the same directive id and sequence."
    why_human: "In-process concurrency is serialized by the per-key lane; the cross-process single winner rests on the partial unique index (transition, idempotency_surface, idempotency_key) which only the database can exercise. The PG test is skipped here."
coincidental_reliance_items: []
human_verification:
  - test: "Run steering-idempotency.pg.test.ts against a migrated Postgres database with SUBSTRATE_TEST_PG_URL set."
    expected: "All cases pass, including keyed queue and keyed acknowledgement replay after restart and delivery-sequence continuity (steering-idempotency.pg.test.ts:166,184,208,223,254)."
    why_human: "No Postgres in this environment. Covers T5, T6 and T7."
  - test: "Apply migrations 44 (planning_steering_audit_delivery) and 45 (planning_steering_movements) under the steering-audit opt-in on a restored dump, then roll them back, following docs/runbooks/rollback-compat.md."
    expected: "Forward and reverse both succeed; the digests in index-store.migrations.digests.json match; the four columns plus partial unique index (44) and the movements table (45) are present forward and the reverse drops them."
    why_human: "Needs a production-like database. Operator-gated per 77-UAT.md UAT-77-1."
  - test: "Owner decisions: (a) HARD-H1 ownership: add requirements: [HARD-H1] to 77-01-PLAN.md or re-map it; (b) UAT-77-3: confirm a replayed keyed command writing one access-audit row is acceptable under criterion 1 (no steering or session transition); (c) docs drift: docs/live-steering.md names migration 43 for the steering store and docs/runbooks/rollback-compat.md names step 45 for planning_steering_audit_delivery, while the code is step 44 — fix or accept."
    expected: "A decision recorded in 77-01-PLAN.md, REQUIREMENTS.md, or the noted docs."
    why_human: "Owner decisions; the verifier cannot make them."
audit_acknowledged:
  milestone: v1.8
  at: 2026-11-22
  status: human_needed
---

# Phase 77: Steering idempotency and ordering: Verification

**Phase Goal:** A steering command carrying an idempotency key applies once across retries and carries a sequence number, so the reader sees delivery order.
**Verified:** 2026-11-23T08:45:00Z
**Status:** human_needed
**Re-verification:** Yes. Prior record (2026-11-19, commit `ee998735dce82872df0302501e8b0a49c9914648`) re-checked against HEAD `658c3463ae6c0d79858966292d9efbe3c757222e`. `init.manager` reported `verification_status: stale` for phase 77 before this pass; the refreshed digest below clears it.

## What changed since the prior record

- Steering idempotency was redesigned after the prior record: the replay now lives at the tools layer via `SteeringIdempotency` (per-key lane `serialize` + in-memory acknowledgement replies, `steering-idempotency.ts`) and `keyedQueue` (`steering-tools.ts:187-211`), with the directive id derived deterministically from `(surface, key)` (`keyedDirectiveId`, `idem-` + hash). Durable replay answers from the queued audit row under the migration-44 partial unique key `(transition, idempotency_surface, idempotency_key)` via `savedKeyedQueue` (`steering-store.ts:553-563`). The old `planning_steering_replay` / `planning_steering_sequence` tables and `bunSteeringIdempotencyStore` / `MemorySteeringIdempotencyStore` / `claimReplay` are gone (grep: zero references).
- Migration numbering moved: the phase's durable columns are now step 44 `planning_steering_audit_delivery` (`index-store.ts:960`), plus step 45 `planning_steering_movements` (`:993`) for the session result a replayed acknowledgement must repeat. Step 43 is now `cross_repo_operations` (phase 74). The prior record's "migration 43" evidence is superseded.
- The `SUBSTRATE_PLANNING_STEERING_IDEMPOTENCY_TTL_S` / `..._CAP` settings are dead: `flag-registry.ts:349-350` still lists them with `status: "unread"` and no loader reads them (grep: no `loadSteeringIdempotencySettings`). The in-memory bound is now `STEERING_IDEMPOTENCY_MAX_ENTRIES` (10_000, `steering-idempotency.ts`); durable retention is the audit row itself (no TTL). This is a PLAN D3 detail change, not a ROADMAP criterion change.
- D-1 is closed: `doEnqueue` checks `records.has(id)` (`steering.ts:426`, `duplicate-directive`) before taking the next sequence (`:439`), and concurrent identical keyed retries are serialized by the lane before reaching the inbox, so a loser consumes no number.
- Docs: `docs/live-steering.md` states the keyed replay + sequence + per-session delivery order, but still cites "migration 43" for the steering store (now 44); `docs/runbooks/rollback-compat.md` cites "step 45" for `planning_steering_audit_delivery` (code: 44) and "step 44" for cross-repo (code: 43). Non-blocking drift, owner item (c).
- Test evidence this pass (in-process only): 200 pass, 0 fail (steering, steering-tools, steering-rest, steering-waiters, steering-idempotency: 110; steering-durable, steering-store, server.steering: 90). PG suites: 26 skip (`SUBSTRATE_TEST_PG_URL` unset) — carried as behavior-unverified, not re-derived.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
| - | ----- | ------ | -------- |
| 1 | SC1: a replayed keyed command returns the original result and writes nothing | ✓ VERIFIED (in-process) | `keyedQueue` held branch returns the held reply with its `sequence` and `freshlyQueued: false` (`steering-tools.ts:193-199`); only a fresh queue calls `onQueued` (`:175`). Durable branch returns the saved reply identically (`:202-208`). No second inbox enqueue, no wake-up on replay. |
| 2 | SC2: unkeyed commands keep working unchanged | ✓ VERIFIED | Unkeyed path calls `enqueueDirective` with a fresh `randomUUID()` and returns `{status, directive_id, target_session_id, queued_at_ms}` with no `sequence` (`steering-tools.ts:171-172`, `:180-186`). |
| 3 | SC3a: a keyed reply exposes its sequence, and a replay returns the same sequence | ✓ VERIFIED | Fresh keyed reply adds `sequence: deliverySequence(inbox, id)` (`steering-tools.ts:209`); held replay returns `deliverySequence(inbox, id)` (`:197`); durable replay returns `saved.deliverySequence` (`:207`). |
| 4 | SC3b: two distinct commands are delivered in sequence order; `restDirective` and wait expose the sequence | ✓ VERIFIED | `queuedFor` sorts by sequence (`steering.ts:372-380`, fallback `Number.MAX_SAFE_INTEGER` for unheld ids); `restDirective(record, sequence)` includes `sequence` (`steering-rest.ts:97-107`, list at `:155`); wait route returns `restDirective(waited.record, inbox.sequenceOf(...))` (`server.ts:2518`). |
| 5 | Durable keyed replay and sequence survive restart through Postgres (migrations 44 `delivery_sequence` + idempotency columns; `savedKeyedQueue`) | ⚠️ PRESENT_BEHAVIOR_UNVERIFIED | Present and wired: migration 44 (`index-store.ts:960-980`), `deliverySequence`/`idempotency*` columns round-tripped in `steering-store.ts:456-465,553-563`; restore keeps stored sequences and advances the tail (`steering.ts:521`). PG suite skipped without `SUBSTRATE_TEST_PG_URL`. |
| 6 | W1: lost/refused audit reply cannot double-apply a keyed command | ⚠️ PRESENT_BEHAVIOR_UNVERIFIED | The keyed payload rides the same audit insert as the queued row (`doEnqueue` audits before the record lands in memory, `steering.ts:439-452`); the unique partial index refuses a second queued row for one key. SQL atomicity unexecuted. |
| 7 | W2: two processes accepting same key concurrently queue one directive | ⚠️ PRESENT_BEHAVIOR_UNVERIFIED | In-process: per-key lane (`steering-idempotency.ts serialize`) + deterministic directive id mean the second caller sees the held record and replays. Cross-process rests on the migration-44 partial unique index. Unexecuted. |
| 8 | Per-session delivery order documented | ✓ VERIFIED | `docs/live-steering.md`: "Delivery order is per target session: directives for one target session are delivered in sequence order... No order is promised across different target sessions." Matches `steering.ts:372-380`. Migration-number citation in the same file is stale (43 vs code 44) — see Anti-Patterns. |

**Score:** 5/8 truths verified (3 present, behavior-unverified: T5, T6, T7).

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `packages/mcp-server/src/planning/steering-idempotency.ts` | Keyed directive id, fingerprints, per-key lane + reply store | ✓ VERIFIED | `keyedDirectiveId` (`idem-` + sha256), `queueFingerprint`/`acknowledgeFingerprint`, `SteeringIdempotency` (lanes + bounded replies, 10_000). |
| `packages/mcp-server/src/planning/steering-tools.ts` | Keyed queue with replay, sequence on keyed reply only, wake only on fresh | ✓ VERIFIED | `queueSteering` dispatches unkeyed vs `serialize(surface, key, keyedQueue)` (`:171-173`); `keyedQueue` (`:187-211`); wake gated on `freshlyQueued` (`:175`). |
| `packages/mcp-server/src/planning/steering.ts` | Inbox duplicate guard, per-session sequence, durable restore | ✓ VERIFIED | Duplicate check before sequence (`:426` / `:439`); `sequenceOf` (`:367`), `queuedFor` sort (`:372`); restore keeps stored `deliverySequence` (`:521`); `seedFromDurable` (`:612`). |
| `packages/mcp-server/src/planning/steering-store.ts` | Audit row carries sequence + idempotency payload; durable keyed read | ✓ VERIFIED (unexecuted SQL) | Insert columns + `on conflict (directive_id, transition) do nothing` (`:456-465`); `savedKeyedQueue` (`:553-563`); stored acknowledgement read (`:568-581`). |
| `packages/mcp-server/src/index-store.ts` | Migrations 44 + 45 (steering), expand, reversible | ✓ VERIFIED (unexecuted) | Step 44 at `:960` (four nullable columns + partial unique index, `down` drops them); step 45 at `:993` (`planning_steering_movements`, `down` drops the table). |
| `packages/mcp-server/src/planning/steering-rest.ts` | REST shape carries key and sequence | ✓ VERIFIED | `RestDirective.sequence` (`:85`), `restDirective` (`:97-107`). |
| `packages/mcp-server/src/server.ts` | Wait route returns sequence | ✓ VERIFIED | `:2518`. |
| `packages/mcp-server/src/service.ts` | `SteeringIdempotency` + durable sink wiring | ✓ VERIFIED | `idempotency: new SteeringIdempotency<SteeringAcknowledgeReply>()` (`:2006`), `durable: this.steeringDurable` (`:2007`). |
| `docs/live-steering.md` | Durable keys and per-session ordering rule | ✓ VERIFIED (minor drift) | Replay + sequence + per-session order stated; migration citation stale (43 vs 44). |
| `packages/mcp-server/src/config.ts`, `flag-registry.ts`, `.env.example` | Idempotency settings | ⚠️ DRIFT | TTL/CAP flags remain registered (`status: "unread"`) but unread; the pass cap is now `STEERING_IDEMPOTENCY_MAX_ENTRIES`. Not a ROADMAP criterion. |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| `steering-tools.ts` `queueSteering` | `keyedQueue` | `:171-173` | ✓ WIRED | `serialize(surface, key, ...)` for keyed; fresh id for unkeyed |
| `keyedQueue` | `inbox.get` / `durable.savedKeyedQueue` | `:193-208` | ✓ WIRED | held → replay; durable → replay; else enqueue with keyed payload |
| `keyedQueue` | `onQueued` wake hook | `:175` | ✓ WIRED | only when `freshlyQueued` |
| `steering.ts` `doEnqueue` | audit sink with `deliverySequence` + keyed payload | `:439-452` | ✓ WIRED (unexecuted SQL) | audit before memory insert |
| `steering-store.ts` insert | partial unique key (migration 44) | `:456-465` | ✓ WIRED (unexecuted) | `on conflict (directive_id, transition) do nothing` |
| `steering-rest.ts` `restDirective` | `inbox.sequenceOf` | `:155` | ✓ WIRED | |
| `server.ts` wait route | waiter sequence | `:2518` | ✓ WIRED | |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
| -------- | ------------- | ------ | ------------------ | ------ |
| keyed reply | `sequence` | `inbox.sequenceOf` ← `tails` counter or `saved.deliverySequence` | Yes (memory + durable row; Postgres path unexecuted) | ✓ FLOWING (in-process); ⚠️ DB path unexecuted |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| In-process steering suite (this pass) | `bun test` on steering, steering-tools, steering-rest, steering-waiters, steering-idempotency, steering-durable, steering-store, server.steering | 200 pass, 0 fail | ✓ PASS |
| Postgres replay, atomicity, cross-process winner | `steering-idempotency.pg.test.ts` + `live-session-restart.pg.test.ts` with `SUBSTRATE_TEST_PG_URL` | 26 skip (no PG URL) | ? SKIP (human) |

### Probe Execution

No probes declared for this phase. Skipped.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ----------- | ----------- | ------ | -------- |
| HARD-H1 | none (PLAN 77-01 has no `requirements` field) | Keyed commands apply once; durable replay state; unkeyed unchanged | ⚠️ ORPHANED (ownership) | Behaviour implemented (truths 1-4, 8); bookkeeping gap for owner. |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| `docs/live-steering.md` | (idempotency paragraph) | cites "migration 43" for the steering store | ℹ️ Info | Code is step 44; the doc's own phase-71 header already limits this doc's authority. Owner item (c). |
| `docs/runbooks/rollback-compat.md` | `:57-58` | cites step 44 for cross-repo and step 45 for steering delivery | ℹ️ Info | Off by one against `index-store.ts` (43 / 44). Rehearsal against the wrong step numbers would confuse the operator. |
| `packages/mcp-server/src/flag-registry.ts` | `:349-350` | `SUBSTRATE_PLANNING_STEERING_IDEMPOTENCY_TTL_S` and `..._CAP` registered with `status: "unread"`, no loader | ⚠️ Warning | Operators setting these get no behaviour; docs still describe retention/cap semantics (`docs/live-steering.md` tail). Registry hygiene, not a criterion failure. |
| Prior record's covered paths | (superseded frontmatter) | listed `.planning/phases/77-...` paths | ℹ️ Info | Phase dirs now live under `.planning/milestones/v1.8-phases/77-...`; this refresh lists the current locations verbatim from `verification.fingerprint`. |

No `TBD`, `FIXME` or `XXX` markers found in this pass over the phase's implementation files.

### Human Verification Required

Carried in frontmatter `human_verification` (3 items): Postgres PG suite, migrations 44-45 forward/reverse rehearsal on a restored dump, owner decisions (HARD-H1 ownership, UAT-77-3 "writes nothing" reading, docs step-number drift). All remaining items are operator/live-only; no code gap was found at HEAD.

### Gaps Summary

No code gaps. All three ROADMAP success criteria hold in-process code at `658c3463` (200 pass, 0 fail this pass). The three behavior-unverified truths and the migration-44-45 rehearsal are Postgres/live/owner-only, so status is `human_needed` per the ordered decision tree.

---

_Verified: 2026-11-23T08:45:00Z_
_Verifier: Claude (gsd-verifier)_

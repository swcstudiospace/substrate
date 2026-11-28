---
phase: 76-telemetry-buffer-and-dead-letter
verified: 2026-11-23T08:44:38Z
status: human_needed
score: 2/2 truths verified (criterion 2 carried as PASSED (override), owner-accepted 2026-11-02)
behavior_unverified: 0
overrides_applied: 1
covered_files: [".env.example", ".planning/milestones/v1.8-phases/76-telemetry-buffer-and-dead-letter/76-01-PLAN.md", ".planning/milestones/v1.8-phases/76-telemetry-buffer-and-dead-letter/76-01-SUMMARY.md", "docs/config-reference.md", "docs/greptime-ledger.md", "packages/mcp-server/src/config.ts", "packages/mcp-server/src/event-buffer.test.ts", "packages/mcp-server/src/event-buffer.ts", "packages/mcp-server/src/event-dead-letter.test.ts", "packages/mcp-server/src/event-dead-letter.ts", "packages/mcp-server/src/event.ts", "packages/mcp-server/src/flag-registry.ts", "packages/mcp-server/src/greptime.test.ts", "packages/mcp-server/src/greptime.ts", "packages/mcp-server/src/index.ts", "packages/mcp-server/src/mcp.ts", "packages/mcp-server/src/reanchor-run.ts", "packages/mcp-server/src/server.ts", "packages/mcp-server/src/service-event-buffer.test.ts", "packages/mcp-server/src/service.ts"]
covered_digest: "v3:sha256:668df903d49e39cd245e39d0e2f763a2a2edc946eb222a67be395bfb6fb8f02f"
overrides:
  - must_have: "Buffer and dead-letter depth are reported in /healthz and bounded by a flag."
    reason: "Owner accepted the override on 2026-11-02. The dead-letter store is deliberately unbounded (plan decision D76-13): a bound would have to drop records, the silent loss this phase removes. The buffer is bounded by SUBSTRATE_EVENT_BUFFER_MAX, and the depth of both stores is reported in /healthz. A dead-letter cap is a tracked follow-up. At HEAD 2026-11-23 the live store (event-buffer.ts DeadLetterStore, service.ts:2059) is additionally bounded by SUBSTRATE_LEDGER_DEAD_LETTER_MAX (default 10000) with evictions named on stderr and counted in /healthz; the override is retained as the carried record for D76-13."
    accepted_by: "owner"
    accepted_at: "2026-11-02"
re_verification:
  previous_status: human_needed
  previous_score: 2/2
  gaps_closed: []
  gaps_remaining: []
  regressions: []
gaps: []
advisory: []
behavior_unverified_items: []
coincidental_reliance_items: []
human_verification:
  - test: "Live GreptimeDB rehearsal: block the ledger and emit a sequence for one session; restore."
    expected: "503 with buffered: true, stored: false; /healthz eventBuffer.depth rises; after restore each event lands once, in chain order, each with an event_ingest row. Also checks the mayExist exact-ts predicate (greptime.ts insertEvent / eventRowPresent) against real timestamp precision."
    why_human: "Needs a live GreptimeDB and a real outage."
  - test: "Dead-letter exhaustion on a live outage."
    expected: "Dead-letter record written with the event hash (service.ts:3123-3125 deadLettered reply); file mode 0600 when SUBSTRATE_LEDGER_DEAD_LETTER_PATH is set. At HEAD the buffer is always built (config.ts:1222-1227, memory-only when paths are unset) — there is no boot refusal without a dead-letter path."
    why_human: "Needs a live outage longer than the retry budget."
  - test: "Restart during an outage: stop with entries waiting and a durable file."
    expected: "The next boot reports the depth in /healthz and drains the entries once."
    why_human: "Needs a process restart against a durable file on a real host."
  - test: "Shutdown under the service manager: drainPendingEvents(SHUTDOWN_RETAIN_MS, { abandon: true }) (index.ts:252)."
    expected: "Finishes within the shutdown bound with a durable buffer. An unsaved buffer leaves an abandoned record for each entry. See warning R-2."
    why_human: "Needs the real service manager and its shutdown timing."
  - test: "Buffered session.end (D76-14, D76-19) on a live session."
    expected: "The steering session stays open until session.end lands; the wake-up hint (publishHint, called from deliverBuffered) appears only then."
    why_human: "Needs a live steering session."
  - test: "Keyed replay after a dead-letter record (R-1) on a live collector spool."
    expected: "Confirm which trigger occurs: Trigger A (one new row, orphaned dead-letter record) or Trigger B (two rows)."
    why_human: "Needs a live spool and ledger."
  - test: "Operator decision to make the buffer durable (systemd paths, operator-gated)."
    expected: "Decide whether a deployment sets SUBSTRATE_LEDGER_BUFFER_PATH and SUBSTRATE_LEDGER_DEAD_LETTER_PATH for durability. At HEAD the buffer runs memory-only by default (config.ts:1222-1227); durability is the operator decision, per 76-UAT.md item 1."
    why_human: "An operator configuration decision."
  - test: "Claim-withdrawal policy for parked events that never land (operator-gated)."
    expected: "A recorded decision (phase-78 reconcile releases/re-emits, or an operator procedure) for claims held with no ledger event behind them, per 76-UAT.md item 2. Since e20f3634 a parked claim is kept (service.ts:5963 recorded = stored || buffered); withdrawal happens only for dead-lettered or refused events."
    why_human: "An operator policy decision; no code change in this phase."
  - test: "/healthz staleness: poll /healthz during a depth change."
    expected: "The body is memoised for SUBSTRATE_HEALTHZ_CACHE_MS (default 5000); pollers see the change within that window."
    why_human: "Needs a live poller against the running service."
audit_acknowledged:
  milestone: v1.8
  at: 2026-11-22
  status: human_needed
---

# Phase 76: Telemetry buffer and dead-letter Verification Report

**Phase Goal:** An event that fails to write to GreptimeDB is buffered, retried and dead-lettered with a record. No event is dropped silently.
**Verified:** 2026-11-23T08:44:38Z
**Status:** human_needed
**Re-verification:** Yes — refreshed at HEAD 658c3463ae6c0d79858966292d9efbe3c757222e (prior record 2026-11-19T13:23:15Z at ee998735dce82872df0302501e8b0a49c9914648, human_needed, 2/2)
**Commit verified:** 658c3463ae6c0d79858966292d9efbe3c757222e

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | A failed event write enters a bounded buffer, is retried with backoff, and after the retry budget is written to a dead-letter store with its hash. | ✓ VERIFIED | `service.ts:2059-2060` builds `DeadLetterStore` + `EventBuffer` from `config.eventBuffer`; `service.ts:3040-3130` `appendChained`/`parkEvent` wire failed writes into the buffer (`stored: false, buffered: true` at 3129, `deadLettered: true` at 3125); `event-buffer.ts:29-34,225,296-316,323-392` implements bounded FIFO (`SUBSTRATE_LEDGER_BUFFER_MAX`, default 1000), overflow → dead-letter, `exhausted` at `maxAttempts` (309,384-388), cascade `chain-blocked` (397-404), backoff via `outboxBackoffMs` (301,391); live `DeadLetterStore` in `event-buffer.ts:134-204` carries `hash`/`cause`/`attempts`/`event`; `event-dead-letter.ts:66,92-112` original store `record()` writes `event_hash`/reason/attempts/event as JSONL; `greptime.ts:1302,1345` `insertEvent({mayExist})`/`eventRowPresent` makes retries idempotent; `mcp.ts:1234-1235` and `server.ts:1411-1412` surface `buffered`/`deadLettered`; `index.ts:255` shutdown `drainPendingEvents`. Tests present: `event-buffer.test.ts`, `event-dead-letter.test.ts`, `service-event-buffer.test.ts`, `greptime.test.ts` mayExist block. |
| 2 | Buffer and dead-letter depth are reported in `/healthz` and bounded by a flag. | ✓ VERIFIED (PASSED (override) for dead-letter bound) | `service.ts:9327,9468-9476` `eventBufferHealth()` returns `{pending, max, oldestAt, durable, deadLetters:{depth, max, durable, evicted}}` flowing into `/healthz` via `health()`; `config.ts:1222-1227` reads `SUBSTRATE_LEDGER_BUFFER_PATH/MAX/MAX_ATTEMPTS` and `SUBSTRATE_LEDGER_DEAD_LETTER_PATH/MAX` (defaults 1000/10/10000, `event-buffer.ts:29-31`); `flag-registry.ts:363-367`, `.env.example:44-51`, `docs/greptime-ledger.md:1063-1067` document the live flags. The live dead-letter store is bounded by `SUBSTRATE_LEDGER_DEAD_LETTER_MAX` with evictions named on stderr and counted in `/healthz` (`event-buffer.ts:197-203`); the D76-13 owner-accepted override (2026-11-02) is retained as the carried record — see frontmatter. Legacy `SUBSTRATE_EVENT_*` registry rows (`flag-registry.ts:368-373`, status `unread`) are not read by `config.ts` at HEAD. |

**Score:** 2/2 truths verified (1 present, 1 PASSED (override))

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/mcp-server/src/event-buffer.ts` | Bounded per-session FIFO, backoff+jitter, overflow/cascade, JSONL persistence | ✓ VERIFIED | Exists at HEAD, substantive (17.1K), wired in `service.ts:2059-2060` |
| `packages/mcp-server/src/event-dead-letter.ts` | Append-only JSONL dead-letter store with hash | ✓ VERIFIED | Exists, `record()` (92) carries `event_hash` (98), reason, attempts; only its test imports it at HEAD — the service uses the bounded store in `event-buffer.ts:134-204` |
| `packages/mcp-server/src/service.ts` | Buffer construction, queue-behind-tail, drain in session turn, health depths | ✓ VERIFIED | Lines 2059-2060, 3040-3130, 4258-4408, 9468-9476 |
| `packages/mcp-server/src/config.ts` | Buffer settings from `SUBSTRATE_LEDGER_*` flags (memory-only when unset) | ✓ VERIFIED | `eventBuffer` block 1222-1227 |
| `packages/mcp-server/src/greptime.ts` | `mayExist` retry idempotency | ✓ VERIFIED | `insertEvent` 1302, `eventRowPresent` 1345 |
| `packages/mcp-server/src/mcp.ts` / `server.ts` | Surface `buffered`/`deadLettered` | ✓ VERIFIED | mcp.ts:1234-1235, server.ts:1411-1412 |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `Substrate.appendChained` | `EventBuffer` | `parkEvent` on failed write | WIRED | service.ts:3113,3122-3129 park path |
| `EventBuffer` exhausted/overflow | `DeadLetterStore.add` | direct `deadLetters.add` in `enqueue`/`runDrain` | WIRED | event-buffer.ts:306,310,386,402 |
| `health()` | `/healthz` | `eventBufferHealth()` at service.ts:9327 | WIRED | `eventBuffer` field at service.ts:9468-9476 |
| `index.ts` shutdown | `drainPendingEvents` | await with abandon | WIRED | index.ts:255, service.ts:4400-4408 |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|--------------------|--------|
| service.ts health | `eventBuffer.pending/max`, `deadLetters.depth/max/durable/evicted` | `buffer.stats()` / `deadLetters.depth()` live counters (service.ts:9468-9476) | Yes | ✓ FLOWING |

### Behavioral Spot-Checks

SKIPPED per assignment (do not run tests/tsc/biome/knip/formatters). Code inspection only; targeted test files exist (`service-event-buffer.test.ts` etc.) but were not executed in this re-verification.

### Probe Execution

None declared for this phase.

### Requirements Coverage

Roadmap Phase 76 success criteria (ROADMAP.md:1315-1326) are the two truths above; both verified in code. No separate REQUIREMENTS IDs mapped to this phase in PLAN.

### Anti-Patterns Found

No `TODO/FIXME/XXX/placeholder/console.log` in `event-buffer.ts` / `event-dead-letter.ts` at HEAD (grep clean).

### Human Verification Required

See frontmatter `human_verification` (9 items, all operator/live-only): live Greptime outage rehearsal, dead-letter exhaustion on a live outage, restart with durable file, service-manager shutdown timing, buffered `session.end` on live session, keyed replay after dead-letter (R-1), operator decision to make the buffer durable via systemd paths (76-UAT.md item 1, operator-gated), claim-withdrawal policy (76-UAT.md item 2, operator-gated), `/healthz` cache staleness.

### Gaps Summary

No FAILED truths, no missing artifacts, no unwired links. Both success criteria hold in code at HEAD 658c3463; criterion 2's dead-letter half is the owner-accepted override (D76-13, carried record above) and the live store is now also bounded by `SUBSTRATE_LEDGER_DEAD_LETTER_MAX`. Status is `human_needed` solely because the live/operator items above — including the claim-withdrawal and systemd-path decisions (76-UAT.md items 1-2) — cannot be proven by code inspection and remain operator-gated.

**Warnings (not must-have failures):**
- R-1 (keyed replay Trigger B) and R-2 (shutdown pass joining a periodic pass) unchanged from prior record; remain live checks.
- `docs/greptime-ledger.md` "about five minutes" vs the live backoff schedule (`event-buffer.ts:34` base 2000/cap 300000, 10 attempts) (doc nit, prior record).
- Doc/code drift at HEAD: `docs/greptime-ledger.md:1027-1033` and `SUBSTRATE_EVENT_*` registry rows still describe the opt-in/off-by-default + boot-refusal model (D76-15/16), while `config.ts:1222-1227` builds the buffer always (memory-only when `SUBSTRATE_LEDGER_*` paths are unset, no boot refusal). The live flags are `SUBSTRATE_LEDGER_*` (`docs/greptime-ledger.md:1063-1067`); the `EVENT_*` rows are `unread` (`flag-registry.ts:368-373`). Noted, not a truth failure — buffering, retry, dead-lettering and `/healthz` depths hold either way.

---

_Verified: 2026-11-23T08:44:38Z_
_Verifier: Claude (gsd-verifier)_

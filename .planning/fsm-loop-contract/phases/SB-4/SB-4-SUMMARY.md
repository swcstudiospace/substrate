# SB-4 SUMMARY — The Shared HTIL Bus (F6) · SPE-45222

Shipped on branch `fsm/sb-4-htil-bus` (PR link in the RUNLOG).

## What shipped

- **`loop-htil-bus.ts`** (SB-4.1/4.2) — the bus itself, on the
  SB-1 registry pattern: a driver interface with a Postgres driver
  over migration **58 `htil_questions`** (one row per question;
  askers as a jsonb list; a partial unique-shaped index on open
  fingerprints) and an in-memory driver with identical semantics;
  a facade with typed refusals (`HtilBusError`:
  bad_request | not_found | not_open | redaction_refused | io).
  - **Question shape = the reference client's shape.**
    Ultrathink's `Clarification` (`src/hitl/types.ts`:
    id/question/header/why/options[{label,description}]/default/
    blocking) carried in a bus envelope: project, graph_id,
    node_id, correlation_id. Severity is the loop-clock's
    `HtilSeverity` with `HTIL_THRESHOLDS_MS` (critical 4h / high
    24h / normal 72h); a caller naming no severity gets `normal`
    (the threshold Ultrathink's own SLA map omits — the bus never
    leaves a question unbounded). Due = asked + threshold;
    `computeSlaBurn` (gate `"htil"`) is the one burn computation.
  - **Shape fingerprints + cross-project dedup.** SHA-256 over
    the canonical JSON of {normalised header, normalised question,
    sorted normalised option labels} (normalisation: trim,
    lowercase, collapse whitespace, strip trailing `.?!`). An ask
    whose fingerprint matches an OPEN question attaches the asker
    (question_id + project + graph + node + time) and returns the
    existing row — no duplicate queue item, no second event; the
    first ask's clock governs. Answered/expired questions never
    dedup: the same shape asked again is a new question.
  - **Answers as events.** Ask/answer are ledger records on kind
    `note` with reserved actions `loop.htil.ask` /
    `loop.htil.answer` (added to `RESERVED_NOTE_ACTIONS`, so
    readers trust them by action alone); the answer record carries
    every asker's graph/node ids and the answer text, so each
    asking graph routes it home. The row is the queue's truth;
    the events are its ledger.
  - **Expiry is a finding, never a silent drop.** An explicit
    `expireOverdue(now)` sweep flips open-and-overdue rows to
    `expired`, emitting kind `warning` action `loop.htil.expired`
    per flip; the queue model also computes an `overdue` finding
    for open rows past due that no sweep has flipped yet.
  - **Redaction on write.** Question, header, why, option labels
    and descriptions, the default, and answer text pass the
    workbook redaction scan before any row is written or any
    event emitted; a hit refuses the whole ask/answer with the
    fixed reason and persists nothing.
- **Operator surfaces** (SB-4.2): MCP tools `htil_ask` /
  `htil_answer` (write class, scoped-write-gated, fail-closed in
  the audit policy) and `htil_queue` (read class, fail-open);
  board queries `htil-queue` / `htil-expired` printing each item's
  question, severity, SLA burn and askers; a `## HTIL` section in
  the graph-loop brief (open items for the brief's graph, with
  burn), appended after the five ordered sections so
  `BRIEF_SECTION_ORDER` is untouched.
- **`htil-bus-run.ts`** (SB-4.3) — the operator-run CLI
  (`ask --file` / `sweep` / `queue`), on the contract-seed
  precedent: shipped, never run by an agent against production.
  The program's carried Q2 (Mac token provisioning, SB-2) is
  recorded as the exact command plus `Q2-backfile.json` in this
  phase folder — **pending the operator run**, stated plainly:
  the bus exists; Q2's filing on it happens when an operator runs
  that command. Q4 (ADR 0013) and Q5 (first anchor submit) are
  SB-10's filings, not this phase's.

## Incidents during the phase (fixed at the root)

- **A latent module-init bomb, exposed and defused.**
  `loop-event.ts` built zod schemas at module-init from
  `CORRELATION_ID_PATTERN`, a const defined mid-body in
  `service.ts`, which it imported. The cycle was harmless only
  while every entry point reached `loop-event` before `service`
  began evaluating. SB-4's new edge
  (index-store → loop-htil-bus → loop-clock → loop-event) reached
  it the other way: 173 "Unhandled error between tests" TDZ
  failures across the suite. The definition now lives in
  `loop-event.ts` (the init-time consumer); `service.ts` imports
  it and re-exports it, so `mcp.ts` and other importers are
  unchanged. Verified: the same files pass on pristine
  origin/main and failed only with the new edge; after the move
  the full suite is green.
- **The code ratchet caught two `JSON.parse(...) as` casts**
  (json_parse_casts 49 → 51). Both were removed structurally:
  jsonb reads now parse to `unknown` and narrow field-by-field
  (which also fixed the pg driver's askers round-trip properly —
  the row mapper reads the stored snake_case keys explicitly),
  and the operator CLI shapes its parsed JSON through a named
  helper while the facade validates every field at runtime.
  Ratchet back to 49 = 49.
- **Bun SQL returns jsonb as strings** over unsafe queries
  (the SB-1 lesson, one more time): the first pg run failed on
  the askers array; the defensive parse in `rowFromSql` is the
  fix, locked by the pg suite.

## NOT done (stated plainly)

- **No production Q2 filing yet** — the artefact and command are
  recorded; running them is the operator's (see above).
- **No delivery transport** beyond the queue surfaces (brief,
  board, MCP, CLI): no push/webhook fan-out — Ultrathink's
  notify transports stay Ultrathink's; the bus is the queue and
  the ledger, per the prompt.
- **No per-project quotas or rate limits** on asks.
- The MCP `htil_ask` emit path names the caller's surface; the
  bus does not yet stamp which transport (MCP vs CLI) filed a
  question beyond the askers' own envelope.

# SB-4 CONTEXT — The HTIL Bus (F6) · SPE-45222

## Locked decisions (discuss step, from UPLIFT.xml + repo evidence)

1. **The bus is a registry-pattern citizen, not a new subsystem.**
   `loop-htil-bus.ts` follows the contract registry / workbook registry
   discipline exactly: a small driver interface
   (`HtilBusDriver`: Postgres over Bun SQL + in-memory, same contract),
   a facade with typed refusals (`HtilBusError` with a closed `rule`
   vocabulary), the single memory-governance redaction scan
   (`scanWorkbook`) over every text a write would store, and lifecycle
   records reported through an injected emitter — the module stays
   store-pure; the service layer owns the emit wiring. The index table
   is the queue's truth; the events are its routing mirror (the same
   relationship SB-1's registry tables have to their registration
   events).
2. **The question shape is Ultrathink's Clarification.** The reference
   client (claude-ultrathink `src/hitl/types.ts`) asks with
   `{ id, question, header, why, options[{label, description}],
   default, blocking }`. A bus question carries exactly those fields,
   plus the bus envelope: `project`, `graph_id`, optional `node_id`,
   `correlation_id`, and a `severity`. Nothing is renamed, so
   Ultrathink's pipeline can post its Clarifications unchanged in
   shape.
3. **Severity is the loop-clock's.** `severity` is the `HtilSeverity`
   of `loop-clock.ts` (`critical | high | normal`); the SLA thresholds
   are `HTIL_THRESHOLDS_MS` (critical 4 h, high 24 h, normal 72 h) —
   the same numbers S7 burns gate waits against and Ultrathink's HTIL
   SLA due dates name. An ask that names no severity defaults to
   `normal` (documented on the tool). A question's due instant is
   `asked_at + threshold(severity)`; there is no second clock.
4. **Envelope discipline: no new event kind.** Asks and answers map
   onto kind `note` with `payload.action` `loop.htil.ask` /
   `loop.htil.answer`; expiry maps onto kind `warning` with
   `payload.action` `loop.htil.expired` (a finding, per the
   vocabulary's success-is-note / failure-is-warning rule). All three
   actions are added to `RESERVED_NOTE_ACTIONS`: a reader — the asking
   graph resuming on an answer, the operator trusting the queue —
   trusts these events by their action alone, so the public emit doors
   refuse them; only the bus's own server-side emits write them (the
   `docs.canary` precedent). The mapping is recorded in
   `docs/event-vocabulary.md`; EVENT_KINDS stays 12.
5. **Shape-fingerprint dedup, open items only, across projects.** The
   fingerprint is the SHA-256 of the substrate-canonical JSON
   (`canonicalContractJson`) of the question's *shape*: normalised
   `header`, normalised `question`, and the sorted option labels.
   Normalisation: trim, lowercase, collapse internal whitespace runs
   to one space, strip trailing sentence punctuation (`.?!`). The
   project, graph, node and why-text are NOT in the shape: two
   projects asking the same question in the same words are one
   operator item. A repeat ask of an OPEN item attaches an asker
   record (`{project, graph_id, node_id, question_id, asked_at}`) to
   the item and returns it with `deduped: true`; the item's clock is
   the FIRST ask's — askers never extend the SLA. Answered and expired
   items are history: a fresh ask of the same shape opens a new item.
6. **SLA burn is `computeSlaBurn`, generalised.** The queue read model
   feeds every open question to the S7 function from `loop-clock.ts`
   (`gate: "htil"`, `node_id: <item id>`, `dueState: severity`,
   `gateEnteredAtMs: first-asked ms`) and carries the resulting
   status (`healthy | approaching | breached`, with wait and ratio)
   on the item. S7 computed burn for gate waits inside one graph; the
   bus computes it for questions across projects with the same
   thresholds and statuses — no second burn implementation.
7. **Expiry is a state plus a finding, never a silent drop.** An open
   question past its due is *expired*. The flip is explicit:
   `expireOverdue(nowMs)` moves open-and-past-due items to `expired`
   and emits one `loop.htil.expired` warning per item. The queue read
   model ALSO marks an open-but-past-due item as an expiry finding
   (computed, `expiry: "overdue"`), so the finding is visible even
   before any sweep runs — visibility never waits on the sweep.
   Answering an overdue-but-unswept question is allowed and recorded
   as answered (with its burn at answer time); it is never
   retro-expired underneath the answer.
8. **Answers route back as events.** Answering writes the item
   (`status: answered`, `answer`, `answered_by`, `answered_at`) and
   emits the `loop.htil.answer` event carrying `graph_id`,
   `node_id`, the item id and the shape fingerprint, so the asking
   graph finds its answer through the ordinary event surfaces
   (`events_query` by graph). The store row is the truth; the event
   is how the answer travels.
9. **One operator queue, two surfaces (SB-4.3).** The read model is
   one function; it is surfaced as (a) the `htil_queue` MCP read tool
   (admission class `read`, fail-open audit like `graph_health`), and
   (b) board query functions in `loop-board.ts` — `boardHtilQueue`
   (query id `htil-queue`: open items, burn-ordered) and
   `boardHtilExpired` (query id `htil-expired`: expiry findings) —
   plus (c) a `## HTIL` section in the graph brief composition
   (`brief-loop-compose.ts`): an optional `htil` source appended
   after the five ordered sections, fail-open like every other
   source; `BRIEF_SECTION_ORDER` itself is untouched.
10. **Storage: one plain-Postgres table (ADR 0004).** Migration 58
    creates `htil_questions` (askers as a jsonb array on the row; no
    hypertable, no Timescale policy). The migration contract gains
    the digests-fixture entry and an allowlist reason (live queue
    state; its lifecycle is ledgered as events; archiving is a
    separate change — the `corpus_feedback` reasoning). Rollback is
    named in `docs/runbooks/rollback-compat.md`.
11. **Write doors are MCP tools, admission-gated.** `htil_ask` and
    `htil_answer` are MCP write tools (admission class `write`,
    behind `scopedWriteRefusal` like `graph_register`); there is no
    REST route (the SB-1 MCP-only convention). The operator answers
    through `htil_answer`; a project's own session answers its own
    questions the same way — the bus does not distinguish, the
    `answered_by` field records who did.
12. **Dogfood: Q2 is the back-file candidate.** This program's
    standing blocking question — provision
    `SUBSTRATE_TEI_TAILNET_URL` + `SUBSTRATE_TEI_TAILNET_API_KEY`
    into `/etc/substrate/tei-local.env` (the SB-2 carried HITL item
    on SPE-45215) — was asked through the session before the bus
    existed. The bus ships the operator-run `htil-bus-run.ts` to
    file it (project `agent-substrate`, severity `high`); per the
    SB-1 precedent, operator-run tools are never run by an agent
    against production, so the phase records the exact command and
    the question artefact and states the filing as pending the
    operator/deployment run — it does not claim the filing landed.
    Q4 (ADR 0013) and Q5 (first anchor submit) are NOT filed here:
    SB-10 files every standing gate with its evidence pack.

## Gray areas deferred by default

- No delivery transport beyond the queue surfaces (no push, no
  notification): the operator reads the brief/board/queue; delivery
  mechanics are the brief's existing business.
- No per-project question quotas or rate limits: admission +
  dedup are the abuse control for this program's scale; named here
  so the absence is a decision, not an oversight.
- Cross-bus federation (a second substrate instance) does not exist
  and is not designed for.

## Done when (from the program prompt)

This program's own blocking questions reach the operator through the
bus it built. The dogfood receipt inside this phase is the full
ask → dedup → burn → answer → expiry cycle proven end-to-end (unit
+ live-Postgres suites); Q2's production back-filing rides the
operator-run tool (decision 12), and questions asked before the bus
landed are SB-10's filing sweep.

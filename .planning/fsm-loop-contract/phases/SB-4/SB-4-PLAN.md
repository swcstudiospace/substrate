# SB-4 PLAN — The HTIL Bus (F6) · SPE-45222

Branch: `fsm/sb-4-htil-bus` · Playbook: feature (poteto-mode)
Sub-issues: SB-4.1 SPE-45254 · SB-4.2 SPE-45256 · SB-4.3 SPE-45257

## Wave 1 — intake + shape-fingerprint dedup (SB-4.1)

1. Migration 58 in `index-store.ts`: `htil_questions` — one
   plain-Postgres table (CONTEXT decision 10): `question_id text`
   primary key, `fingerprint text not null`, `project text not null`,
   `graph_id text not null`, `node_id text`, `correlation_id text`,
   `header text not null`, `question text not null`, `why text`,
   `options jsonb not null default '[]'`, `default_answer text`,
   `blocking boolean not null default true`, `severity text not null`
   checked against (`critical`,`high`,`normal`), `status text not
   null` checked against (`open`,`answered`,`expired`),
   `asked_at timestamptz not null`, `due_at timestamptz not null`,
   `askers jsonb not null default '[]'`, `answer text`,
   `answered_by text`, `answered_at timestamptz`,
   `expired_at timestamptz`, `created_at`/`updated_at timestamptz
   not null default now()`; indexes on `(fingerprint) where status =
   'open'` (partial) and `(status, due_at)`. Regenerate
   `index-store.migrations.digests.json`
   (`bun scripts/migration-digests.ts > …`) and add the
   `htil_questions` reason to `REAL_ALLOWLISTS.tables` in
   `index-store.migrate-contract.test.ts`; name the step in
   `docs/runbooks/rollback-compat.md`.
2. `packages/mcp-server/src/loop-htil-bus.ts` (new), on the
   contract-registry pattern:
   - Shapes: `HtilQuestionInput` (the Clarification fields + bus
     envelope, CONTEXT decision 2), `HtilAsker`, `HtilQuestionRow`
     (the stored item), `HtilAnswerInput`.
   - `htilShapeFingerprint(input)`: normalise (decision 5) +
     `canonicalContractJson` + `contractArtefactDigest` from
     `loop-contract-registry.ts`.
   - `HtilBusDriver` interface + `PostgresHtilBusDriver` (Bun SQL,
     rows copied in/out) + `InMemoryHtilBusDriver`.
   - `HtilBus` facade: `ask(input)` — validate (typed refusals:
     `bad_request` naming the field), redaction scan over header /
     question / why / option labels+descriptions (refuse
     `redaction_refused` with the firing rule names, never values),
     fingerprint, open-item lookup by fingerprint → attach asker +
     return `{ item, deduped: true }`, else insert (status `open`,
     `due_at = asked_at + HTIL_THRESHOLDS_MS[severity]`) + return
     `{ item, deduped: false }`; every successful ask reports an
     `HtilBusRecord` (`action: "loop.htil.ask"`, kind `note`) through
     the injected emitter. `get(questionId)`, `listOpen()`,
     `listAll()` reads for the queue model.
   - `IndexStore.htilBus(options)` beside `contractRegistry()`.
3. Reserved actions: add `loop.htil.ask`, `loop.htil.answer`,
   `loop.htil.expired` to `RESERVED_NOTE_ACTIONS`
   (`reserved-actions.ts`) with the CONTEXT decision 4 reasoning in
   `docs/event-vocabulary.md` (a new "HTIL bus" section, SB-1 style).
4. Tests `loop-htil-bus.test.ts`: the fingerprint matrix (same shape
   two projects → one fingerprint; punctuation/case/whitespace
   variants collapse; different option labels differ), ask/dedup
   (second ask attaches, clock unchanged, `deduped: true`; answered
   item's shape re-asked opens a new item), refusal matrix (missing
   question/header/project/graph_id, bad severity, redaction-shaped
   content refused with rule names), emitter records captured.
   `loop-htil-bus.pg.test.ts` on the registry pg pattern
   (`SUBSTRATE_TEST_PG_URL`-gated): migration 58 applies; the same
   behaviours hold over SQL.

## Wave 2 — SLA burn + expiry as findings (SB-4.2)

5. Queue read model in `loop-htil-bus.ts`: `queue(nowMs)` returns
   `{ items, counts }` — every open item with its
   `computeSlaBurn` verdict (CONTEXT decision 6: gate `htil`,
   threshold from severity, wait from first ask), items ordered
   breached-first, then approaching, then by due ascending; expired
   items listed separately as findings with their age. An
   open-but-past-due item carries `expiry: "overdue"` (computed
   finding; decision 7).
6. `expireOverdue(nowMs)` on the facade: flips open-and-past-due
   items to `expired` (sets `expired_at`), emits one
   `loop.htil.expired` record (kind `warning`) per item through the
   emitter, returns the flipped items. Idempotent: a second sweep
   flips nothing and emits nothing.
7. Board queries in `loop-board.ts`: `BoardQueryId` gains
   `htil-queue` and `htil-expired`; `boardHtilQueue(items, {limit})`
   and `boardHtilExpired(items, {nowMs})` on the board's conventions
   (every item stamped with its query id and the inputs that
   produced it, deterministic order).
8. Tests: burn integration (a critical item asked 5 h ago reads
   `breached` with ratio > 1; a normal item at 1 h reads `healthy`;
   unknown timing never occurs — `asked_at` is required — and the
   counts line agrees), the sweep (flips once, emits once, answering
   after the sweep is refused `not_open`; answering an overdue
   unswept item succeeds and is never retro-expired), board query
   ordering + stamping. Existing `loop-board.test.ts` /
   `loop-clock.test.ts` stay green.

## Wave 3 — operator queue surface + answers routed (SB-4.3)

9. `answer(input)` on the facade: the item must be `open` (else
   typed refusal `not_open` / `not_found`); writes answer +
   answered_by + answered_at; emits the `loop.htil.answer` record
   (kind `note`) carrying `graph_id`, `node_id`, item id and
   fingerprint (decision 8).
10. MCP tools in `mcp.ts`, beside `contract_registry`:
    `htil_ask` (write; `scopedWriteRefusal` gate; input = the ask
    shape, `severity` optional defaulting `normal`, `question_id`
    optional — generated as `htil-<fingerprint[:12]>-<asker count>`
    when absent), `htil_answer` (write; same gate), `htil_queue`
    (read; optional `project` filter; answers with the queue model —
    ids, headers, statuses, burn and counts only, question text
    included since the operator is its reader). Admission:
    `htil_ask`/`htil_answer` → `write`, `htil_queue` → `read` in
    `admission.ts` `TOOL_CLASSES`; `htil_queue` added to
    `FAIL_OPEN_TOOLS` in `packages/audit/src/policy.ts`. The bus is
    constructed per call as
    `substrate.index.htilBus({ emit })` with `emit` wired to
    `substrate.emit` (surface = the caller's surface for asks, the
    answerer's for answers; payload carries `runtime: "htil-bus"`).
    When the index is not configured, the tools answer with the
    registry tool's not-configured line, in kind.
11. Brief section: `HTIL_TITLE` (`## HTIL`) + `htilSection(items)`
    in `brief-loop-compose.ts` on the `burnSection` conventions
    (counts line + one line per attention item: breached,
    approaching, overdue; empty input renders `""`), and an optional
    `htil` source on `GraphLoopBriefInput` rendered fail-open and
    appended after the ordered sections in `composeGraphLoopBrief`
    (degraded label `## HTIL\nQueue: unavailable (degraded)`,
    source name `htil`). Tests in `brief-loop-compose.test.ts`
    style; the five ordered sections' output is byte-unchanged when
    no `htil` source is given.
12. Operator-run `packages/mcp-server/src/htil-bus-run.ts` (on the
    `contract-seed-run.ts` pattern, including its "operator-run,
    never run by an agent or CI" header): subcommands `ask --file
    <question.json>` (files one question through the real index +
    real ingest as surface `substrate`, runtime `htil-bus`),
    `sweep` (runs `expireOverdue` and prints the flipped items),
    `queue` (prints the queue model). The phase does NOT run it
    against production — the SB-1 seed precedent: operator-run
    tools are the deployment flow's to run. Q2's back-filing
    (CONTEXT decision 12) is therefore recorded at close as the
    exact command + the question JSON committed at
    `.planning/fsm-loop-contract/phases/SB-4/Q2-backfile.json`,
    with the state stated plainly in SUMMARY + RUNLOG + a comment
    on SPE-45222. The full ask → dedup → burn → answer → expiry
    cycle is proven against a throwaway Postgres in the pg suite;
    nothing about the production filing is faked or implied.

## Verify (phase gate)

- `bun test` on the new suites + `loop-board.test.ts`,
  `loop-clock.test.ts`, `brief-loop-compose.test.ts`,
  `loop-contract-registry.test.ts`, `reserved-actions` suites,
  `index-store.migrate-contract.test.ts`, `index-store.migrate.test.ts`,
  `admission` + audit policy suites, `loop-mcp-schema.test.ts`.
- The pg suite against a throwaway Postgres container
  (`SUBSTRATE_TEST_PG_URL`, migrate applies 58).
- `bunx tsc --noEmit` (bunx shim in /tmp if needed); Biome lint on
  touched files, 0 warnings.
- `bun run check:phase-close` — EVENT_KINDS 12, SURFACES unchanged
  (the reserved-actions list grows; that is not a surface).
- `bun run verify` detached + polled; full suite green (baseline
  14,252 pass / 0 fail at SB-2 close).
- Revert `docs/backup-drill-timings.md` if a test run rewrote it.
- VERIFICATION.md + SUMMARY.md written; RUNLOG updated with
  receipts; the Q2 back-file state stated plainly either way.

## Ship

PR via `gh` on the VPS → all CI green → merge (Greptile skipped,
recorded) → Linear SPE-45222 + SPE-45254 + SPE-45256 + SPE-45257
updated with the PR link → Notion mirror pages updated (Linear
State / PR fields). Program branch fast-forwarded to origin/main;
phase branch deleted (local + remote).

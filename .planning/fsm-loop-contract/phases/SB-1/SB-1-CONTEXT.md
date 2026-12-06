# SB-1 CONTEXT — The Contract Registry (F1) · SPE-45202

## Locked decisions (discuss step, from UPLIFT.xml + repo evidence)

1. **Pattern:** follow the workbook registry precedent
   (`loop-workbook-registry.ts`, SPE-43456): a registry module over a small
   driver interface (`Postgres…Driver` for production, `InMemory…Driver`
   for tests/dry runs), typed errors with a closed rule set, redaction
   governance on writes, no update/delete verbs for immutable artefacts.
2. **Storage:** plain Postgres in the Timescale index (ADR 0004 — no
   hypertables, no Timescale policies). Tables arrive as new
   `MIGRATION_STEPS` in `index-store.ts` (next versions after 53):
   `contract_versions`, `contract_table_pins`, `contract_guards`,
   `contract_mappings`. Additive/expand only.
3. **Vocabulary:** the contract's own terms are a closed vocabulary in
   code (like `EVENT_KINDS`/`SURFACES`): contract artefact kinds are
   `version | table-pin | guard | mapping`. A new contract **major** is
   admitted through a gate function that refuses unless the admission is
   declared (gate event recorded), mirroring surface admission.
4. **Envelope reuse:** registrations are recorded as loop events using the
   existing envelope (`loop-event.ts`, action vocabulary extended only by
   mapping onto an existing kind — the closed-vocabulary rule in
   `loop-event.ts` forbids new EVENT_KINDs; registration maps onto the
   existing kind the graph registry already uses, with
   `payload.action: "loop.contract.register"` — to be confirmed against
   `docs/event-vocabulary.md` in the plan's first task).
5. **Read surfaces:** MCP tools beside the loop graph queries
   (`loop-graph-query.ts` shapes the answer style), every answer carrying
   a `drift` section: consumers pinned to an older contract major, with
   pin age. REST parity follows the loop surfaces' existing convention.
6. **First citizens:** substrate's own FSM tables — the loop phase table
   (`LOOP_PHASES` + transition rules in `loop-phase-states.ts`), the
   guard registry's catalogue (`loop-guard-registry.ts`), and the
   envelope schema v1 — registered as table pins against contract v1.

## Gray areas deferred by default

- Sibling projects' registrations: their programs register their own
  tables (Q3 default). SB-1 ships the surface + substrate's pins + a
  fixture consumer demonstrating a stale pin as drift.
- Corpus storage (SB-3) reuses the registry but its format is SB-3's
  decision, not SB-1's.

## Done when (from the program prompt)

All four projects' current table versions are registered — substrate's
own registered by this phase, siblings' via their programs (dependency
named on SPE-45202) — and a stale pin shows as drift on the read surface.

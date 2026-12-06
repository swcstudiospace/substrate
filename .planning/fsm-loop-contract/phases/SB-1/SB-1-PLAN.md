# SB-1 PLAN — The Contract Registry (F1) · SPE-45202

Branch: `fsm/sb-1-contract-registry` · Playbook: feature (poteto-mode)
Sub-issues: SB-1.1 SPE-45206 · SB-1.2 · SB-1.3 (ids in TRACKING.md)

## Wave 1 — schema + registry core (SB-1.1)

1. Read `docs/event-vocabulary.md` and confirm the event kind the
   registration action maps onto; record the choice in the phase SUMMARY.
2. `index-store.ts`: append MIGRATION_STEPS 54–57 —
   `contract_versions` (contract_id, major, minor, status, admitted_by,
   created_at), `contract_table_pins` (project, table_name,
   table_version, contract_major, contract_minor, digest, pinned_at),
   `contract_guards` (contract_major, guard_name, spec jsonb, digest),
   `contract_mappings` (contract_major, from_project, from_state,
   to_project, to_state, notes). All `create table if not exists`,
   expand-only, with `down` where the step shape supports it (cf. v53).
3. `loop-contract-registry.ts`: registry module on the workbook pattern —
   driver interface + Postgres + InMemory drivers, typed
   `ContractRegistryError` with closed rules (`bad_request`,
   `unknown_contract`, `major_not_admitted`, `digest_mismatch`,
   `not_found`, `redaction_refused`, `io`), redaction scan on writes.
4. Tests: `loop-contract-registry.test.ts` (InMemory driver: put/get,
   idempotent re-pin, digest refusal, redaction refusal, unknown-major
   refusal).

## Wave 2 — registration + admission gate (SB-1.2)

5. Registration service functions: `registerContractVersion` (minor =
   additive, auto-admitted; major = refused unless an admission record
   is supplied — the gate), `pinTableVersion`, `putGuard`,
   `putMapping`. Each write emits the registration loop event.
6. Seed: contract v1.0 declared from the live envelope
   (`loop-event.ts` schema v1, `LOOP_PHASES`, guard catalogue names).
7. Tests: admission gate (major without admission refused typed; with
   admission accepted), pin idempotency, event emission shape.

## Wave 3 — read surfaces + drift + first citizens (SB-1.3)

8. Read surface: `contract_registry` MCP tool (and REST route if the
   loop surfaces' convention has one — check `loop-graph-search-wire.ts`)
   returning versions, pins, guards, mappings + a `drift` section
   (pins whose contract_major < current major, with pin age).
9. Register substrate's own tables (loop phase table, guard catalogue,
   envelope schema) as pins against v1.0 in a seed script + test.
10. Fixture consumer pinned to a synthetic old major demonstrates drift
    in the surface test.

## Verify (phase gate)

- `bun test` on the new suites + the index-store migration tests.
- `bunx tsc --noEmit` (repo's typecheck path — confirm from package.json).
- `bun run check:phase-close` if the phase-close gate applies to new
  surfaces (EVENT_KINDS/SURFACES unchanged → expect a pass or a named
  exemption, recorded either way).
- VERIFICATION.md + SUMMARY.md written; RUNLOG updated with receipts.

## Ship

PR via `gh` on the VPS → all CI green → merge (Greptile skipped,
recorded) → Linear SPE-45202 + subs updated with PR link → Notion mirror
pages updated (Linear State / PR fields).

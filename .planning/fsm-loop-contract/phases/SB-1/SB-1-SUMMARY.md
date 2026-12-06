# SB-1 SUMMARY — The Contract Registry (F1) · SPE-45202

Shipped on branch `fsm/sb-1-contract-registry` (PR link in the RUNLOG).

## What shipped

- **Migrations 54–57** (`index-store.ts`, expand, each with `down`):
  `contract_versions`, `contract_table_pins`, `contract_guards`,
  `contract_mappings` — plain Postgres (ADR 0004, no hypertables), with
  the digests fixture regenerated. The four tables are allowlisted in
  the migration contract with reasons (registry data is re-registered
  by the owning programs, not restored from the index archive — the
  `skills_registry`/`cross_repo_operations` precedent), and steps 54–57
  are named in `docs/runbooks/rollback-compat.md`.
- **`loop-contract-registry.ts`** — the registry on the workbook pattern:
  `ContractRegistryDriver` (Postgres over Bun SQL + InMemory),
  `ContractRegistry` facade with typed `ContractRegistryError` (closed
  rule set: `bad_request`, `unknown_contract`, `major_not_admitted`,
  `digest_mismatch`, `not_found`, `redaction_refused`, `io`).
  - **Admission gate:** a minor is additive and auto-admitted; a new
    major is refused unless the caller declares the admission
    (`admitted_by`), mirroring SURFACES/EVENT_KINDS admission.
  - **Pins are digest-verified:** the artefact's SHA-256 must equal the
    declared digest or the pin is refused with nothing stored; a re-pin
    replaces the current pin and is itself a registration.
  - **Guards and mappings are immutable under a major:** an identical
    re-put is idempotent; a changed guard spec is refused
    (`digest_mismatch`), a moved mapping target is refused
    (`bad_request`).
  - **Redaction governance:** every write is scanned with the single
    redactor (via the workbook scan); content the scan would alter is
    refused with the firing rule names, never the values.
  - **Registration events:** every successful write reports a
    registration record through the injected emitter.
- **Event-kind decision (plan task 1):** registrations map onto the
  existing `note` kind with `payload.action: "loop.contract.register"` —
  a new concept is a new `payload.action` value, never a new kind
  (`docs/event-vocabulary.md`, which now documents the action).
  `EVENT_KINDS` is unchanged at 12 (phase-close lock, green).
- **`loop-contract-seed.ts` + `contract-seed-run.ts`** (operator-run,
  the `anchor-run.ts` precedent): contract v1.0 declared from the live
  envelope, and substrate's own tables pinned against it — the
  planning-phase table, the guard catalogue, the transition envelope —
  with digests recomputed from the live code on every run, plus the
  three shared guards (`evidence-present`, `lease-valid`,
  `anchor-verified`) in the catalogue. The runner wires the emitter to
  the real event ingest (host-job surface `substrate`,
  `payload.runtime: "contract-seed"`).
- **Read surface:** the `contract_registry` MCP tool beside the loop
  graph queries (registered in `mcp.ts`, classed `read` in
  `admission.ts`, fail-open audit decision in
  `packages/audit/src/policy.ts` beside the other GSPL reads). Every
  answer carries the `drift` section: pins still on an older contract
  major, with their age.
- **`IndexStore.contractRegistry()`** accessor over the index pool (the
  `crossRepoStore()` factory pattern).

## What was not done (honest list)

- **Sibling registrations.** The done-when's "all four projects'
  tables registered" is met for substrate by this phase; the siblings
  register theirs through their own programs (program default Q3).
  The dependency is named on SPE-45202.
- **No REST route.** The loop surfaces' convention is MCP-only (the
  graph queries have no REST parity), so `contract_registry` is
  MCP-only, matching the convention the plan named.
- **No write-side MCP tool.** Registration in this phase is the
  library + the operator-run seed; the plan's wave-3 deliverable was
  the read surface. A `contract_register` write tool is future work if
  a consumer needs it.
- **The seed has not been run against production.** It ships as an
  operator-run script; running it (and applying migrations 54–57 to
  the production index) happens through the repo's deployment flow,
  not by hand from this worktree.
- **Mappings ship empty for substrate.** Its dialect is the reference;
  it has nothing to map from. Sibling programs register mappings.

## Incidents during execution

- The local full-suite run showed 11 failures: 6 were this phase's
  (store-lock ×2, audit decision, runbook naming, code ratchet ×1
  file, and the migration contract) — all fixed at the root and
  re-verified; 5 (backup-drill cycle, evidence CLI ×5 in one file)
  were load flakes on a contended box, proven by both files passing
  in isolation on pristine `origin/main` and on this branch.
- `bun run verify` died silently mid-tests under the SSH proxy; the
  gate steps were re-run individually with receipts (VERIFICATION.md).

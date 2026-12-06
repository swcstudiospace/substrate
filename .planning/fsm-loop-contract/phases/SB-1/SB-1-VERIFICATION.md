# SB-1 VERIFICATION — The Contract Registry (F1) · SPE-45202

All commands run in `/root/wt/fsm-substrate` on the VPS on the final
tree (unless a step says otherwise). Exit codes are the receipts.

## New behaviour

- `bun test packages/mcp-server/src/loop-contract-registry.test.ts packages/mcp-server/src/loop-contract-seed.test.ts`
  → 19 pass, 0 fail (admission gate, digest refusal, redaction
  refusal, unknown-contract refusal, re-pin replacement, guard/mapping
  immutability, registration records, snapshot drift with age; the
  seed: v1.0 + substrate's three pins + guard catalogue, idempotent
  re-run, fixture consumer on a synthetic old major shown as drift).
- `SUBSTRATE_TEST_PG_URL=postgres://…@127.0.0.1:55432/substrate_test bun test packages/mcp-server/src/loop-contract-registry.pg.test.ts`
  → 1 pass, 0 fail, against a throwaway Timescale/Postgres 16
  container (tmpfs, removed after): `IndexStore.migrate()` applies
  steps 54–57 and the gate, pin round-trip, guard, mapping and drift
  hold over the real SQL driver. Production was never pointed at.

## Gate steps (the `bun run verify` set, run individually after the
monolithic run died under the SSH proxy)

- `bun install --frozen-lockfile` → exit 0 (557 packages).
- `bunx tsc --noEmit` → TSC_EXIT=0 (a `/tmp/sb1-bin/bunx` shim was
  needed: this host has `bun` but no `bunx` on PATH).
- `bunx biome lint --reporter=summary .` → 0 warnings, 1 info (the
  same single info as the pre-change tree).
- `bun test` (full suite, pre-fix tree) → 14,202 pass, 307 skip,
  11 fail. Of the 11: 6 were this phase's and are fixed and
  re-verified below; 5 were load flakes (see SUMMARY incidents) —
  `scripts/local-backup-drill.test.ts` and
  `packages/cli/src/evidence.test.ts` pass in isolation on pristine
  `origin/main` (12 pass) and on this branch (12 pass).
- Python suites (`uv run … pytest packages/miner/tests
  packages/dispatcher/tests`) → 367 passed, PY_EXIT=0.
- `bun run check:phase-close` → exit 0: "4 lock files green;
  EVENT_KINDS unchanged at 12; SURFACES equals baseline plus reviewed
  additions plus substrate at 43."

## Re-verification of the six phase-caused failures, after their fixes

- `bun test packages/mcp-server/src/store-lock.test.ts
  packages/audit/src/policy.test.ts
  packages/mcp-server/src/rollback-compat.test.ts
  scripts/code-ratchet.test.ts
  packages/mcp-server/src/loop-contract-registry.test.ts
  packages/mcp-server/src/loop-contract-seed.test.ts`
  → 157 pass, 0 fail.
- `bun scripts/code-ratchet.ts` → every counter at baseline
  (`console_calls` 0/0, `json_parse_casts` 49/49).
- `bun test packages/mcp-server/src/index-store.migrate-contract.test.ts
  packages/mcp-server/src/index-store.migrate.test.ts
  packages/mcp-server/src/index-store.migrate-harness.test.ts
  packages/mcp-server/src/admission.test.ts` (with the registry and
  seed suites) → 155 pass, 6 skip (live-DB cases skip without
  `SUBSTRATE_TEST_PG_URL`), 0 fail.

## Test side effect, reverted

The full suite's backup-drill test rewrites
`docs/backup-drill-timings.md` when it runs; the change was reverted
(`git checkout --`) and is not part of this phase's diff.

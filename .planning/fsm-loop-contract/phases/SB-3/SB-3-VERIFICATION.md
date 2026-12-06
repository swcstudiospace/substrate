# SB-3 VERIFICATION — Federated Conformance, Hosted (F3) · SPE-45219

All commands run in `/root/wt/fsm-substrate` on the VPS on the
final tree (unless a step says otherwise). Exit codes are the
receipts.

## Artefact integrity (the SB-2 lesson, applied to data)

- The three UT-3 artefacts were fetched from the ultrathink repo
  on the VPS (`git show origin/main:contracts/loop-contract/…`)
  and verified by recomputation under the publisher's digest
  rule (sha256 of compact JSON of the artefact minus `digest`,
  published key order): corpus 28ed209b… ✓ (matches the program
  recon's pin), contract 105f9871… ✓ (declared = recomputed;
  moved from the recon's f4ded3c0… — upstream kept shipping),
  guard catalogue b0604fbf… ✓ (same note). The committed fixture
  bytes are the fetched bytes; the registry tests recompute all
  three digests from the fixtures before any evaluation is
  trusted.
- The evaluator semantics were proven before the module existed:
  a prototype implementation ran the corpus against the
  reference table at **130/130** (0 failures), and the module's
  evaluator reproduces that result in its test suite.

## New behaviour

- Registry corpora: `bun test
  packages/mcp-server/src/loop-contract-registry.test.ts` → the
  fixture digests verify under `publisherDigest`; registration
  stores + reports a `corpus` record; idempotent re-registration;
  `unknown_contract`, `digest_mismatch` (tampered body and
  in-place-change variants) and `bad_request` refusals. With the
  migrate suites: 81 pass, 0 fail. Against the throwaway
  container, `loop-contract-registry.pg.test.ts` adds the
  migration-59 round-trip (combined run: 24 pass, 0 fail).
- The runner: `bun test
  packages/mcp-server/src/loop-conformance.test.ts` → 10 pass,
  0 fail: reference **130/130 pass**; the broken fixture
  (reference minus `cleanup`) fails with `cell-completed-cleanup`
  + `scenario-golden-path` named and every failing walk a
  cleanup walk; substrate's mapped table — backbone walks pass
  (`scenario-verify-loop-back`, the `cell-*` backbone), the
  declared families fail (`scenario-htil-round-trip`,
  `cell-verifying-open-htil`, `cell-verifying-recordaudit`);
  intake refusals (digest mismatch, bad shape, redaction —
  the fixture string verified on the VPS by count, 2, before its
  test was trusted); not-found refusals; idempotent resubmission.
  Substrate's exact verdict, measured: **118/130 pass, 12
  failures** (HTIL 6, paused/restore 2, recordAudit 3,
  blocked-entry 1).
- Over SQL: `SUBSTRATE_TEST_PG_URL=<throwaway container> bun
  test packages/mcp-server/src/loop-conformance.pg.test.ts` →
  1 pass, 0 fail — the full path through `IndexStore.conformance()`
  (its corpus loader reading the store's own registry): reference
  pass + substrate fail verdicts stored and read back, the
  failing walk round-tripping through jsonb intact. (The run
  caught two real faults on the way: the joined verdict query's
  unqualified columns, since qualified; and the test's own
  run-dependent counts, since scoped to verdict ids.)
- Board + surfaces: `bun test
  packages/mcp-server/src/loop-board.test.ts
  packages/mcp-server/src/loop-mcp-schema.test.ts
  packages/mcp-server/src/admission.test.ts
  packages/audit/src/policy.test.ts
  packages/mcp-server/src/reserved-actions.test.ts` → 136 pass,
  0 fail (the conformance-failures finding prints the first
  failing walk; ordering + limit hold; the two
  `loop.conformance.*` actions pinned in the reserved list;
  every new tool has its admission class and audit decision).
- Migrations: digests fixture regenerated with
  `scripts/migration-digests.ts` (60 versions; step 59 digest
  db0e04761c34…, step 60 5ef1e526b90b…); migrate-contract
  allowlist reasons recorded for all three tables;
  rollback-compat → 22 pass, 0 fail (steps 59–60 named in the
  runbook, the step-60 row naming the step itself in backticks).
- The seed CLI's refusal path: `conformance-seed-run.ts --bogus`
  → usage, exit 2. (The seed's operations themselves are proven
  by the unit + pg suites through the same facades; the CLI is
  not run against production, per the operator-run precedent.)

## Gate steps (the `bun run verify` set)

- First full run: FAIL at Lint — two `noUnsafeOptionalChaining`
  errors in the new registry tests; rewritten null-explicit and
  re-verified. Second run: test suite 14,294 pass, **1 fail** —
  the rollback-compat runbook-naming contract (the step-60 row
  named the tables but not the step); fixed in the runbook.
  Third run, final tree:
- `bun run verify` → **VERIFY_EXIT=0**: frozen-lockfile install
  ok; typecheck ok (27.2s; standalone `bunx tsc --noEmit` also
  exit 0, via the `/tmp/sb4-bin/bunx` shim); lint ok (0 warnings,
  1 info — the same single info as the pre-change tree); **test
  suite 14,295 pass, 317 skip, 0 fail** (444.2s; skips are the
  PG-gated suites CI runs against a scratch Postgres; SB-4's
  baseline was 14,273 pass — +22 net new); Python suites ok;
  repo locks ok; audit ok. (The suite rewrites
  `docs/backup-drill-timings.md` as a side effect; reverted
  before commit, as in SB-1/SB-2/SB-4.)
- `bun run check:phase-close` → PC_EXIT=0: "4 lock files green;
  EVENT_KINDS unchanged at 12; SURFACES equals baseline plus
  reviewed additions plus substrate at 43."
- `bun scripts/code-ratchet.ts` → exit 0; json_parse_casts
  49 = 49 (jsonb reads narrow from `unknown`; no cast was added).
- Biome on the touched files → no fixes, exit 0.

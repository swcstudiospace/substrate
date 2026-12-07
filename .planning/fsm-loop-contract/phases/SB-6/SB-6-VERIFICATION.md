# SB-6 VERIFICATION — The Joint Anchor · SPE-45225

## Gates

- `bunx tsc --noEmit` (inside `bun run verify`) — exit 0.
- Biome lint (inside verify) — 0 warnings.
- `bun run check:phase-close` — exit 0: EVENT_KINDS unchanged at
  12, SURFACES 43; the audit policy lock green with
  `train_citation` in FAIL_OPEN_TOOLS.
- Full `bun run verify` — **exit 0**: test suite **14,363 pass,
  325 skip, 0 fail** (SB-8 baseline 14,352 pass / 322 skip / 0
  fail; net-new is the 11 unit tests + the pg suite's skip slot).
  Python suites + repo locks green.
- Migration contract (`index-store.migrate-contract.test.ts` +
  `migration-health.test.ts`) — 78/78: steps 61–62 digests pinned
  via the regenerated fixture (`bun scripts/migration-digests.ts`),
  both tables allowlisted with reasons, the rollback runbook row
  named and checked.

## Targeted suites

The first full verify caught what the targeted suites did not:
the repository code ratchet (`scripts/code-ratchet.test.ts`)
refused `as_unknown_as` rising 26 → 27 — one convenience cast in
`train-run.ts`. Fixed at the root: the operator script now
validates the parsed JSON into the record type field by field
(`closeoutRecordFrom`) instead of casting; the baseline is
untouched and the dry-run output is byte-identical. The ratchet
suite is 59/59 and the re-run verify is the green one above.

- `loop-train.test.ts` — **11/11 pass** (62 expect() calls):
  intake (the closeout hash identical here and under an
  independent in-test port of UT-8's algorithm, for all four
  project shapes; a tampered presented hash refused
  `digest_mismatch`; a non-sha256 CI verdict hash refused; a blank
  field `bad_request`; re-intake idempotent, a different hash
  under the same key refused `immutable`); construction (the
  five-leaf run — four closeouts + the hourly root — with every
  citation verified under the in-test port of UT-8's
  `verifyInclusionProof`, the hourly leaf's own inclusion
  included; the one-closeout run; the one-leaf tree edge; a
  tampered sibling failing with UT-8's reason shape); build
  refusals (missing closeout, bad hourly root, doubled closeout,
  reused run id); citation refusals named (no closeout / no run
  joining it; the latest run wins); the emitter records; the
  three-place registration guard for `train_citation`.
- `loop-train.pg.test.ts` — **1/1 pass** against a throwaway
  Postgres 16 container (port 55435, removed afterwards; the
  backup drill's 55434 untouched): migrate applies steps 61–62;
  intake + immutability + a five-leaf run + a verifying citation
  hold over SQL; the stored record round-trips byte-identically.
  Its first run caught the jsonb-as-text defect (see SUMMARY);
  fixed at the boundary, re-run green. Without
  `SUBSTRATE_TEST_PG_URL` the suite skips, as the house pattern.
- The operator dry-run (`train-run.ts dry-run`) over the four FSM
  programs' closeout shapes: joint root `9064ac1f…`, four
  citations, `stored: false`, `submitted: false` — the record is
  `dry-run-record.json` in this folder. A Python port of UT-8's
  canonicalisation (ensure_ascii=False) reproduces the module's
  ultrathink leaf hash exactly (`d4cfc700…`).

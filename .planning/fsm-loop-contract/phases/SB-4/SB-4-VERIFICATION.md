# SB-4 VERIFICATION — The Shared HTIL Bus (F6) · SPE-45222

All commands run in `/root/wt/fsm-substrate` on the VPS on the
final tree (unless a step says otherwise). Exit codes are the
receipts.

## New behaviour

- `bun test packages/mcp-server/src/loop-htil-bus.test.ts` →
  the facade over the in-memory driver: ask shape + due from the
  loop-clock thresholds (default normal), fingerprint stability
  across case/whitespace/punctuation and option order, dedup
  attaching a second project's asker with no second event,
  no dedup onto answered questions, redaction refusing a
  credential-shaped question and persisting nothing, answers
  closing the item and refusing a second answer, the expiry
  sweep flipping only open-and-overdue rows, the queue's
  overdue finding for un-swept rows.
- `SUBSTRATE_TEST_PG_URL=<throwaway container> bun test
  packages/mcp-server/src/loop-htil-bus.pg.test.ts
  packages/mcp-server/src/loop-htil-bus.test.ts` → **17 pass,
  0 fail**: the same semantics against the Postgres driver on
  migration 58 (marker-namespaced rows; askers jsonb round-trip
  included).
- Board + brief: `bun test
  packages/mcp-server/src/loop-board.test.ts
  packages/mcp-server/src/loop-htil-bus.test.ts` → 36 pass,
  0 fail (queue/expired board queries print question, burn and
  askers; the expired board reads only flipped rows);
  `bun test packages/mcp-server/src/brief-loop-compose.test.ts
  packages/mcp-server/src/brief-loop-frontier.test.ts
  packages/mcp-server/src/brief.test.ts` → 42 pass, 0 fail
  (the `## HTIL` section renders with burn and askers, and the
  five ordered sections are unchanged).
- Admission/audit/reserved: `bun test
  packages/mcp-server/src/reserved-actions.test.ts
  packages/mcp-server/src/loop-mcp-schema.test.ts
  packages/mcp-server/src/admission.test.ts` → exit 0 (the three
  `loop.htil.*` actions pinned in the sorted reserved list);
  `bun test packages/audit/src/policy.test.ts` → 21 pass, 0 fail
  (`htil_queue` fail-open; `htil_ask`/`htil_answer` fail-closed).
- Migration contract: `bun test
  packages/mcp-server/src/index-store.migrate-contract.test.ts
  packages/mcp-server/src/index-store.migrate.test.ts` (with the
  bus suite) → 74 pass, 0 fail (58 versions; step 58 digest
  1f11d7bc9548…; `htil_questions` allowlisted with its reason);
  rollback-compat → exit 0 (step-58 row present).

## The TDZ incident, as evidence

- On the pre-fix tree, `bun test` (full) → 10,060 pass, **178
  fail, 173 errors**, the errors all
  `ReferenceError: Cannot access 'CORRELATION_ID_PATTERN' before
  initialization` at `loop-event.ts:58`.
- Control: the same failing files (`scripts/docs-eval.test.ts`,
  `scripts/loop-bench.test.ts`) pass on pristine checkouts of
  both origin/main (e7aa3515) and the branch base (1a1f966b).
- After the definition move (`loop-event.ts` owns it;
  `service.ts` imports + re-exports): the three script suites →
  66 pass, 0 fail; the anchor-run boundary suite → 4 pass,
  0 fail; the full gate below is green.

## Gate steps (the `bun run verify` set)

- First full run: FAIL at Typecheck — `bunx` not on PATH in the
  detached shell (the host has `bun`, no `bunx`); rerun with the
  `/tmp/sb4-bin/bunx` shim. Second run: test suite red (the TDZ
  incident + the ratchet, both above). Third run, final tree:
- `bun run verify` → **VERIFY_EXIT=0**: frozen-lockfile install
  ok; typecheck ok (32.1s; standalone `bunx tsc --noEmit` also
  exit 0); lint ok (0 warnings, 1 info — the same single info as
  the pre-change tree); **test suite 14,273 pass, 311 skip,
  0 fail** (460.7s; skips are the PG-gated suites, which CI runs
  against a scratch Postgres; SB-2's baseline was 14,252 pass —
  +21 net new); Python suites ok; repo locks ok; audit ok.
  (The suite rewrites `docs/backup-drill-timings.md` as a side
  effect; reverted before commit, as in SB-1/SB-2.)
- `bun run check:phase-close` → PC_EXIT=0: "4 lock files green;
  EVENT_KINDS unchanged at 12; SURFACES equals baseline plus
  reviewed additions plus substrate at 43."
- `bun scripts/code-ratchet.ts` → exit 0; json_parse_casts
  49 = 49 (it rose to 51 mid-phase and was brought back by
  removing the casts, never by raising the baseline).
- Biome on the touched files → no fixes, exit 0.

## Credential-hygiene check (the SB-2 lesson)

- `loop-htil-bus.test.ts` carries the redaction fixture; the
  uploaded file was verified on the VPS before its tests were
  trusted: `grep -c` for the fixture string = 2 (both
  occurrences on disk, no silent rewrite).
- The throwaway Postgres container's password was read from the
  container's own env into a shell variable for the test URL;
  it appears in no file, log line, or this document.

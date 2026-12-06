# SB-3 PLAN — Federated Conformance, Hosted (F3) · SPE-45219

Branch: `fsm/sb-3-federated-conformance` off the program branch.
One PR. Poteto-mode execution; verify-work is the gate (full
`bun run verify` + `check:phase-close` + ratchet on the final tree).

## Wave 1 — corpus format + corpus v1 in the registry (SB-3.1 · SPE-45248)

1. Registry extension in `loop-contract-registry.ts`:
   `CONTRACT_ARTEFACT_KINDS` gains `"corpus"`;
   `ContractCorpusRow` + driver methods
   `insertCorpus/getCorpus/listCorpora` on both drivers (in-memory
   + Postgres); facade `registerCorpus(input, actor?)` —
   `unknown_contract` when the contract has no registered version,
   publisher-digest recomputation with `digest_mismatch` refusal,
   redaction scan, emitter report with `artefact_kind: "corpus"`;
   `corpus(contractId, corpusVersion)` + `corpora(contractId)`
   reads. `publisherDigest(body)` exported from the registry
   module (sha256 of compact JSON of the body minus `digest`,
   published key order — documented as the publisher's rule).
2. Migration **59 `contract_corpora`** in `index-store.ts`
   (expand + down; PK (contract_id, corpus_version)); digests
   fixture regenerated; migration-contract allowlist reason;
   rollback-compat row.
3. The verified UT artefacts committed as fixtures
   (`loop-conformance.fixtures.ts`: corpus + contract + guards as
   parsed constants with their pinned digests — the bytes fetched
   from origin/main 2026-12-07, digests recomputed at fetch).
   Tests: registration round-trip (both drivers), digest-mismatch
   refusal, unknown-contract refusal, redaction refusal, emitter
   record shape; the fixture digests re-verified in-test under the
   publisher rule.

## Wave 2 — submission intake + hosted evaluation runner (SB-3.2 · SPE-45250)

4. `loop-conformance.ts`: table-shape validation (lifecycles +
   transitions in the contract artefact shape), the pure evaluator
   `evaluateTable(table, corpus)` implementing the CONTEXT's
   proven semantics, per-walk results with reasons.
5. Migration **60**: `conformance_submissions` +
   `conformance_verdicts`; driver (Postgres + in-memory); facade
   `Conformance` — `submitTable` (shape validation, declared
   digest verified under the publisher rule when present,
   redaction scan, `loop.conformance.submit` event),
   `evaluate(submissionId, corpusRef)` (loads the corpus from the
   registry, runs the evaluator, stores the verdict,
   `loop.conformance.verdict` event with outcome + failing walk
   ids), `verdicts(filter)` / `submission(id)` reads.
   `ConformanceError` rules: bad_request | not_found |
   digest_mismatch | redaction_refused | io.
6. Reserved actions `loop.conformance.submit` /
   `loop.conformance.verdict` in `reserved-actions.ts` (+ pinned
   list test) and `docs/event-vocabulary.md`.
7. Tests: the evaluator against the real corpus fixture —
   reference table **130/130 pass**; the broken fixture (reference
   minus `completed --cleanup--> cleaned-up`) fails with the
   cleanup walks named; substrate's mapped table (built in the
   seed module, wave 3) yields its honest verdict with the
   expected failing families (HTIL, paused/restore, recordAudit);
   submission intake refusals (bad shape, digest mismatch,
   redaction); pg suite for both drivers.

## Wave 3 — verdicts ledgered + board findings (SB-3.3 · SPE-45252)

8. MCP tools in `mcp.ts`: `conformance_submit`,
   `conformance_evaluate` (write), `conformance_verdicts`,
   `conformance_corpus` (read); admission classes in
   `admission.ts`; audit decisions in `packages/audit/src/policy.ts`
   (reads fail-open, writes fail-closed).
9. Board: `boardConformanceFailures` + BoardQueryId
   `"conformance-failures"` in `loop-board.ts` — failing verdicts
   with project, table, corpus digest, walks passed/total, and
   the first failing walk printed (id, kind, reason, steps).
10. `loop-conformance-seed.ts` (the three seed artefacts: corpus
    registration inputs, the reference submission, substrate's
    mapped table + its registry mappings + declared omissions)
    and operator-run `conformance-seed-run.ts` (register
    `loop-contract` v1.0 with its admission declared, register
    corpus v1, register the mappings, submit + evaluate both
    tables; prints every verdict). Shipped, not run against
    production (SB-1/SB-4 precedent).
11. Board + MCP schema tests extended; docs: event-vocabulary
    conformance section (in wave 2), runbook rollback rows for
    steps 59–60 (waves 1–2).

## Verify (phase gate)

- Wave suites per wave (registry, conformance unit + pg, board,
  brief-unaffected, admission, audit, reserved-actions,
  migrate-contract) — all exit 0.
- `bunx tsc --noEmit` exit 0; Biome on touched files exit 0.
- `bun run verify` VERIFY_EXIT=0 on the final tree (full suite;
  baseline 14,273 pass / 0 fail at SB-4 close).
- `bun run check:phase-close` exit 0 (EVENT_KINDS stays 12;
  SURFACES stays 43).
- `bun scripts/code-ratchet.ts` exit 0 (no counter above baseline;
  jsonb reads narrow from `unknown`, never `JSON.parse(...) as`).
- The fixture-integrity check: the committed fixtures' digests
  recomputed on the VPS under the publisher rule before their
  tests are trusted (the SB-2 lesson, applied to data).

## Ship

- SUMMARY.md + VERIFICATION.md in this folder (not-done stated:
  signed local runs not built; siblings' verdicts are their
  programs'; the seed is not run against production).
- PR via `gh` on the VPS; Greptile skipped + recorded; merge only
  on all-green CI. Linear subs → Done as they complete, SPE-45219
  at merge; Notion mirrors updated; RUNLOG entry; program branch
  fast-forwarded; phase branch deleted; throwaway PG container
  removed.

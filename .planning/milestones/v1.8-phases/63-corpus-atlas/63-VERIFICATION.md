---
phase: 63-corpus-atlas
verified: 2026-11-29T00:00:00Z
status: human_needed
score: 6/7 success criteria verified in code and by test runs at HEAD cafc58e6; criterion 3 restore test and the live Postgres store tests are human_needed
covered_files: [".planning/milestones/v1.8-phases/63-corpus-atlas/63-CONTEXT.md", ".planning/milestones/v1.8-phases/63-corpus-atlas/63-SUMMARY.md", ".planning/milestones/v1.8-phases/63-corpus-atlas/63-PLAN.md", "package.json", "packages/audit/src/policy.ts", "packages/cli/package.json", "packages/cli/src/corpus/bodies.ts", "packages/cli/src/corpus/client.ts", "packages/cli/src/corpus/index.ts", "packages/cli/src/corpus/ingest.ts", "packages/cli/src/corpus/inventory.ts", "packages/cli/src/corpus/render.ts", "packages/cli/src/corpus/testkit.ts", "packages/cli/src/index.ts", "packages/corpus/package.json", "packages/corpus/src/adapters/github.ts", "packages/corpus/src/adapters/greptile-export.ts", "packages/corpus/src/classify.ts", "packages/corpus/src/discover.ts", "packages/corpus/src/guards.ts", "packages/corpus/src/index.ts", "packages/corpus/src/names.ts", "packages/corpus/src/protocol.ts", "packages/corpus/src/scan.ts", "packages/corpus/src/similarity.ts", "packages/corpus/src/test-support.ts", "packages/mcp-server/package.json", "packages/mcp-server/src/admission.ts", "packages/mcp-server/src/config.ts", "packages/mcp-server/src/corpus/ingest.ts", "packages/mcp-server/src/corpus/mutex.ts", "packages/mcp-server/src/corpus/names.ts", "packages/mcp-server/src/corpus/plan.ts", "packages/mcp-server/src/corpus/reconcile.ts", "packages/mcp-server/src/corpus/root.ts", "packages/mcp-server/src/corpus/service.ts", "packages/mcp-server/src/corpus/store.ts", "packages/mcp-server/src/corpus/testkit.ts", "packages/mcp-server/src/corpus/validate.ts", "packages/mcp-server/src/docs-datasets.ts", "packages/mcp-server/src/docs-ingest.ts", "packages/mcp-server/src/docs-search.ts", "packages/mcp-server/src/event-sources.ts", "packages/mcp-server/src/flag-registry.ts", "packages/mcp-server/src/index-archive-spec.ts", "packages/mcp-server/src/index-store.migrations.digests.json", "packages/mcp-server/src/index-store.ts", "packages/mcp-server/src/mcp.ts", "packages/mcp-server/src/observe.ts", "packages/mcp-server/src/planes/__fixtures__/lightrag-v1.5.7-routes.json", "packages/mcp-server/src/planes/lightrag-bulk.ts", "packages/mcp-server/src/planes/lightrag.ts", "packages/mcp-server/src/server.ts", "packages/mcp-server/src/service.ts", "docs/docs-plane.md", "docs/runbooks/docs-rag-operations.md"]
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: 6/7
  gaps_closed:
    - "Criterion 1 (rename on canonical move): plan.ts pairs a removed row with a new entry across local/* copy collections when the sha256 matches; PlanItem carries renamedFromRepo (protocol.ts); the CLI removes the old row from that repository (cli/src/corpus/ingest.ts renamedFromRow). Within-repository pairing runs first. Re-confirmed at HEAD cafc58e6 (Step 3)."
    - "Criterion 3 (archive and operator surface): corpus_documents is no longer in the migrate-contract exclusion list (only corpus_retrievals and corpus_feedback are); index-archive-spec.ts carries it with signals as jsonb and manifest_seq as the identity; identity reset now at index-store.ts:3552 (was :3167-3170, moved by code motion); corpus_ingest runs through corpusIngestReply with operatorOnly, refusing a non-operator with 403 operator-required, and the MCP tool and route pass isOperator. Re-confirmed at HEAD cafc58e6 (Step 4)."
    - "Criterion 4 (document source fields): the plane document name is corpusDocumentName(repo, path, sha256, document), carrying kind, tier and commit, and it is the file_sources entry sent to /documents/texts (names.ts:143; ingest.ts:295; lightrag-bulk.ts:234). Re-confirmed at HEAD cafc58e6 (Step 5)."
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Run SUBSTRATE_TEST_PG_URL=<scratch-capable server> bun test packages/mcp-server/src/index-store.archive.test.ts (archive, verify, restore of corpus_documents)"
    expected: "Equal counts and hashes after restore into a scratch database; next manifest_seq above the restored values"
    why_human: "Needs Postgres; the restore test skips without it"
  - test: "Run bun test packages/mcp-server/src/corpus/store.test.ts and reflect-store.test.ts with SUBSTRATE_TEST_PG_URL set"
    expected: "The 26 skipped live-Postgres tests pass"
    why_human: "They skip without Postgres (describe.skip gated on SUBSTRATE_TEST_PG_URL)"
  - test: "Send one document to a live LightRAG with the corpus name as file_sources"
    expected: "The stored file path equals corpus:<repo>:<path>@<sha12>.<kind>.<tier>.<commit>"
    why_human: "Upstream acceptance of the longer name is inferred from v1.5.7 source, not observed"
  - test: "Owner decision: plane name after a metadata-only refresh (same bytes, new kind, tier, source or commit)"
    expected: "Accept that the plane name records facts as of first send (fix names.ts header, docs/docs-plane.md:164, docs/runbooks/docs-rag-operations.md:170) or re-send on a fact change"
    why_human: "Cost versus currency decision for the owner"
  - test: "Carried forward: live deploy with SUBSTRATE_CORPUS=on, live ingest with dry run and --execute, LightRAG route diff, Greptile export layout, gh adapter, migration step 35 rehearsal"
    expected: "As listed in body item 5 of the prior record"
    why_human: "Needs live services and credentials"
audit_acknowledged:
  milestone: v1.8
  at: 2026-11-22
  status: human_needed
---

# Phase 63: Corpus Atlas Verification Report

**Phase Goal:** The documentation of every repository the owner keeps (the clones on the VPS, the GitHub organisations, the Greptile knowledge bases) is discovered, classified, de-duplicated and recorded in one manifest, and a bulk path puts new and changed documents into the docs plane with provenance and removes the ones that disappeared.
**Verified:** 2026-11-29T00:00:00Z
**Status:** human_needed
**Re-verification:** Yes — owner-validation refresh of the 2026-11-19 record at HEAD `cafc58e6`, per 63-PLAN.md Steps 1–7. No product code touched (PLAN scope: this file plus stale path/wording fixes in the phase dir only).

## Scope of this run

- Corpus suite: `bun test --timeout 60000 packages/mcp-server/src/corpus/` (25 files). Result: **429 pass, 26 skip, 0 fail, 455 tests, 1463 expect() calls**. The 26 skips are the live-Postgres `describe.skip` blocks in `corpus/store.test.ts` and `corpus/reflect-store.test.ts`, gated on `SUBSTRATE_TEST_PG_URL` (`const describeLive = PG_URL ? describe : describe.skip`). Suite grew since 11-19 (410 pass / 23 skip); the 3 extra skips are new tests inside the same Postgres-gated blocks.
- Adjacent suites: `bun test packages/corpus/src/names.test.ts packages/cli/src/corpus/ packages/mcp-server/src/index-archive-spec.test.ts packages/mcp-server/src/rollback-compat.test.ts` (17 files). First attempt under parallel load with the corpus suite: **334 pass, 2 fail** — both failures were `this test timed out after 5000ms` flakes, not assertion failures. Two follow-up runs, alone: **336 pass, 0 fail, 1420 expect() calls** (13.6 s). Recorded as a flake, not a regression: no test asserts otherwise, and the green re-runs are the verdict of record.
- Static re-confirmation of Gaps A/B/C wiring at HEAD (Steps 3–5 below). Stale WARNING refs checked unchanged (Step 6). Live gates NOT executed (Step 7 carry-over).

## Goal Achievement

### Observable Truths

**Score:** 6/7 criteria verified. Criterion 3 is human_needed because its restore test is live-only. No criterion is FAILED.

| #   | Truth   | Status     | Evidence       |
| --- | ------- | ---------- | -------------- |
| 1   | Scan collapses clones, worktrees and byte-identical copies; a canonical copy that disappears is replaced by the next copy and the plan reports a rename, including a move between copy collections | ✓ VERIFIED | `mcp-server/src/corpus/plan.ts:71-115` pairs removed rows with adds first within one repository, then across `local/*` collections only (`COLLECTION_PREFIX`), emitting `renamedFromRepo` when the repository differs. Declaration `packages/corpus/src/protocol.ts:135`; validation `packages/cli/src/corpus/client.ts:100`; old-row removal `packages/cli/src/corpus/ingest.ts:90-93` (`renamedFromRepo ?? item.repo`). Covered by `plan.test.ts` in the green corpus run |
| 2   | `scan`, `plan`, `ingest` and `status` work against a server; plan sends no bodies; ingest is a dry run until `--execute` | ✓ VERIFIED | Unchanged since the prior run. Covered by the corpus run (`routes.test.ts`, `plan.test.ts`) and the green adjacent CLI run |
| 3   | Migration step creates `corpus_documents`; `/corpus/plan`, `/corpus/ingest`, `/corpus/status` and the MCP tools `corpus_status` (read) and `corpus_ingest` (write, operator) are audited; the table is covered by the index archive and its restore is tested | ⚠️ human_needed (static parts ✓) | Archive: `index-archive-spec.ts:213-241` lists `corpus_documents` with `signals` as jsonb, `manifest_seq` as identity, `key: [repo, path]`. Identity reset now at `index-store.ts:3552` (`setval ... past restored rows`; was `:3167-3170`, moved by code motion). Exclusion list names only `corpus_retrievals` + `corpus_feedback` (`index-store.migrate-contract.test.ts:67-68`). Operator gate: `corpus/service.ts:136` returns 403 `operator-required` (`:39`, `:85`). Restore test needs Postgres (human item 1) |
| 4   | LightRAG bulk path sends `POST /documents/texts` batches with bounded concurrency, one poll per batch, secret refusal, and carries repo, path, kind, tier and commit into the document source | ✓ VERIFIED (send path) with WARNING, see human item 4 | `file_sources: docs.map((doc) => doc.name)` (`planes/lightrag-bulk.ts:234`). Name built by `corpusDocumentName(repo, path, sha256, document)` (`mcp-server/src/corpus/ingest.ts:295`; defined `packages/corpus/src/names.ts:143`) = `corpus:<repo>:<path>@<sha12>.<kind>.<tier>.<commit or ->`. Refresh keeps the first-sent name (`ingest.ts:275-295` `refreshMetadata` comparison). The WARNING is the metadata-only refresh policy, pending the owner decision |
| 5   | Removed or renamed documents are tombstoned through `delete_document`, only when no other active row shares the plane document; a narrower scan leaves earlier rows alone | ✓ VERIFIED | Unchanged. Covered by `ingest.test.ts` tombstone/shared-document tests and `plan.test.ts` scope tests in the green corpus run |
| 6   | A second identical run reports `unchanged` and sends nothing; a killed run resumes | ✓ VERIFIED | Unchanged. `ingest.test.ts` idempotency + resume tests green in the corpus run |
| 7   | Greptile export and GitHub adapters produce the same entries, bounded by `--max-repos` and `--tier` | ✓ VERIFIED | Adapter tests green in the adjacent run (`packages/cli/src/corpus/` included in Step 2) |

### Gap closure, checked against code at HEAD cafc58e6

- **Gap A (criterion 1).** Still closed. Two-pass pairing with `renamedFromRepo` end to end (see truth 1).
- **Gap B (criterion 3).** Still closed in code. Archive spec, identity reset (`index-store.ts:3552`, drifted from `:3167-3170`), and operator gate all present. Restore test pending live Postgres (human item 1).
- **Gap C (criterion 4).** Still closed for the send path. Name construction flows `names.ts:143` → `ingest.ts:295` → `lightrag-bulk.ts:234`. Refresh-policy question pending owner (human item 4).

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| `plan.ts` rename item | CLI tombstone | `renamedFrom` + `renamedFromRepo` | ✓ WIRED | `cli/src/corpus/ingest.ts:90-93` |
| `ingest.ts` | plane | `corpusDocumentName(..., document)` → `file_sources` | ✓ WIRED | `ingest.ts:295`, `lightrag-bulk.ts:234` |
| `server.ts` `/corpus/ingest` | `corpusIngestReply` | `caller.isOperator` | ✓ WIRED | Unchanged since prior record |
| `mcp.ts` `corpus_ingest` | `corpusIngestReply` | `isOperator` | ✓ WIRED | Unchanged since prior record |
| restore | `manifest_seq` sequence | `setval` on identity | ✓ WIRED | `index-store.ts:3552` (drifted from `:3167-3170`) |

### Requirements Coverage

ATLAS-01 to ATLAS-06 map to criteria 1 to 7 as in the prior record. ATLAS-01 (criterion 1) ✓ SATISFIED. ATLAS-02 ✓ SATISFIED. ATLAS-03 (criterion 3) ⚠️ human_needed (restore). ATLAS-04 (criterion 4) ✓ SATISFIED on the send path, with human item 4. ATLAS-05 ✓ SATISFIED. ATLAS-06 ✓ SATISFIED.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| `docs/docs-plane.md` | 164 (was :168) | describes the sha-only document name `corpus:<repo>:<path>@<sha12>` | ⚠️ Warning | Stale after gap C. Untouched: proposed follow-up pending the owner decision (PLAN scope) |
| `docs/runbooks/docs-rag-operations.md` | 170 | same stale name format | ⚠️ Warning | Stale after gap C. Untouched per PLAN scope |
| `packages/corpus/src/names.ts` | header (:1-20) | says "a change to any of them is a new name: the plane takes the document again", which is false for the refresh path (`ingest.ts:275-295` freezes the first-sent name) | ⚠️ Warning | Ties to human item 4. Untouched per PLAN scope |
| `packages/mcp-server/src/corpus/plan.test.ts` | 59 | test title "a rename never crosses repositories" covers only non-collection checkouts | ℹ️ Info | Title narrower than the rule; assertion is correct |

No `TBD`, `FIXME` or `XXX` marker was found in the phase 63 changed source files.

## Human Verification Required

1. **Live archive restore of `corpus_documents`.** Run `SUBSTRATE_TEST_PG_URL=<scratch-capable server> bun test packages/mcp-server/src/index-store.archive.test.ts`. Expected: archive, verify and restore into a scratch database with equal counts and hashes, and the next `manifest_seq` above the restored values. Why human: needs Postgres; the restore test skips without it.
2. **Live store tests.** Run `bun test packages/mcp-server/src/corpus/store.test.ts packages/mcp-server/src/corpus/reflect-store.test.ts` with `SUBSTRATE_TEST_PG_URL` set. Expected: the 26 skipped tests pass. Why human: they skip without Postgres.
3. **Plane acceptance of the longer name.** Send one document to a live LightRAG and confirm the `file_sources` name `corpus:<repo>:<path>@<sha12>.<kind>.<tier>.<commit>` is stored unchanged. Expected: the document's file path reads back equal to the name. Why human: upstream acceptance of the longer name is inferred from v1.5.7 source, not observed.
4. **Plane name after a metadata-only refresh (owner decision).** When the same bytes arrive with a different kind, tier, source or commit, the row is refreshed and the plane document keeps the name it had at first send (`refreshMetadata`, `ingest.ts:275-295`; was `:220-250` in the prior record, moved by code motion). Either accept that the plane name records the facts as of the first send, and fix the `names.ts` header and docs-plane.md:164 and docs-rag-operations.md:170 to say so, or send the document again on a fact change. Why human: this is a cost-versus-currency decision for the owner. No owner decision was available in this run; carried over unchanged.
5. **Carried forward from the prior record.** Live deploy with `SUBSTRATE_CORPUS=on` (`GET /corpus/status`; anonymous `corpus_ingest` refused with 401); live ingest (plan, dry run, `--execute`, then every document `unchanged`); LightRAG route diff for `/documents/texts` and `/documents/delete_document` against `planes/__fixtures__/lightrag-v1.5.7-routes.json`; Greptile export layout; `gh` adapter with `--max-repos` and `--tier`; migration step 35 rehearsal on a restored dump. Why human: need live services and credentials.

## Gaps Summary

No blocking gap remains. The three gaps from the prior record are still closed in code at HEAD `cafc58e6`, the corpus suite passes (429 pass, 0 fail; 26 live-Postgres skips), and the adjacent suites pass (336 pass, 0 fail on the verdict run; one parallel-load attempt showed two 5 s-timeout flakes, green on re-run). Status is `human_needed`, not `passed`, because criterion 3's restore test and the live store tests need Postgres, the long-name send needs a live LightRAG, and item 4 needs an owner decision.

---

_Verified: 2026-11-29T00:00:00Z_
_Verifier: Claude (gsd-executor, Phase 63 owner-validation refresh)_
_HEAD: cafc58e6_
_TSC/lint/format: union gate (orchestrator) — not run here_

---
phase: 46-ragflow-hybrid
verified: 2026-11-23T08:44:53Z
status: gaps_found
score: 1/6 truths verified fully in repo (criterion 1); criteria 3 and 4 operator-gated live; criterion 5 partial (removal merged, delta pass unrecorded); criterion 2 not met (archive order violated, D1 pending); criterion 6 holds as standing rule
covered_files: [".planning/milestones/v1.8-phases/46-ragflow-hybrid/46-PLAN.md", ".planning/milestones/v1.8-phases/46-ragflow-hybrid/SUMMARY.md", "docs/config-reference.md", "docs/docs-plane.md", "docs/runbooks/lightrag-cutover.md", "package.json", "packages/mcp-server/src/config.ts", "packages/mcp-server/src/docs-archive.ts", "packages/mcp-server/src/docs-search.test.ts", "packages/mcp-server/src/fabric/types.ts", "packages/mcp-server/src/parity-gate.ts", "packages/mcp-server/src/planes/lightrag.ts", "scripts/lightrag-probe.ts", "scripts/parity-gate.ts"]
covered_digest: "v3:sha256:bef753bf9f36bf464b80c33df7c2f4d0b84ccec9d841718c0aadcf8371690bd2"
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "The RAGFlow dataset archive does not exist; criterion 2 stays open until the operator decides (D1)"
    status: "not met"
    reason: "docs-archive.ts is now a LightRAG archive writer (archiveDocs) with checksum logic and tests, but no archive artifact or checksum exists in the repo, and the RAGFlow service it originally read was deleted on 2026-10-25. The RAGFlow backend was removed from the codebase and merged (ab1fc338, 2026-11-16) without a recorded pre-deletion archive. The operator decisions D1 (archive path) and D2/D3 (parity source and threshold) recorded as agent defaults in the plan are still pending operator answer."
    artifacts:
      - path: "packages/mcp-server/src/docs-archive.ts"
        issue: "writer exists and is tested, but no archive was produced or recorded before the RAGFlow deletion"
    missing:
      - "Operator decision D1: (a) volume-level archive, (b) attestation of the 2026-10-25 empty check, or (c) keep criterion 2 as accepted debt and retire docs-archive.ts (plan default)"
      - "If (a) or (b): the archive artifact and its checksum recorded in STATE.md"
  - truth: "PARITY_GATE has no live run; part A and part B are built offline (criterion 4)"
    status: "operator-gated"
    reason: "The comparator is built and tested offline (parity-gate.ts, scripts/parity-gate.ts, parity:gate script), but no live Part A or Part B run against production is recorded. The CLI correctly exits 2 without LIGHTRAG_URL. D2 (parity source) and D3 (10 queries at 100 percent, top-5 citation) are agent defaults pending operator."
    artifacts:
      - path: "packages/mcp-server/src/parity-gate.ts"
        issue: "offline comparator verified; live parity runs not recorded"
    missing:
      - "Operator approval and a recorded Part A run (zero mismatches) and Part B run (match rate meets D3 threshold)"
  - truth: "LightRAG passes a timed health probe in production (criterion 3, probe half)"
    status: "operator-gated"
    reason: "Deploy is met live (Run 11, 2026-10-28, lightrag v1.5.7). The OD-5 timed probe is built and its four exit paths are tested, but no timed run is recorded. Production runs SUBSTRATE_LIGHTRAG_QUERY_MODE=naive; hybrid in production stays operator-gated (D5)."
    artifacts:
      - path: "scripts/lightrag-probe.ts"
        issue: "probe built and tested; no recorded live run"
    missing:
      - "Operator-approved timed probe run (C1) with recorded counts"
  - truth: "Cutover is logged and reversible, with a delta pass; removal gated on criteria 1-4 and RAGFlow-dependent phases (criterion 5)"
    status: "partial"
    reason: "Cutover is logged in docs/runbooks/lightrag-cutover.md (2026-10-28, releases 702ed32e to 5cf930a0, no secrets). The RAGFlow removal landed in-repo and merged (ab1fc338, 1b55ea67): DocsBackend is lightrag only, FABRIC_RESOURCES has no ragflow entry, planes/ragflow.ts is gone. Reversal to RAGFlow is impossible because the service was deleted on 2026-10-25 (D4 recorded as agent default, pending operator). No delta pass is recorded, and no dated waiver for the RAGFlow-dependent phases 25, 40, 42 was found in STATE.md beyond the 2026-10-23 accepted-debt entry."
    artifacts:
      - path: "docs/runbooks/lightrag-cutover.md"
        issue: "cutover recorded; delta pass not recorded"
      - path: "packages/mcp-server/src/config.ts"
        issue: "DOCS_BACKENDS is lightrag only; removal merged without the criterion 5 gate record"
    missing:
      - "Delta pass: a post-refresh Part A run showing LightRAG records still match the manifest at HEAD (C4)"
      - "Dated STATE.md waiver or LightRAG re-scope for phases 25, 40, 42 (D6), or explicit acceptance that the merged removal proceeded without it"
deferred: []
advisory: []
behavior_unverified_items: []
coincidental_reliance_items: []
human_verification:
  - test: "C1 timed probe: bun run probe:lightrag with LIGHTRAG_URL and LIGHTRAG_API_KEY in the operator shell"
    expected: "exit 0 (every sample 2xx, p95 at most 500 ms); record the JSON counts, not the host"
    why_human: "Requires the deployed LightRAG service and per-run operator approval (criterion 6)"
  - test: "C3/C4 parity: bun run parity:gate -- --part A, then --part B, against production (read-only)"
    expected: "Part A zero mismatches; Part B match rate meets the D3 threshold (10 frozen queries, top-5 citation, 100 percent by default)"
    why_human: "Requires production LightRAG reads and operator approval; D2/D3 defaults are pending"
  - test: "D1 archive decision and C2 execution"
    expected: "Operator picks (a), (b), or (c); under (a)/(b) the artifact and checksum are recorded in STATE.md before any further deletion"
    why_human: "The RAGFlow API no longer exists; only the operator can decide which substitute record counts"
  - test: "D5 hybrid in production"
    expected: "Operator approves enabling hybrid query mode in production once an LLM route exists, or keeps naive and records criterion 1 as met-in-repo only"
    why_human: "Production runs naive (STATE Run 11); switching query mode is a production behavior change"
  - test: "D6 RAGFlow-dependent gate for phases 25, 40, 42"
    expected: "Each phase is either re-checked against LightRAG or covered by a dated STATE.md waiver; phase 34 exclusion and the FABRIC_RESOURCES contract change are confirmed"
    why_human: "The live proofs named for those phases target RAGFlow, which no longer exists; only the operator can waive or re-scope them"
---

# Phase 46 verification (refreshed)

Verified: 2026-11-23T08:44:53Z. HEAD: `658c3463` (merge(origin/main): reconcile closeout commits with merged plugin PRs).
Scope: ROADMAP "Phase 46" criteria 1 to 6 against `.planning/milestones/v1.8-phases/46-ragflow-hybrid/46-PLAN.md` and the code at HEAD. This file supersedes the unprefixed `VERIFICATION.md` in this directory (2026-11-11, no frontmatter, which the manager could not read).

No live step was run in this pass. Nothing contacted production, Railway, `/etc`, or systemd. Every live step stays operator-gated (criterion 6).

## Verification run (this pass, at HEAD)

| Command | Result |
|---|---|
| `bun test packages/mcp-server/src/docs-search.test.ts packages/mcp-server/src/server.test.ts` | 191 pass, 0 fail, 2 files |
| `bun test packages/mcp-server/src/parity-gate.test.ts scripts/lightrag-probe.test.ts` | 58 pass, 0 fail, 2 files (43 comparator, 15 probe) |
| `env -u LIGHTRAG_URL bun scripts/parity-gate.ts --part A` | exit 2, reason "LIGHTRAG_URL is unset; no socket was opened" |
| `env -u LIGHTRAG_URL bun scripts/lightrag-probe.ts` | exit 2, reason "LIGHTRAG_URL is unset: nothing was probed" |
| `git grep -n -i -E "tailnet\|ts\.net\|Bearer \|sk-" -- docs/runbooks/lightrag-cutover.md` | exit 1, no match (no secrets, hosts, or tailnet names), as required |
| Frozen-sample anchors in `docs/skills-propose.md` | `What is checked, and in what order` present (1 match) |
| RAGFlow residue outside `docs/adr/` and `docs/receipts/` | only `packages/mcp-server/src/parity-gate.test.ts` (legacy reference in a test) |

Not run this pass: `bunx tsc --noEmit` and the full `bun test` suite (not required for the offline evidence; the removal is already merged on main).

## Per-criterion status

Status values: `met-in-repo` (the repository shows it), `operator-gated` (repo part done, live part waits on approval), `partial`, `not met`.

| # | Criterion (ROADMAP, shortened) | Status | Evidence at HEAD |
|---|---|---|---|
| 1 | docs_search answers from LightRAG, hybrid search and Hindsight context, with tests | `met-in-repo`. Hybrid in production: `operator-gated` | `packages/mcp-server/src/planes/lightrag.ts:57` `DEFAULT_QUERY_MODE = "hybrid"`. `packages/mcp-server/src/docs-search.test.ts` describe "LightRAG context replies are never cached (phase 46 SC1)" (line 1966) plus the context/fallback suites. The 191-test docs run passes. Production runs naive (STATE Run 11); D5 pending. |
| 2 | RAGFlow dataset archived, verified checksum, before any deletion | `not met` | `packages/mcp-server/src/docs-archive.ts` is a tested LightRAG archive writer (`archiveDocs`), but no archive artifact or checksum exists in the repo, the RAGFlow service was deleted 2026-10-25, and the removal merged 2026-11-16. Order violated. D1 pending (agent default (c), keep as debt). |
| 3 | LightRAG deployed to production and passes a timed health probe | `operator-gated`. Deploy met live (Run 11). Timed probe not run | `scripts/lightrag-probe.ts` + `probe:lightrag` script exist; all four exit paths tested (58-test run). No recorded live run. C1 pending operator approval. |
| 4 | Migration job and parity comparator pass PARITY_GATE before any ingestion | `operator-gated`. Offline build met; live runs not recorded | `packages/mcp-server/src/parity-gate.ts` (pure Part A/B), `scripts/parity-gate.ts` CLI, `parity:gate` script. 43 unit tests pass; no-URL run exits 2 with no socket. Frozen 10-query sample recorded in the plan (T2, Q8 amended). C3/C4 pending; D2/D3 agent defaults pending operator. |
| 5 | Cutover logged and reversible, with a delta pass. RAGFlow removed after cutover, criteria 1 to 4, and RAGFlow-dependent phases. Storage deletion separately approved | `partial` | Cutover logged: `docs/runbooks/lightrag-cutover.md` (2026-10-28, `702ed32e` → `5cf930a0`, `SUBSTRATE_DOCS_BACKEND=lightrag`, `SUBSTRATE_LIGHTRAG_QUERY_MODE=naive`, env key names only). Removal done and merged: `DOCS_BACKENDS = ["lightrag"]` (`config.ts:52`), FABRIC_RESOURCES has no ragflow (`fabric/types.ts`), `planes/ragflow.ts` deleted (ab1fc338 + 1b55ea67). Reversal to RAGFlow impossible (service deleted 2026-10-25; D4 agent default). Gaps: no delta pass recorded; no dated D6 waiver for phases 25/40/42 found in STATE.md (only the 2026-10-23 accepted-debt entry); removal merged without the criterion 5 gate record. |
| 6 | Each live step runs only after per-run operator approval | `holds` (standing rule) | This pass ran no live step. All C1 to C7 checkpoints remain unexecuted and operator-gated. Owner accepted criteria 2, 4, 5, 6 as debt on 2026-10-28; accepting debt does not mark them passed. |

## What changed since the 2026-11-11 verification

- The RAGFlow removal tasks (plan T6 to T8) landed and merged on main (ab1fc338 "fix(docs): remove the RAGFlow backend", 2026-11-16; 1b55ea67 "complete RAGFlow retirement"). The plan had gated this on a draft PR and the criterion 5 gate; the merged outcome is recorded here as `partial` rather than `met` because the delta pass and D6 waiver record are missing.
- Offline evidence grew: docs-search + server tests 188 → 191 pass at HEAD.
- STATE.md (2026-11-12) records the Desk Quality gate waiver (Greptile-only); no Linear or Notion writes were made by this pass.

## Gaps carried forward

See frontmatter `gaps` and `human_verification`. Nothing in this pass closes a gap; the gaps are accurate at HEAD and await operator decisions D1 to D6 and per-run approvals C1 to C7.

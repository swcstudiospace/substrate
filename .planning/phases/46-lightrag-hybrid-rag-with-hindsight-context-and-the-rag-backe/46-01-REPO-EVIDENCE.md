# Phase 46 Plan 46-01 — Repo evidence (wave 1, no live steps)

Recorded 2026-12-10 on branch `feat/wave-a-fabric`. Outcomes and counts
only — no hostnames, tailnet addresses, keys, or env values.

## Task 1 — Criterion-1 repo proof (docs_search hybrid + context)

Locked semantics observed on this branch:

- `DEFAULT_QUERY_MODE = "hybrid"` — `packages/mcp-server/src/planes/lightrag.ts:58`.
- Opt-in context attach `input.context === true` — `packages/mcp-server/src/service.ts:7401`
  (CONTEXT cited 7382; line drift +19, semantics unchanged).
- `searchReplyStorable` — `packages/mcp-server/src/docs-search.ts:231`.
- `lightragFallback` — `packages/mcp-server/src/docs-search.ts:860`.

Automated check (verbatim from plan):

```
bun test packages/mcp-server/src/docs-search.test.ts -t "docs_search context uses issued live authority"
```

Result: **24 pass, 0 fail, 69 filtered out, 156 expect() calls, exit 0.**
Criterion 1 is repo-verified by this suite only; a live hybrid answer
additionally needs the 46-02 canary (which did not pass — see
`46-02-CANARY-EVIDENCE.md`). No live claim is made here.

## Task 2 — RAG-dependent confirmation + ragflow remainder (criterion 5 input)

Automated check (verbatim from plan), observed:

- `ls packages/mcp-server/src/planes/ | grep -i ragflow` → no matches
  (`grep` exit 1). No `ragflow*.ts` plane file on this branch.
- `DOCS_BACKENDS = ["lightrag"] as const` — `packages/mcp-server/src/config.ts:52`.
- `grep -rli "ragflow" .planning/milestones --include="VERIFICATION.md"` →
  6 files: phases 42, 46 (archived lightrag-hybrid), 46 (archived
  ragflow-hybrid), 51, 56, 76 (paths in table below).
- Remaining `ragflow` hits in `packages/mcp-server/src/` (case-insensitive,
  `*.ts`): only `packages/mcp-server/src/parity-gate.test.ts` (test reads an
  archived plan path). No production ragflow code remains.

Per-phase classification (from each VERIFICATION.md on this branch):

| Phase | VERIFICATION status | ragflow hits | Classification | Blocks 46-03 removal? |
|---|---|---|---|---|
| 25-docs-search-and-ingest-ragflow | `human_needed`, 7/9 rehearsal scope; live G1–G4 operator-gated, not run | 19 | Historical/live-gated: named live RAGFlow checks never run | Yes — not confirmed passing live |
| 42-skill-card | `human_needed`, 2/2 in-repo (fake plane); live fast-forward proof operator-gated | 7 | Fake-only in-repo; live dataset proof pending | Yes — not confirmed passing live |
| 51-enterprise-fabric | `human_needed`, 2/2 in-repo; live checks pending | 1 | Historical mention (live GETs incl. legacy backend listed as reads) | Yes — live items pending |
| 76-telemetry-buffer-dead-letter | `human_needed`, 2/2 in repo | 1 | Historical mention (records the backend-removal commit) | Yes — status is human_needed |
| 56-lightrag-contract | `passed`, 7/7 in repo vs upstream source; live check operator-gated | 2 | LightRAG contract phase; legacy-name mentions only | Live check still operator-gated |
| 46-lightrag-hybrid (archived) | `human_needed`, 1/6 in-repo (criterion 1) | 18 | This phase's predecessor; criteria 2/4/5 NOT MET there | Yes — superseded by this phase, not passing |
| 46-ragflow-hybrid (archived) | passed in-repo (fake); live behaviour unattested, not run | several | Retired predecessor, fake-only | Historical only |
| 40-docs-memory | `human_needed`, 2/3 | 0 | Not ragflow-named in VERIFICATION | Operator-gated criterion 2 remains |

Verdict: no VERIFICATION-named phase is confirmed passing against a live
backend. The 46-03 removal task stays blocked until each live dependency
above is confirmed under its own checkpoint. No removal is claimed here.

## Task 3 — Comparator / migration / probe / archive, offline

- `FROZEN_SAMPLE` `packages/mcp-server/src/parity-gate.ts:177-188` equals the
  plan's frozen Q1–Q10 table verbatim (wording + expected sources, incl.
  amended Q8). `PARITY_THRESHOLD = 1` at line 191. No divergence recorded.
- Automated check (verbatim from plan):

```
bun test packages/mcp-server/src/parity-gate.test.ts packages/mcp-server/src/docs-migrate.test.ts packages/mcp-server/src/docs-archive.test.ts scripts/lightrag-probe.test.ts
env -u LIGHTRAG_URL bun scripts/parity-gate.ts --part A   # expect exit 2
env -u LIGHTRAG_URL bun scripts/lightrag-probe.ts         # expect exit 2
```

Result: **97 pass, 0 fail, 305 expect() calls across 4 files, exit 0.**
No-socket guards verbatim:

- parity Part A without `LIGHTRAG_URL`: `{"part":"A","ok":false,"reason":"LIGHTRAG_URL is unset; no socket was opened"}`, exit **2**.
- lightrag-probe without `LIGHTRAG_URL`: `{"ok":false,"reason":"LIGHTRAG_URL is unset: nothing was probed"}`, exit **2**.

- `docs-migrate.ts` dry-run contract confirmed in source: every mode calls
  `verifyArchive` (`docs-migrate.ts:302`) and refuses on failed read-back;
  `--apply` demands the `parity-gate:passed records=<N>` marker (line 97/506)
  and `SUBSTRATE_DOCS_MIGRATE_APPROVED=1` (`APPROVAL_ENV`, line 49).
  The gate RUN against production is a 46-03 checkpoint — not run here.

## Task 4 — Staged Mac artifact disposition (D-01, D-10)

Executed in this wave (reversible in-repo content edits only; nothing was
installed or run on the Mac):

| File | Disposition | This wave |
|---|---|---|
| `scripts/mac-mini-healthcheck.sh` | ADAPT | Adapted native-shape version verified fresh: `bash -n` clean; zero `docker` references. Staged for commit. |
| `infra/vps/mac-mini-models.plist` | ADAPT | Comments updated to native semantics, label/600s/RunAtLoad kept; plist parsable. Staged for commit. |
| `infra/vps/mac-mini-reboot.plist` | ADAPT | Comments rewritten (no container-restart semantics); 03:00 lock kept; plist parsable. Staged for commit. |
| `docs/runbooks/mac-mini-README.md` | ADAPT | Rewritten to probed native reality; zero `docker` provisioning references. Staged for commit. |
| `docs/runbooks/mac-mini-models.md` | ADAPT (+ 46-02 canary update) | Docker-container assumptions stripped; snapshot→canary→probe→rollback kept; canary-observations section filled from the 46-02 run. Staged for commit. |
| `scripts/mac-mini-setup.sh` | DELETE (plan) | **NOT executed — NEEDS-HITL.** File is untracked (7898 bytes, 18 `docker` references); no untracked file was removed in this wave. |

Zero-docker scan over the five surviving files: `grep -n "docker" …` →
no matches (exit 1). Plist parse: both plists parse (exit 0).

NEEDS-HITL (parent to approve; exact proposed command, not run here):

```
rm scripts/mac-mini-setup.sh
```

Rationale recorded: the file's substance is Docker provisioning
(`--provision-missing`, container provisioning, restart-policy pinning),
explicitly rejected by D-01; the plan dispositions it DELETE. Per this
wave's execution rules an untracked file is never removed without HITL.

Note: the five adapted files were already present as untracked staged
artifacts with native-shape content; this wave re-verified them fresh
(`bash -n`, plist parse, zero-docker scan) rather than trusting them, and
the runbook additionally received the 46-02 canary-observations update.
No Mac-side install/restart was needed or performed.

## Task 5 — Wave 1 repo gates

| Command | Exit | Result |
|---|---|---|
| `bunx tsc --noEmit` | 0 | clean |
| `bun run check:phase-close` | 0 | `[phase-close] pass: 4 lock files green … EVENT_KINDS unchanged at 12 … SURFACES … at 43.` (240 pass, 0 fail in the tail lock suites) |

`SUBSTRATE_TEST_PG_URL` was not set in this session environment, so no
live-index test ran in this wave; the targeted suites above are the
plan's automated checks and all passed. No out-of-scope file was touched;
the dirty `packages/mcp-server/src/fabric/compliance.ts` (parallel
session) was never staged or edited.

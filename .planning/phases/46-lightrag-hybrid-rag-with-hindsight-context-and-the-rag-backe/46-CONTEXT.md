# Phase 46: LightRAG hybrid RAG with Hindsight context and the RAG-backend migration - Context

**Gathered:** 2026-12-10
**Status:** Ready for planning
**Mode:** Single-pass, non-interactive. All HITL decisions below were
locked by the operator in the parent session; this file does not re-open them.

<domain>
## Phase Boundary

Docs answers come from LightRAG with hybrid search and Hindsight context.
The RAG-backend to LightRAG migration runs inside this phase: archive,
LightRAG deploy, migration job, PARITY_GATE, cutover, then RAG-backend
removal after the RAG-dependent phases pass. Each live step needs the
operator's approval for that run (ROADMAP Phase 46, `.planning/ROADMAP.md`;
`node /root/.agents/gsd-core/bin/gsd-tools.cjs query roadmap.get-phase 46`).

**In scope (Phase 46 only):**

- Criterion 1 repo proof: `docs_search` answers from LightRAG in `hybrid`
  mode with opt-in Hindsight context, covered by tests
  (`packages/mcp-server/src/planes/lightrag.ts`,
  `packages/mcp-server/src/docs-search.ts`,
  `packages/mcp-server/src/docs-search.test.ts`, `docs/docs-plane.md`).
- Reconcile the Mac model-host shape to the locked native reality (see
  D-01): adapt or delete the staged Docker artifacts
  (`scripts/mac-mini-setup.sh`, `scripts/mac-mini-healthcheck.sh`,
  `infra/vps/mac-mini-models.plist`, `infra/vps/mac-mini-reboot.plist`,
  `docs/runbooks/mac-mini-README.md`, `docs/runbooks/mac-mini-models.md`)
  to native Ollama + launchd embed semantics. Smallest change; no
  Docker-duplicate Qwen container.
- LLM canary investigation gate (D-03): logs/queue inspection plus a
  streamed or longer `/v1/chat/completions` canary proving returned model
  identity, before any enroll/rebind claim for the Mac Qwen route.
- Embed parity gate for the Mac embed endpoint (D-04), `GET /health`
  timed probe, and `bun run probe:lightrag` (or equivalent) as the
  verification bar (D-08).
- Criterion 4 repo work the planner can schedule without a live export:
  the fixed query sample and match rate are already set (D-07, carried
  from the archived attempt); the comparator and migration job themselves
  stay blocked on criterion 2's export (see criterion map).
- Criterion 5 planning input: confirm the RAG-dependent phase list
  (25 and 42, plus any phase whose VERIFICATION names a live
  RAG-backend call) before any removal task is planned as executable.

**Out of scope:**

- Phases 61, 66, 67, 68, 71, 74, 78 remain outstanding and operator-gated
  (`.planning/STATE.md`, Deferred Verification; v1.9/v1.11 closeout notes).
  This CONTEXT does not plan, verify, or close them.
- Any Linear/Notion write. The tracker rows already exist (D-06);
  recording numbers into them is a later operator/host step, not this phase's
  repo work.
- Docker provisioning of Qwen or embed on the Mac (explicitly rejected, D-01).
- Storage deletion (`elasticsearch`, `mysql`, `storage`, `redis` services,
  which may be shared): needs its own approval under criterion 5/6 and is
  not bundled into any Phase 46 live step.
- Merging. Desk rule is draft-PR-only; Greptile and Muse Code Review are
  waived for this program (D-09). Nothing here claims merge-ready.

### Roadmap criteria 1-6 — disposition

Requirement: SOTA-02 (`.planning/ROADMAP.md`, Phase 46 block).

| # | Criterion (short) | Class | Disposition for this run |
|---|---|---|---|
| 1 | docs_search answers from LightRAG with hybrid search and Hindsight context, with tests | Repo | **Repo-verifiable now.** Default mode is already `hybrid` (`lightrag.ts:58`, `DEFAULT_QUERY_MODE`); context is opt-in per call (`service.ts:7382`) and attached on LightRAG success (locked in D46-3 of the archived attempt and re-affirmed here as D-02); Hindsight fallback on plane failure (`docs-search.ts:860`, `lightragFallback`); context replies are never storable (`docs-search.ts:231`). Tests exist: `docs-search.test.ts:1566` (`docs_search context uses issued live authority`). The planner schedules a re-run of that suite on this branch as the criterion-1 gate; no live step is required for the repo proof. A live hybrid answer additionally needs the criterion-3 LLM route (D-03 canary). |
| 2 | RAG-backend dataset archived with verified checksum before any deletion | Operator-gated (live) | **Operator-gated live step; no repo artifact can satisfy it.** Operator re-scope 2026-10-25 (ROADMAP Phase 46 note): RAG-backend was checked and is empty (no datasets, empty knowledgebase folder); the `RAG-backend` Railway service was deleted 2026-10-25 with no volumes detached. The planner must still plan the archive-with-checksum as a HARD_STOP before any deletion claim; an empty-source archive record may satisfy it only with an explicit per-run operator approval recorded for that run (criterion 6). Do not pre-claim it satisfied. |
| 3 | LightRAG deployed to production and passes a timed health probe | Live + operator-gated | **Partially live already; graph/hybrid remainder operator-gated.** Archived VERIFICATION (2026-10-28 Run 11): deployed in naive mode, smoke passed; graph/hybrid need a real LLM route. Parent probe 2026-12-10: LightRAG `/health` healthy, LLM host bound to the Mac, embedding host loopback `bge-small-en-v1.5`. This run's bar is D-08: timed `/health` + `bun run probe:lightrag` (`package.json:46` → `scripts/lightrag-probe.ts`) green **and** the D-03 canary proving returned model identity. Redeploy/recreate is a live step needing per-run approval. |
| 4 | Migration job + parity comparator pass PARITY_GATE before any ingestion | Repo design + operator-gated live run | **Not met; blocked as recorded.** Archived VERIFICATION: no comparator exists (`PARITY_GATE\|comparator` grep empty); PLAN T4 blocked on T5 export. Locked gate (D-07): zero dataset/source-URL/version mismatches, then the fixed sample at the PLAN-set rate — archived D46-5 set 10 queries at 100%, fail-closed, Q8 amended. The planner may plan comparator construction in-repo, but the gate run itself is live and per-run approved. It must pass before any ingestion. |
| 5 | Cutover logged/reversible with delta pass; RAG-backend code+service removed only after 1-4, RAG-dependent phases pass; storage deletion own approval | Operator-gated (live) | **Partial.** Cutover to LightRAG done (Run 11; `SUBSTRATE_DOCS_BACKEND=lightrag`). Service already deleted 2026-10-25 (criterion 2 note). Code removal still gated: on this branch `packages/mcp-server/src/planes/` has no `ragflow.ts` (only `lightrag*` files) — the planner verifies what, if anything, remains to remove rather than assuming the archived tree. RAG-dependent list (25, 42, plus VERIFICATION-named phases) must be confirmed before removal is claimed; storage deletion (`elasticsearch`/`mysql`/`storage`/`redis`) needs its own approval. |
| 6 | Every live step runs only after operator approval for that run | Standing rule | **Standing HARD_STOP rule for the whole phase.** Approvals do not carry over between runs. Live steps: archive (crit. 2), deploy/recreate + health probe (crit. 3), ingestion + PARITY_GATE run (crit. 4), cutover + removal + storage deletion (crit. 5). The planner encodes each as a checkpoint task requiring recorded per-run approval; this CONTEXT records no approval for any of them. |

</domain>

<decisions>
## Implementation Decisions

### Mac shape — native Ollama keep (locked, do not re-plan as Docker)

- **D-01:** Native Ollama on the Mac Mini is kept as the Qwen host. The Mac
  serves Qwen via native Ollama (operator dist under the user's home, GPU
  `llama-server`); the VPS LightRAG container is already bound to the Mac
  Ollama port `:11434` with `LLM_MODEL=qwen3-4b-extract-gpu`. The plan MUST
  NOT provision Docker-duplicate Qwen (or embed) containers on the Mac. —
  **Reversibility:** costly — reversing means rebuilding the model-host
  serving path that the VPS LightRAG binding and the launchd embed agent
  already assume.
- **D-02:** Criterion-1 semantics carry over from the archived attempt
  (`.planning/milestones/v1.5-phases/46-lightrag-hybrid/CONTEXT.md`,
  D46-1..D46-3): `hybrid` stays the default LightRAG query mode (`mix`
  reachable via argument/prefix); `context: true` is opt-in per call and,
  on LightRAG success, attaches Hindsight context; the failure fallback is
  unchanged. No consumer-contract change is planned in this phase.

### LLM canary — investigate first (locked)

- **D-03:** Tags/health `200` plus `model-id` match are NOT sufficient
  evidence that the Mac Qwen route works. A tiny `/v1/chat/completions`
  canary timed out at 60s in the parent probe (2026-12-10). Before any
  enroll/rebind claim, the phase requires, in order: (1) inspection of the
  Mac Ollama / `llama-server` logs and any pending-request queue on the
  Mac; (2) a streamed or longer-deadline canary that completes and proves
  the **returned** model identity equals the configured id
  (`qwen3-4b-extract-gpu`). Fail-closed: if the canary cannot complete,
  the LLM route stays unclaimed and the Muse-CLI bridge remains the
  fallback (see D-05). The 60s timeout root cause (cold load, queue
  backlog, GPU contention, or deadlocked runner) is a research question
  for the planner, not assumed here.

### Embed route — launchd endpoint, parity-gated

- **D-04:** The Mac embed endpoint is the existing launchd-managed service
  (`com.substrate.embed-remote` on the Mac, parent probe 2026-12-10:
  present, last exit 126 — health must be re-proven, not assumed).
  Enrollment (`SUBSTRATE_TEI_TAILNET_*` in the server environment, values
  never in the repo) is additive and stays unenrolled until the parity
  bar passes: cosine parity against the VPS TEI `bge-small-en-v1.5`
  (384-dim) reference (prior art 2026-12-06: 0.999999, bearer gate
  200/401 — re-measure on the current endpoint; do not carry the number
  forward as evidence). Parent probe 2026-12-10: substrate TEI tailnet
  env unset, embed `:8080` refused everywhere — consistent with
  unenrolled. LightRAG's own embedding binding currently points at
  loopback; changing it is part of the criterion-3 live work, not assumed
  done.

### Provider fallback posture

- **D-05:** Qwen 4B (Mac native) is primary for LightRAG graph/hybrid;
  the Muse-CLI bridge (`infra/vps/lightrag-llm-bridge/server.py`, bounded
  + circuit-broken) stays installed as the metered fallback, and
  `infra/railway/lightrag-llm-bypass.ts` (naive, no model) stays the
  last-resort degraded path. Both are unchanged by this phase; fallback
  use must stay flat outside drills (bridge queue registry is the
  evidence). Muse collectors (`packages/projector/src/muse.ts`,
  `packages/collectors/src/muse.ts`) wrap the agent CLI itself and are
  out of scope.
- **D-06:** Program framing stands (`.planning/issue-programming/mac-qwen-cutover-program.md`):
  this Mac work is Phase 46 LLM-route closure inside the existing tracker
  rows SPE-46795..SPE-46801 with sub-issues SPE-46802..SPE-46849. No new
  Linear/Notion rows are created by this phase; no tracker writes exist in
  this session. Row references only.

### PARITY_GATE rate (carried lock)

- **D-07:** PARITY_GATE keeps the archived lock: every migrated record
  keeps dataset, source URL and version (zero mismatches), then a fixed
  sample of queries returns citations from the same source documents at
  the match rate set in the PLAN **before** the run — archived D46-5 set
  ten queries at 100%, fail-closed, with Q8 amended. The planner carries
  the rate forward explicitly or records a new operator decision; it does
  not silently lower it.

### Verification bar

- **D-08:** Phase live claims need all of: (a) D-03 canary with returned
  model identity proven (not tags/health alone); (b) embed cosine parity
  vs VPS TEI re-measured on the current Mac endpoint; (c) timed LightRAG
  `/health` probe recorded; (d) `bun run probe:lightrag` (or the
  `lightrag-smoke-run --confirm-live` equivalent) green. A supervised
  post-reboot recovery check (both endpoints answering after the daily
  03:00 reboot) is required before the cutover is called accepted, per
  the staged runbook.

### Review waiver and shipping rule

- **D-09:** Greptile and Muse Code Review are skipped for this program by
  explicit operator instruction (2026-12-10), following the recorded
  HITL merge-no-greptile precedent (PR #232, #229, #264, #266 in
  `.planning/STATE.md` / program file). Desk rule unchanged: draft PR
  into the default branch only, no merge, no auto-merge, no force-push,
  no branch deletion. The waiver is recorded here; it is not a
  merge-ready claim. CI green remains required.

### Staged Docker artifacts — adapt or delete (Poteto smallest-change)

- **D-10:** The untracked staged artifacts
  (`scripts/mac-mini-setup.sh`, `scripts/mac-mini-healthcheck.sh`,
  `infra/vps/mac-mini-models.plist`, `infra/vps/mac-mini-reboot.plist`,
  `docs/runbooks/mac-mini-README.md`, `docs/runbooks/mac-mini-models.md`)
  were written against a Docker 2-container Mac shape that the live probe
  contradicts (parent probe 2026-12-10: Mac Docker has no `substrate-*`
  containers). Under D-01 the planner must disposition each file:
  either adapt it to the native shape (native Ollama process + launchd
  embed agent + reboot agent checks, no `docker run` provisioning) or
  delete it. Nothing is kept merely because it is staged, and
  `--provision-missing` Docker behavior must not survive into the plan.
  The runbook's enroll/rebind/rollback *procedure* (snapshot → canary →
  probe → rollback) carries over; its Docker-container assumptions
  (names `substrate-embed`/`substrate-qwen`, restart policies, drive
  paths) do not.

### Claude's Discretion

- Exact canary shape under D-03 (streamed vs longer deadline, prompt,
  timeout budget) — planner chooses, provided returned model identity is
  proven and logs/queue inspection is recorded first.
- Parity sample size and thresholds under D-04/D-08, provided parity is
  re-measured against the VPS TEI reference on the current endpoint.
- Which staged artifacts are adapted vs deleted under D-10, and the
  resulting file layout — planner decides per file, smallest change wins.
- Reboot-deferral handling details (bounded deferral with logged notice,
  per the program file Q2 lock) within the operator-approved 03:00
  daily-reboot shape.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Phase 46 contract

- `.planning/ROADMAP.md` §Phase 46 — goal, criteria 1-6 verbatim, SOTA-02, and the 2026-10-25 operator re-scope note (RAG-backend empty; service deleted; storage deletion still gated).
- `.planning/STATE.md` — Deferred Verification table; v1.9/v1.11 closeouts listing 46 among outstanding operator-gated phases; HITL merge-no-greptile precedents (#232, #229, #264, #266).
- `.planning/milestones/v1.5-phases/46-lightrag-hybrid/VERIFICATION.md` — archived score 1/6 in-repo (criterion 1); criteria 2/4/5 not met, 3 naive-only live, 6 standing rule. History only; do not resurrect its decisions blindly — D-02/D-07 above explicitly carry D46-1..D46-3/D46-5 forward.
- `.planning/milestones/v1.5-phases/46-lightrag-hybrid/CONTEXT.md` — archived D46-1..D46-5 decision records.

### Mac Qwen cutover program

- `.planning/issue-programming/mac-qwen-cutover-program.md` — program record: SPE-46795..SPE-46801 / SPE-46802..SPE-46849, wave status, call-site traceability table, review waiver, Q1/Q2 locks, next host actions. Its realm-sandbox SSH diagnosis is superseded for the VPS host session by the parent probe (D-11 below); its call-site table and locks stand.
- `docs/runbooks/mac-mini-models.md` — enroll → rebind → prove procedure and rollback (snapshot-first, canary, `probe:lightrag`). Docker-container assumptions in it are superseded by D-01/D-10; the procedure shape is not.
- `docs/runbooks/mac-mini-README.md` — staged Mac-host description (Docker 2-container shape); read as the artifact D-10 dispositions, not as current truth.
- `scripts/mac-mini-setup.sh`, `scripts/mac-mini-healthcheck.sh` — staged provisioning/healthcheck scripts; D-10 disposition applies (adapt to native or delete; no Docker provisioning survives).
- `infra/vps/mac-mini-models.plist`, `infra/vps/mac-mini-reboot.plist` — staged launchd units (10-minute healthcheck agent; daily 03:00 reboot daemon). The 03:00 reboot lock stands; container-restart semantics are superseded by D-01.

### Planes and probes (code truth on this branch)

- `packages/mcp-server/src/planes/lightrag.ts:58` — `DEFAULT_QUERY_MODE = "hybrid"`; graph modes `hybrid`/`mix`.
- `packages/mcp-server/src/service.ts:7382` — `input.context === true` attaches Hindsight context on success.
- `packages/mcp-server/src/docs-search.ts:231` (`searchReplyStorable`), `:860` (`lightragFallback`) — context replies never stored; Hindsight answers when the LightRAG plane fails.
- `packages/mcp-server/src/docs-search.test.ts:1566` — criterion-1 context suite (`docs_search context uses issued live authority`).
- `package.json:46` — `"probe:lightrag": "bun scripts/lightrag-probe.ts"` (D-08 bar).
- `docs/docs-plane.md`, `docs/docs-search-ingest.md` — LightRAG plane and ingest docs (archived VERIFICATION covered files).

### Embed plane

- `docs/embedding-fabric.md` — TEI + tailnet plane enrollment shape.
- `docs/runbooks/embedding-standby.md` — standby swap drill referenced by the parity bar (D-04).
- `docs/runbooks/lightrag-storage-topology.md` — server-side LightRAG storage settings.

</canonical_refs>

<code_context>
## Existing Code Insights

### Live Mac shape (parent probe 2026-12-10 — cite as probe evidence, re-verify cheaply in planning)

- SSH: BatchMode key SSH as `ove` from the VPS host session works (this
  contradicts the program file's realm-sandbox diagnosis, which scoped
  itself to the sandbox; the host-session path is the operative one — D-11).
- Native Ollama serves Qwen on the Mac (`~/ollama-dist`, GPU
  `llama-server`); `GET /api/tags` lists `qwen3-4b-extract-gpu` plus
  `exp-4b-*` tags. VPS LightRAG is already bound to Mac `:11434` with
  `LLM_MODEL=qwen3-4b-extract-gpu`. No Docker Qwen container exists or is
  wanted (D-01).
- Mac Docker: no `substrate-*` containers. Embed `:8080` refused
  everywhere (Mac loopback and elsewhere). Substrate TEI tailnet env
  (`SUBSTRATE_TEI_TAILNET_*`) unset on the VPS — embed plane unenrolled.
- launchd embed agent `com.substrate.embed-remote` present on the Mac,
  last exit 126 (must re-prove health before any enroll claim, D-04).
- VPS LightRAG `/health` healthy; LLM host = Mac Ollama; embedding host =
  loopback `bge-small-en-v1.5`. A tiny `/v1/chat/completions` canary
  timed out at 60s (D-03 investigation gate).

### Processes, ports, models, bindings (no host literals — addressing stays in host env only)

| Component | Where | Port / shape | Model / binding |
|---|---|---|---|
| Native Ollama (`llama-server`, GPU) | Mac Mini, native dist | `:11434` OpenAI-compatible + native API | tags incl. `qwen3-4b-extract-gpu`, `exp-4b-*`; LightRAG `LLM_MODEL=qwen3-4b-extract-gpu` |
| Embed endpoint (launchd) | Mac Mini, `com.substrate.embed-remote` | `:8080` class TEI-compatible endpoint (currently not answering, exit 126) | `bge-small-en-v1.5`, 384-dim (target; parity-gated, D-04) |
| LightRAG (production) | VPS host container | `/health` on its service port | `LLM_BINDING*` → Mac Ollama; `EMBEDDING_*` → loopback embed (today) |
| Muse-CLI bridge | VPS host | loopback bridge port | metered fallback, unchanged (D-05) |
| substrate-mcp | VPS host | `127.0.0.1:7410` | `SUBSTRATE_TEI_TAILNET_*` unset (unenrolled, D-04) |

No internal hostnames, tailnet addresses, keys, or secrets appear in this
file; all addressing lives in host commands and server environment only.

### Reusable Assets

- `scripts/lightrag-probe.ts` (`bun run probe:lightrag`): the D-08 live bar.
- `docs_search` context path + tests (above): criterion-1 repo proof, no
  new code needed unless the re-run on this branch fails.
- Bridge queue registry (`/var/lib/substrate/lightrag-llm-bridge/queue.jsonl`
  on the VPS): fallback-use evidence for D-05/D-08.
- Embed standby swap drill (`infra/vps/embed-standby/swap-drill.sh`):
  dry-run-first parity procedure for D-04.

### Established Patterns

- Configuration-only cutover: enroll/rebind changes env + container
  env only, snapshot-first, no repo code change for the live switch
  (runbook `mac-mini-models.md` §§1-2, as amended by D-01/D-10).
- Fail-closed evidence: parity comparator, canary, and probe all fail
  closed; a timeout or mismatch leaves the previous binding in place.
- Frontmatter-first planning artifacts and HARD_STOP checkpoint tasks for
  every live step (criterion 6).

### Integration Points

- LightRAG container env (`LLM_BINDING_HOST`/`LLM_MODEL`, `EMBEDDING_*`):
  the only live-switch surface; recreated from a pre-change snapshot.
- Server environment `SUBSTRATE_TEI_TAILNET_*`: embed enrollment surface.
- Mac launchd: embed agent health + daily 03:00 reboot (auto-login
  approved); post-boot endpoint recovery is part of D-08.

</code_context>

<specifics>
## Specific Ideas

- **D-11 (access):** The program file's "SSH from the realm session is
  impossible by design" diagnosis does not apply to the VPS host session:
  parent probe 2026-12-10 proves BatchMode SSH as `ove` works from the
  host. All Mac actions in this phase run from a host session or a
  Mac-local agent, never from the sandbox.
- **Gray areas resolved here (locked):** Mac shape = native Ollama keep,
  no Docker duplicates (D-01); canary must prove returned identity after
  log/queue inspection (D-03); embed enroll only after re-measured parity
  (D-04); bridge stays as metered fallback (D-05); tracker = existing SPE
  rows, references only (D-06); PARITY_GATE rate carried at the archived
  lock (D-07); verification bar = canary + parity + timed `/health` +
  `probe:lightrag` + post-reboot check (D-08); Greptile/Muse review
  waived, draft-PR-only (D-09); staged Docker artifacts adapt-or-delete
  (D-10).
- **Gray areas deferred to PLAN:** canary timeout root cause and exact
  canary mechanics (Claude's Discretion under D-03); parity sample/threshold
  specifics (D-04); per-file adapt-vs-delete calls (D-10); the confirmed
  RAG-dependent phase list for criterion 5 (25, 42, plus VERIFICATION-named
  phases — PLAN confirms before cutover, per criterion text); comparator
  design, blocked on the criterion-2 export.
- **Rollback (locked shape):** embed — unset `SUBSTRATE_TEI_TAILNET_*`,
  restart `substrate-mcp`, local TEI serves alone. LightRAG — recreate
  from the pre-change `docker inspect` snapshot (one recreate, no new
  decisions); bridge stays installed throughout. Mac automation — boot
  out the reboot daemon plist to disable the daily reboot; native
  Ollama and the launchd embed agent are untouched by rollback.

No specific implementation beyond the above — standard approaches apply
within the locked decisions.

</specifics>

<deferred>
## Deferred Ideas

- Outstanding phases 61, 66, 67, 68, 71, 74, 78 — operator-gated, other
  GSD work; explicitly out of scope for Phase 46 (see Phase Boundary).
- Deferred verification 71, 74, 76, 77, 78 (`.planning/STATE.md`) —
  unchanged by this phase.
- Storage-service deletion (`elasticsearch`, `mysql`, `storage`, `redis`)
  — own approval under criteria 5/6; do not bundle with cutover.
- New Linear/Notion rows or tracker writes — existing SPE rows only (D-06).
- Docker-based model hosting on the Mac — rejected by D-01, not deferred.
- Merging anything — draft-PR-only desk rule (D-09).

</deferred>

---

*Phase: 46-lightrag-hybrid-rag-with-hindsight-context-and-the-rag-backe*
*Context gathered: 2026-12-10*

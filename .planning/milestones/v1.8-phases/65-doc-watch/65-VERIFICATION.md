---
phase: 65-doc-watch
verified: 2026-11-28
status: human_needed
score: 2/2 assigned criteria verified in code (2, 3); criteria 1, 4, 5 carried from the 2026-11-18 record, not re-checked in this pass; operator window (live PG, hook/unit install, live sync) still open
covered_files: [".planning/milestones/v1.8-phases/65-doc-watch/65-CONTEXT.md", ".planning/milestones/v1.8-phases/65-doc-watch/65-PLAN.md", ".planning/milestones/v1.8-phases/65-doc-watch/65-SUMMARY.md", "docs/corpus-watch.md", "docs/runbooks/corpus-sync.md", "packages/collectors/src/install-git-hook.test.ts", "packages/collectors/src/install-git-hook.ts", "packages/mcp-server/src/config.ts", "packages/mcp-server/src/index-store.ts", "packages/mcp-server/src/planning-hash-store.ts", "packages/mcp-server/src/service.ts"]
covered_digest: "sha256:c77b4ffacc1595b4f5c6d18d6569140bdebb173c4b29c9879ada30fae9bbf062"
verified_commit: cafc58e63e035b50793b3e4fc40bdfd885c311f1
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: 2/2
  gaps_closed: []
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Run `SUBSTRATE_TEST_PG_URL=<postgres url> bun test packages/mcp-server/src/planning-hash-store.test.ts` against a database with migration step 39 applied."
    expected: "The three 'Postgres adapter against a live index' tests pass: save upserts by path, load reads it back across a second store object."
    why_human: "Those three tests are describe.skip without SUBSTRATE_TEST_PG_URL; no database is reachable from this checkout (SUBSTRATE_TEST_PG_URL absent at re-check time). The SQL adapter against a real planning_page_hashes table is therefore not exercised here."
  - test: "Operator steps for criterion 4 (unchanged from the 2026-11-18 record): install hooks with `substrate corpus hook install --repo R`; copy the units and env file and `systemctl enable --now`; set SUBSTRATE_CORPUS=on with a LightRAG backend; run a live sync."
    expected: "Hooks written with foreign hooks reported and left alone; watcher starts and sweeps; a remote-only push appears in the plane without a local checkout change."
    why_human: "Operator-gated; nothing installed or run on a host in this pass."
audit_acknowledged:
  milestone: v1.8
  at: 2026-11-28
  status: human_needed
---

# Phase 65: Doc Watch — Verification Report (criteria 2 and 3)

**Phase Goal:** When documentation changes in a registered repository, the docs plane follows without a manual ingest, and a server restart re-ingests nothing unchanged.
**Verified:** 2026-11-28
**Verified commit:** `cafc58e63e035b50793b3e4fc40bdfd885c311f1` (prior record: `ffacc938a1ebc795d23872531640ab613913ecfa`)
**Status:** human_needed
**Re-verification:** Yes — static drift check plus amended-wording re-checks at HEAD `cafc58e6` against `ffacc938`; criteria 1, 4, 5 not re-checked here. No test suites, host installs, live sync, or credential handling were run in this pass (per assignment).

## Goal Achievement

### Step 1 — Static drift check on criteria 2/3 paths

Command (verbatim): `git diff ffacc938 HEAD -- packages/corpus/src/coalesce.ts packages/corpus/src/watch.ts packages/corpus/src/hints.ts packages/corpus/src/mirror.ts packages/corpus/src/view.ts packages/cli/src/corpus/sync.ts packages/cli/src/corpus/watch-loop.ts packages/cli/src/corpus/watch-commands.ts packages/collectors/src/install-git-hook.ts packages/mcp-server/src/planning-hash-store.ts packages/mcp-server/src/index-store.ts packages/mcp-server/src/service.ts docs/corpus-watch.md docs/runbooks/corpus-sync.md`

Result: only three files differ — `packages/mcp-server/src/index-store.ts` (502 changed lines), `packages/mcp-server/src/planning-hash-store.ts` (13 changed lines), `packages/mcp-server/src/service.ts` (1347 changed lines). All trigger files (`coalesce`, `watch`, `hints`, `mirror`, `view`), all CLI files (`sync`, `watch-loop`, `watch-commands`), the hook installer, and both operator docs are byte-identical to `ffacc938`.

Per-file disposition (criterion-relevant paths only):

- `planning-hash-store.ts`: additive only — new exported `planningPageKey(checkout, path)` helper (`` `<checkout>:<path>` `` key; checkout key holds no `:` so the first `:` always ends it) plus doc wording `path -> sha256` to `key -> sha256`. Port shape (`load`/`save`), `planningDestinationKey`, and both adapters unchanged. Adopted by `packages/mcp-server/src/docs-ingest.ts` (out of scope) and `planning-hash-store.test.ts:167`. No criterion-3 impact: keys remain deterministic per checkout+path, so a restart still re-ingests only what changed.
- `index-store.ts`: migration step 39 `planning_page_hashes` SQL is byte-identical old vs new (same `destination text not null, path text not null, sha256 text not null, updated_at timestamptz`, same `primary key (destination, path)`, same `down`). Surrounding churn (removed step-43 steering-idempotency block, new later steps, `transactional?: false`, `contextMatrixWrite`) never touches step 39.
- `service.ts`: criterion paths unchanged. `planningHashStore()` (`service.ts:7823-7827`) still returns null while the flag is off, else the cached/seam/index/memory store — the diff shows only context lines there. `runPlanningRefresh`/`corpusFreshness` logic untouched by the diff (matches are import/interface/health-report additions). The `SUBSTRATE_RECONCILE_INTERVAL_S` scheduled-reconcile timer (`startReconcile`, `runScheduledReconcile`) already exists at `ffacc938` (off by default, `0` is off) — its presence is not new drift; the post-`ffacc938` additions are report-only (`reconcileLast` verdict for `/healthz.reconcile`, phase 78). The single new `recordIngest` caller is the phase-76 buffered-event retry (`writeBufferedEvent`: re-record after `eventStored`), which preserves idempotent-replay semantics.
- `config.ts` (outside the step-1 path list, checked for the flag): `loadConfig` still computes `planningHashStore: ["", "on"].includes(...)` (`config.ts:1238`) — unset or empty is on; `off` and other words are off. The file's drift (event-buffer phase-76 settings, retrieval-knob reshaping) is unrelated to this phase.

### Step 2 — Amended-wording re-checks

Command (verbatim): `grep -rn "docs.changed" packages/corpus packages/collectors/src/install-git-hook.ts docs/corpus-watch.md docs/runbooks/corpus-sync.md .planning/ROADMAP.md`

Result (verbatim hits):
- `docs/corpus-watch.md:138`: "A hint has no kind of its own: nothing called `docs.changed` is written or read. ..." — the expected negation sentence, intact.
- `.planning/ROADMAP.md:1143`: "... a hook sends a bounded `docs.changed` hint, always exits 0 ..." — REINTRODUCED after `ffacc938` (the `ffacc938` ROADMAP has no `docs.changed` match; the line is added by the post-`ffacc938` diff, via a planning-audit commit). Stale wording that contradicts the amended criterion 2 (the hook sends `corpus hint --repo` with payload `{v, dir, at}`; nothing called `docs.changed` is written or read). ROADMAP.md is outside this phase's scope, so it is recorded here as a non-blocking finding for the planning-docs owner, not fixed in this pass. No `packages/` or other `docs/` hit.

Command (verbatim): `grep -n "SUBSTRATE_PLANNING_HASH_STORE" packages/mcp-server/src/config.ts packages/mcp-server/src/service.ts`

Result (verbatim): `config.ts:677` (doc comment), `config.ts:1238` (loader, default-on, intact), `service.ts:1732` / `service.ts:1801` (seam comment) / `service.ts:7820` (`planningHashStore()` gate). Flag defaults on in code, confirmed.

Related metadata inconsistency (non-blocking, recorded for the owner): `packages/mcp-server/src/flag-registry.ts:890` now declares `default: "off"` with `unset: "off: ..."` for `SUBSTRATE_PLANNING_HASH_STORE`, flipped from `default: "on"` at `ffacc938` (flip arrives with commit `ea2c802b`). Code (`config.ts:1238`) and test (`packages/mcp-server/src/corpus/settings.test.ts:42-44`, asserting `""` → true and `" On "` → true) still implement and assert default-on. The registry is documentation/settings-surface metadata; runtime behavior is unchanged. Not fixed here (registry is outside this phase's scope).

Out-of-scope drift noted and dispositioned: `packages/corpus/src/protocol.ts` (+35/-1) adds gaps shadow-report telemetry (`CorpusShadowRow`/`CorpusShadowReport`, `reason` on `stored`/`unchanged`) — unrelated to watch triggers or hash persistence.

### Criterion 2: git hooks send a bounded corpus hint, opt-in, always exit 0, never overwrite a foreign hook

| Check | Evidence | Status |
| --- | --- | --- |
| Opt-in installer | `install-git-hook.ts` installs the `post-merge`, `post-checkout`, `post-rewrite` block only with `--corpus`; file byte-identical to `ffacc938` | ✓ VERIFIED (unchanged) |
| Bounded hint | Block runs `corpus hint --repo "$top"` under `timeout 10`, in background, output to /dev/null (`install-git-hook.ts:92`); hint payload `{v, dir, at}` (`hints.ts`, unchanged) | ✓ VERIFIED (unchanged) |
| Always exits 0 | `corpusHookBlock` ends `return 0`, background `&` (`install-git-hook.ts:89,96`); file unchanged | ✓ VERIFIED (unchanged) |
| Foreign hook never overwritten | `readExisting` returns `foreign`; uninstall never touches a foreign hook; file unchanged | ✓ VERIFIED (unchanged) |
| Hint is not `docs.changed` | `docs/corpus-watch.md:138` negation intact; no `packages/` hit; code unchanged | ✓ VERIFIED in code (ROADMAP wording regression flagged above, docs file itself clean) |

### Criterion 3: planning hashes live in `planning_page_hashes`; restart re-ingests nothing unchanged; flag on by default

| Check | Evidence | Status |
| --- | --- | --- |
| Separate table | Migration step 39 `planning_page_hashes`, primary key `(destination, path)`; SQL byte-identical to `ffacc938` | ✓ VERIFIED (unchanged) |
| Port and adapters | `planning-hash-store.ts` port (`load`/`save`) plus memory/Bun adapters unchanged; additive `planningPageKey` helper only | ✓ VERIFIED (unchanged in behavior) |
| Flag default on | `config.ts:1238` `["", "on"].includes(...)` intact; `corpus/settings.test.ts:42-44` still asserts `""`/`" On "` → true | ✓ VERIFIED in code (registry metadata flip flagged above) |
| Flag wired in service | `service.ts:7823` `planningHashStore()` gate unchanged (diff shows context only) | ✓ VERIFIED (unchanged) |
| Postgres adapter against a live table | Three `describeLive` tests skip without `SUBSTRATE_TEST_PG_URL` (absent here); step-39 SQL they run against is confirmed identical | ? UNCERTAIN, see human verification |

### Steps 3–4 — Operator window (specified, not executed)

- Execution-time command: `SUBSTRATE_TEST_PG_URL=<postgres-url> bun test packages/mcp-server/src/planning-hash-store.test.ts` — expected: the three `describeLive` tests pass (save upserts by path, load reads back across a second store object). Not run here: no database reachable (`SUBSTRATE_TEST_PG_URL` absent), and test execution is forbidden by this assignment.
- Execution-time sequence: `substrate corpus hook install --repo R`, copy `infra/vps/substrate-corpus-watch.service` + `substrate-corpus-sync.service/.timer` + env file, `systemctl enable --now`, set `SUBSTRATE_CORPUS=on` with LightRAG backend, run live `substrate corpus sync --repo R` incl. a remote-only push found via the mirror. Not run here: operator-gated, per assignment. Record hook/unit states and sync outcome only when the window runs; no tokens or secrets.

## Required Artifacts (scoped to criteria 2 and 3)

| Artifact | Expected | Status | Details |
| --- | --- | --- | --- |
| `packages/collectors/src/install-git-hook.ts` | opt-in hint hook installer | ✓ VERIFIED | Byte-identical to `ffacc938` |
| `packages/corpus/src/{coalesce,watch,hints,mirror,view}.ts` | debounce/watcher/hint-scap/mirror/view | ✓ VERIFIED | All byte-identical to `ffacc938` |
| `packages/cli/src/corpus/{sync,watch-loop,watch-commands}.ts` | runSync single path, per-repo lock, hook/hint/reconcile commands | ✓ VERIFIED | All byte-identical to `ffacc938` |
| `packages/mcp-server/src/planning-hash-store.ts` | table-backed hash store port and adapters | ✓ VERIFIED | Additive `planningPageKey` only; behavior unchanged |
| `packages/mcp-server/src/index-store.ts` | migration step 39 | ✓ VERIFIED | Step-39 SQL byte-identical; surrounding migration churn does not touch it |
| `packages/mcp-server/src/config.ts` | flag default on | ✓ VERIFIED | Loader line intact; drift is unrelated settings |
| `packages/mcp-server/src/service.ts` | flag gates the store | ✓ VERIFIED | Gate logic unchanged; additions are health-report/buffer-retry only |
| `docs/corpus-watch.md` | operator description | ✓ VERIFIED | Byte-identical; default-on wording and `docs.changed` negation intact |
| `docs/runbooks/corpus-sync.md` | corpus-sync runbook trigger table | ✓ VERIFIED | Byte-identical; `hook` row wording (1bde15fd) intact |

Stale-path fix in this pass: prior `covered_files` pointed at `.planning/phases/65-doc-watch/` (does not exist); corrected to the real v1.8 phase directory files.

No tests were run in this pass (assignment forbids test execution).

### Criteria 1, 4, 5

Not in this pass's assignment. Carried from the 2026-11-18 record: criterion 1 and 5 met in code and tests; criterion 4 staged but not installed on any host (operator action).

### Anti-Patterns

Two wording/metadata regressions introduced after `ffacc938`, both outside this phase's scope and neither affecting runtime behavior:
1. `.planning/ROADMAP.md:1143` reintroduces "bounded `docs.changed` hint" wording the prior record had retired. Owner: planning-docs. No code impact.
2. `packages/mcp-server/src/flag-registry.ts:890` flips the `SUBSTRATE_PLANNING_HASH_STORE` registry default `on`→`off`, contradicting the loader (`config.ts:1238`) and `corpus/settings.test.ts:42-44`. Owner: settings/registry. No runtime impact (loader governs).

### Human Verification Required

1. **Live Postgres adapter test** — `SUBSTRATE_TEST_PG_URL=<url> bun test packages/mcp-server/src/planning-hash-store.test.ts`. Expected: the three live-index tests pass. Why human: no database reachable here.
2. **Criterion 4 operator steps** — hook install, unit install and enable, `SUBSTRATE_CORPUS=on`, live sync. Why human: operator-gated, nothing run on a host.

### Gaps Summary

No blocking gaps for criteria 2 and 3 in code. Status is `human_needed` rather than `passed` because the live Postgres adapter test did not run and criterion 4 is operator-gated. New in this pass: two non-blocking wording/metadata findings (ROADMAP `docs.changed` line; registry default flip) flagged for their owners with exact locations.

---

_Verified: 2026-11-28 at HEAD cafc58e6 (static re-verification; no suites, installs, syncs, or credentials touched)_
_Verifier: execute-10 (GSD autonomous refresh)_
_covered_digest input: `sha256sum <16 scoped source/doc files> | sha256sum` → sha256:c77b4ffacc1595b4f5c6d18d6569140bdebb173c4b29c9879ada30fae9bbf062_

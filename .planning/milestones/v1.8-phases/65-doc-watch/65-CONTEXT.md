# Phase 65: Doc Watch - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
Re-verify a shipped v1.8 phase (PR #186, 2026-10-30; WATCH-01..05;
depends on Phase 63). Four triggers (manual `sync --repo`, filesystem
watcher with debounce/coalescing, opt-in git hooks, sweep) feed one
idempotent per-repo sync; the server planning refresh persists hashes in
`planning_page_hashes` (step 39, flag default on); reconcile is a command,
not a timer. Latest verification (2026-11-19, HEAD `ffacc938`) is
`human_needed`: criteria 2 and 3 verified in code, criteria 1 and 5
carried, and only live-operator facts remain. No code changes are in
scope unless the re-check fails.
</domain>

<decisions>
- Treat the v1.8 VERIFICATION.md (2026-11-19, `human_needed`) as the current record; the prior doc-wording warnings are closed by `f0c9b6a6`/`1bde15fd`, not relitigated. Rationale: verified in code at `ffacc938`, ROADMAP `docs.changed` wording gone.
- Reconcile stays a command and the sweep stays the only scheduled fetch path (D65-1 held with change); "no reconcile timer" is by design, not a gap. Rationale: SUMMARY records the decision; criterion 4's scheduled path is the sweep timer.
- Planning state lives in the `planning_page_hashes` table keyed by destination, not the manifest (D65-2 changed); the flag defaults on. Rationale: code plus `settings.test.ts` assert it; the manifest replacement was superseded.
- Plan only the operator window: live Postgres adapter test, hook/unit install and enable, live sync. Rationale: agents cannot produce live-host facts.

### Claude's Discretion
- If the re-check of carried criteria 1/5 fails at HEAD, file a defect against the corpus/CLI paths rather than redesigning the triggers.
- Record only window results (date, actor, hook/unit states, sync outcome); no tokens or secrets.
</decisions>

<code_context>
- `packages/corpus/src/{coalesce,watch,hints,mirror,view}.ts` — debounce/coalescer, watcher with inotify-limit fallback, `{v,dir,at}` hint spool, blobless mirror + default-branch view.
- `packages/cli/src/corpus/{sync,watch-loop,watch-commands,events}.ts` — `runSync` single path, per-repo lock, `docs.sync` note post; `hook`/`hint`/`reconcile` commands.
- `packages/collectors/src/install-git-hook.ts` — opt-in `--corpus` post-merge/post-checkout/post-rewrite block, background `timeout 10`, exit 0, foreign hooks untouched.
- `packages/mcp-server/src/{planning-hash-store,index-store}.ts` + `service.ts` (`planningHashStore`, `runPlanningRefresh`, `corpusFreshness`) + `corpus/{reconcile,sync-event}.ts`.
- `infra/vps/substrate-corpus-{watch,sync}.{service,timer}` — staged only (`Nice=15`, idle I/O, `CPUQuota=25%`, `MemoryMax=512M`); sweep `OnCalendar=*:0/15`.
- `docs/corpus-watch.md` + `docs/runbooks/corpus-sync.md` — operator pages (default-on wording, `corpus hint` hook row).
</code_context>

<specifics>
- Human verification steps (operator window only): `SUBSTRATE_TEST_PG_URL=<url> bun test planning-hash-store.test.ts` (three live-index tests); `substrate corpus hook install --repo R`, unit install/enable, `SUBSTRATE_CORPUS=on`, live sync incl. a remote-only push found via the mirror.
- Prior records: `65-SUMMARY.md` (squash `aa19c926`, PARTIAL delivery: staged/opt-in, nothing installed) and v1.8 `65-VERIFICATION.md` (2026-11-19, criteria 2+3 in code, 1/4/5 carried/operator-gated).
</specifics>

<deferred>
- No test-suite runs in this step (read-only discuss); verification runs belong to plan execution.
- No host installs, no live sync, no database credential handling from this checkout.
- No reconcile timer and no `POST /docs/merge-trigger` changes (D65-1/D65-3, by design).
</deferred>

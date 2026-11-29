# Phase 65: Doc Watch - Plan

Goal: Re-verify shipped doc-watch triggers and planning-hash persistence at current HEAD with no code changes unless the re-check fails.

Mode: refresh

Scope: Only `.planning/milestones/v1.8-phases/65-doc-watch/65-VERIFICATION.md` plus stale path/wording fixes in `.planning/milestones/v1.8-phases/65-doc-watch/`; NO product code (refresh is verification-only).

Steps:
1. Static drift check on criteria 2/3 paths — run `git diff ffacc938 HEAD -- packages/corpus/src/coalesce.ts packages/corpus/src/watch.ts packages/corpus/src/hints.ts packages/corpus/src/mirror.ts packages/corpus/src/view.ts packages/cli/src/corpus/sync.ts packages/cli/src/corpus/watch-loop.ts packages/cli/src/corpus/watch-commands.ts packages/collectors/src/install-git-hook.ts packages/mcp-server/src/planning-hash-store.ts packages/mcp-server/src/index-store.ts packages/mcp-server/src/service.ts docs/corpus-watch.md docs/runbooks/corpus-sync.md` and confirm trigger, hook-block, `planning_page_hashes` (step 39), and flag-default-on paths unchanged; record output in VERIFICATION evidence.
2. Static re-check of amended criteria wording — run `grep -rn "docs.changed" packages/corpus packages/collectors/src/install-git-hook.ts docs/corpus-watch.md docs/runbooks/corpus-sync.md .planning/ROADMAP.md` and `grep -n "SUBSTRATE_PLANNING_HASH_STORE" packages/mcp-server/src/config.ts packages/mcp-server/src/service.ts` to confirm hint is `corpus hint {v,dir,at}` (no `docs.changed` written/read), flag defaults on, and reconcile stays a command with sweep as the only scheduled fetch path; record hits verbatim.
3. Specify operator-window live Postgres check (do not execute here) — execution-time command `SUBSTRATE_TEST_PG_URL=<postgres-url> bun test packages/mcp-server/src/planning-hash-store.test.ts` with expected result three `describeLive` tests pass (save upserts by path, load reads back across second store object); if the window is deferred, carry as `human_needed` with date/actor recorded and no secrets.
4. Specify operator-window criterion-4 install and live sync (do not execute here) — execution-time sequence `substrate corpus hook install --repo R`, copy `infra/vps/substrate-corpus-watch.service` + `substrate-corpus-sync.service/.timer` + env file and `systemctl enable --now`, set `SUBSTRATE_CORPUS=on` with LightRAG backend, run live `substrate corpus sync --repo R` incl. a remote-only push found via the mirror; record hook/unit states and sync outcome only.
5. Rewrite `65-VERIFICATION.md` — update front-matter (`verified`, `status`, `score`, `verified_commit`, `covered_digest`) and criteria 2/3 tables with fresh evidence from steps 1–2 plus window results (or carry-over) from steps 3–4; set `status: passed` only if all green, else `human_needed` carry-over for the operator window; do not run test suites, host installs, live sync, or credential handling during planning.

Acceptance: Static drift check clean on scoped paths plus `docs.changed` grep shows only the negation sentence plus flag-default-on confirmed in code → criteria 2/3 hold in code; `bun test packages/mcp-server/src/planning-hash-store.test.ts` (live PG) and criterion-4 operator steps green → `verification.status: passed`, else `human_needed` carry-over for the operator window (live PG adapter, hook/unit install, live sync).

AI-SPEC verdict: N/A — no new AI integration; this phase re-verifies shipped watch/sync triggers and hash persistence.

Research note: Re-verification must confirm criteria 2/3 code paths unchanged since `ffacc938` (wording fixes `f0c9b6a6`/`1bde15fd` intact), and that only live-operator facts (live PG adapter, hook/unit install, live sync incl. remote-only push) remain.

Patterns note: No new code; closest analog is the 2026-11-19 criteria-2/3 static re-verification at `ffacc938` (2/2 in code, 1/4/5 carried, `human_needed` for the operator window).

# Phase 90 CONTEXT — E2E verification (live session or honest bound)

Date: 2026-11-29. Milestone v1.10. Worktree `/root/src/worktrees/as-gsd-v110-90`, branch `gsd/v1-10-90-e2e` stacked on `gsd/v1-10-89-hook` (87, 88, 89 complete). Depends on 87-n1, 88-n3, 88-n1, 89-n1.

## Goal (ROADMAP.md Phase 90)

A live zcode session on a scratch twin resolves its brief with all tools attributed to bearer `zcode`; ledger/admission assertions hold; probe truthful post-install; hook leg proven. This run is ALSO the backstop for the S1/S2 static halves (plugin expansion, zcode-fired stdin shape).

## Vehicle (confirmed present, not yet driven with zcode)

- `bun run rehearsal up [--name N] [--port P] [--surfaces a,b]` (`scripts/rehearsal.ts`, `docs/rehearsal.md`): spins a scratch twin (stores + server on loopback). Rehearsal env already provisions a zcode scratch token (Phase 88 n4, generic harness).
- 88 connector: user-scope literal-header merge (`packages/projector/src/zcode.ts`) installable into a scratch HOME.
- 89 hook config: printed zcode `hooks` block with `--session "${CLAUDE_SESSION_ID}"`.

## Known obstacle (from S1/S2)

Headless `zcode -p` and `app-server` abort in agent bootstrap (missing `provider/zcode-builtin.json`, entrypoint-derived absolute paths, HOME-independent). A live zcode session has never run on this box. The recon unit determines the maximal honest proof: full live session if any avenue works (provider fixture? alternate entrypoint? real-HOME provider config is LIVE credentials — never copy or reuse), else the strongest non-live proof with the remainder recorded operator-pending.

## Nodes (matches Linear + tree)

- **90-n1** (SPE-40865–68): scratch twin + live session proof (attribution, ledger/admission, probe, repo-scope, protocol negotiation).
- **90-n2** (SPE-40869/70): hook leg proof (Stop checkpoint attributed; SessionStart/UserPromptSubmit exercised or recorded operator-pending).

## Invariants

- Scratch twin only (`rehearsal up` with an owned `--name`); NEVER the production substrate-mcp (127.0.0.1:7410), NEVER production tokens, NEVER `/etc/substrate/tokens/`, no live host installs (print config; operator installs).
- Scratch HOME(s) under /tmp; torn down afterwards (`rehearsal down` + residue check per release-gate runbook).
- No repo writes except test fixtures and the prescribed assertions; no real secrets anywhere.

## Out of scope

Production deploy/merge (90 proves on scratch; promotion is operator-gated), Phase 91 closeout.

# Phase 88 CONTEXT — Connector + token provisioning (spike-gated)

Date: 2026-11-29. Milestone v1.10. Worktree `/root/src/worktrees/as-gsd-v110-88`, branch `gsd/v1-10-88-connector` stacked on `gsd/v1-10-87-surface-registration` (Phase 87 complete: registry + probe). Depends on Phase 87.

## Goal (ROADMAP.md Phase 88)

One supported connector, provisioned like the v1.2 workspace-install pattern (server value + 0600 client file, secret never in a checkout).

## The blocking spike (S1, runs first)

Does a plugin-provided MCP server expand `${SUBSTRATE_TOKEN}`? One live zcode session proves it; verdict selects exactly one branch; the other is deleted from the plan, not carried as debt. zcode 4.0.0 runs on this host (`/root/.zcode/server/releases/4.0.0-linux-x64-*/bin/zcode`, not on PATH — use absolute path). No `SUBSTRATE_TOKEN_ZCODE` exists yet in this shell's env (phase 88 scope).

## Branches (from approved proposal)

- **A (spike passes):** substrate zcode plugin bundle — `.zcode-plugin/plugin.json` (name `^[a-z0-9][a-z0-9._-]{0,127}$`, reuse `agent-plugins.ts` `jsonEntry()`/`TURN_HOOKS` shape) + `.mcp.json` substrate entry + `hooks/hooks.json`; `agent-plugins.ts` gains the zcode bundle fn (or dedicated `zcode-connector.ts`); `--check` supported; never writes a token literal.
- **B (spike fails / STACK default):** user-scope `~/.zcode/cli/config.json` merge — `mcp.servers["substrate-mcp"] = { type:http, url:http://127.0.0.1:7410/mcp, headers:{Authorization:"Bearer <literal from /etc/substrate/tokens/zcode>"}, enabled:true }`, strict-schema keys only, unknown keys preserved, 0600, secret-scan clean; printed config block is the installer contract (print; operator installs per ADR 0007).

## Invariants (either branch)

- Projector safety (cursor-mcp precedent): idempotent, identical-entry-is-no-op, refuse-on-differing with instruct-to-remove, refuse symlinks/non-objects, `--remove` deletes only the `substrate` key, workspace `<repo>/.zcode/config.json` never carries a secret.
- Probe semantics: user-scope primary; `.agents/mcp.json` fallback-only; wrong-key-shape entries reported honestly.
- Fixture-only proofs. NEVER write `/etc/substrate/tokens/`, never invent/generate a real token, never write a token literal into the repo. Operator-executed live install belongs to Phase 90, not here.

## Work breakdown (matches Linear)

- **88-n1** (SPE-40849/50): token provisioning rehearsed — `tokenConfig` bearer→zcode, duplicate-across-surfaces refused, `resolveBearer("zcode")` env→file→tokens-dir. Rehearse on fixtures; document operator steps.
- **88-n2** (SPE-40851/52): spike S1 verdict + evidence.
- **88-n3** (SPE-40853–56): connector on winning branch only.
- **88-n4** (SPE-40857/58): docs + rehearsal-env surface (waits for verdict for the branch section).

## Out of scope

Hook wiring (89), E2E live proof (90), production deploy, live-host install.

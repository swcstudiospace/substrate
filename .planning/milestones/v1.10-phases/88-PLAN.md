# Phase 88 PLAN — spike-first, branch-gated

Context: `88-CONTEXT.md`. Worktree `/root/src/worktrees/as-gsd-v110-88` (stacked on 87 branch). Edit only; skip ALL gates/formatters/tests for final verdict (orchestrator verifies). Do not commit. No merges.

## Wave 1 (parallel, no dependency between them)

### Spike S1 — plugin env-expansion verdict (88-n2, SPE-40851)

- Read-only first: zcode 4.0.0 plugin/MCP contract — how a plugin (`.zcode-plugin/plugin.json` + `.mcp.json`) provides an MCP server, and whether `${VAR}` templates in the provided config are expanded (vendor guide pitfall 3 says config-file servers do NOT expand — test the PLUGIN path specifically, which is the open question).
- Live probe on this host: use the absolute zcode binary path (not on PATH). Build a THROWAWAY plugin (in /tmp, never in a repo) whose MCP server config references an env var (e.g. a marker header/value). Launch a headless zcode session with the plugin, observe the effective server config (or the server's received value). Record: exact commands, zcode flags used, observed expansion behavior, logs.
- Verdict output (required): PASS (expands → Branch A) or FAIL (no expansion → Branch B), with the evidence that decides it. No other files touched. If zcode cannot run headless here, report BLOCKED with the exact obstacle (do not simulate the verdict).

### n1 — token provisioning rehearsal (88-n1, SPE-40849)

- Extend ONLY: token/probe server files (`token.ts`, `tokenConfig`/`resolveBearer` owners — discover by grep, read-only first) + their co-located tests. Do NOT touch `packages/cli/src/plugins.ts`, `packages/projector/src`, docs.
- Change: prove bearer→`zcode` mapping resolves env→file→tokens-dir; duplicate-across-surfaces refused. Rehearse with fixture env/files/scratch dirs — NEVER touch `/etc/substrate/tokens/`, never generate or store a real token.
- Output includes the documented operator steps (set `SUBSTRATE_TOKEN_ZCODE`, provision `/etc/substrate/tokens/zcode` 0600) as text for the n4 docs unit — do not execute them.
- Verify: `bun test` on touched suites, all passing.

## Wave 2 (after verdict — orchestrator gates on S1 output)

### n3 — connector on the WINNING branch only (88-n3, SPE-40853–56)

- Branch A: `agent-plugins.ts` zcode bundle fn (or dedicated `zcode-connector.ts` if justified) + fixtures; `--check` supported; never a token literal.
- Branch B: user-scope `~/.zcode/cli/config.json` merge path in the projector (strict-schema keys, preserve unknown keys incl. `plugins.enabledPlugins`, 0600, secret-scan clean) + printed installer contract.
- Either: projector safety rules (idempotent, no-op-on-identical, refuse-on-differing with instruct-to-remove, refuse symlinks/non-objects, `--remove` scoped, no workspace secrets). Probe-semantics assertions for user-scope-primary/fallback-only/wrong-shape-honest.
- Verify: `bun test` on touched suites + projector `--check/--apply` round-trip on fixtures + secret scan clean (no token-like literals in repo).

### n4 — docs + rehearsal surface (88-n4, SPE-40857–58)

- `docs/swarm-workspace.md` or new `docs/zcode-surface.md`: token split + CHOSEN branch + rotation (re-run installer); rehearsal env provisions per-surface token for zcode (harness unchanged, validates against SURFACES generically).
- Verify: docs-link gate files touched consistently; rehearsal env test green.

## Shared non-goals

No live-host install, no production writes, no real tokens, no hook wiring, no new files unless justified in output (path + why inline was impossible). No commits. No lint/format runs.

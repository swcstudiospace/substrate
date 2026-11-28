# Architecture Research

**Domain:** v1.10 zcode Integration — registering `zcode` as a substrate surface and connecting zcode sessions to the existing substrate MCP architecture.
**Researched:** 2026-11-28
**Confidence:** HIGH for all repo integration points (every claim below was read from source at the cited path). HIGH for zcode configuration facts (taken from the zcode client's own shipped skills: `zcode-configuration-guide`, `diagnosing-mcp`, `diagnosing-hooks`, `diagnosing-plugins` 0.3.0). MEDIUM only where a line is marked **[SPIKE]** — two zcode behaviours are undocumented and need a cheap live probe before the phase that depends on them.

> **Context.** Milestone v1.10 (`.planning/PROJECT.md` "Current Milestone"): a zcode session authenticates as its own `zcode` surface and uses substrate tools (brief, memory, docs, planning, ledger) through `substrate-mcp` on `127.0.0.1:7410`, packaged and verified like the other surfaces. Phase numbers start at 87 to stay clear of v1.9 (p79–86, other agents' files).

## Standard Architecture

### System Overview (the surface model, as it exists)

Every agent surface is a *name* plus a *bearer token*. Nothing else about a surface exists server-side: once a name is in the `SURFACES` registry, every server capability keys off it generically.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ zcode host (this runtime)                                                │
│   ~/.zcode/cli/config.json  mcp.servers.{substrate}   ← connector entry  │
│   <repo>/.zcode/config.json mcp.servers.{substrate}   (workspace scope)  │
│   .zcode-plugin/plugin.json (plugin bundle: mcpServers + hooks)          │
│   hooks: SessionStart / UserPromptSubmit / … / Stop (exactly 7 events)   │
└───────────────┬──────────────────────────────────────────────────────────┘
                │ MCP streamable HTTP POST /mcp
                │ Authorization: Bearer <token>   (never a body-claimed surface)
├───────────────▼──────────────────────────────────────────────────────────┤
│ substrate-mcp  127.0.0.1:7410  (packages/mcp-server)                     │
│   surfaceForToken()  bearer → Surface          server.ts:898-899         │
│   Admission  bucket substrate:v1:budget:zcode:<class>   admission.ts     │
│   mcp.ts tools — attributed writer/caller = zcode                        │
├──────────────────────────────────────────────────────────────────────────┤
│   ledger (Greptime agent_events) · memory (Hindsight sub-zcode)          │
│   docs (LightRAG) · planning · skills — all reached via the same server  │
└──────────────────────────────────────────────────────────────────────────┘
```

The client-side mirror is the CLI token resolver (`packages/cli/src/token.ts`): `SUBSTRATE_TOKEN` env → `SUBSTRATE_TOKEN_FILE` → the per-surface file `$SUBSTRATE_TOKENS_DIR/zcode` (default `/etc/substrate/tokens/zcode`, `token.ts:19,74-76`). The name `zcode` already passes the resolver's `SURFACE_NAME` regex (`token.ts:25`) — no token.ts change is needed.

### Component Responsibilities

| Component | Responsibility for zcode | Change needed |
|-----------|--------------------------|---------------|
| `mcp-server` `SURFACES` registry | The one place the surface name exists server-side | **Yes — the core change** |
| `mcp-server` config/token/admission/RBAC | All derive from `SURFACES`; validate names against it | No code change (auto-derives) |
| CLI `plugins` probe | Reports zcode compat truthfully (`token_present` / `mcp_entry` / `hook_present`) | **Yes — `PLUGIN_SURFACES` + `PATHS`** |
| CLI session hooks | Checkpoint triggers; printed host configuration | **Yes — new `zcode` print target** |
| Projector | Connection bundles per host (`agent-plugins.ts`) | **Yes — new zcode target** (connector) |
| Ledger / memory / docs / planning planes | Receive events/writes attributed `surface=zcode` | No change |
| herdr collector | Detects agents in panes → surfaces | No change (herdr 0.9.1 has no zcode id; see pitfalls) |

## Integration Points — the complete inventory

### (1) Registering the surface — substrate side

**The one registry.** `packages/mcp-server/src/types.ts:45-62` — `SURFACES` is a closed literal: 11 agent surfaces, `...SWARM_SURFACES`, `substrate` last. Insert `"zcode"` after `"rivet-agentos"` (before the swarm spread), keeping `substrate` last. **MODIFIED.**

Everything server-side then derives from that one constant with **no further code change**:

| Capability | Where | Why no change |
|---|---|---|
| Bearer→surface map | `packages/mcp-server/src/config.ts:962-1010` (`tokenConfig`) | Iterates `SUBSTRATE_TOKEN_*` env vars and validates against `SURFACES`. Today `SUBSTRATE_TOKEN_ZCODE` throws a boot `ConfigError` ("names no known surface", config.ts:982-985); after registration it is legal. `tokenEnvName` (config.ts:937-938) derives the spelling automatically. |
| Request identity | `server.ts:898-899` (`surfaceForToken`, config.ts:2092) | Bearer names the caller; body-claimed surfaces are never the identity. |
| Admission buckets | `packages/mcp-server/src/admission.ts:70-72,498-515`; per-surface overrides parsed at `config.ts:1869-1881` | Buckets keyed by the bearer's surface; `SUBSTRATE_BUDGET_ZCODE_<CLASS>_RPS/_BURST` overrides start working automatically. |
| Flag registry | `packages/mcp-server/src/flag-registry.ts:184` | `TOKEN_NAMES` is `SURFACES.map(...)`. |
| MCP input validation | `packages/mcp-server/src/mcp.ts:73` | `z.enum(SURFACES)`. |
| Memory RBAC | `packages/mcp-server/src/memory-policy.ts:82,110-163` | Default wildcard grants (`graph-any`, `repo-working`, …) match `"*"` only for known surfaces — zcode becomes a granted writer the moment it is known. |
| Steering sessions / Agent Card | `planning/steering-sessions-store.ts:20`, `agent-card.ts:20` | Validate against `SURFACES`; `/.well-known/agent-card.json?surface=zcode` serves automatically. |
| Desktop + repo allowlists | `config.ts:504-507` (`SUBSTRATE_DESKTOP_SURFACES`), `config.ts:499-505` (`SUBSTRATE_REPO_SCOPES`) | Accept zcode automatically; zcode needs its repos listed when repo scoping is on (phase 72). |
| CLI token resolution | `packages/cli/src/token.ts:25,74-76` | Regex already accepts `zcode`; per-surface file is `$SUBSTRATE_TOKENS_DIR/zcode`. |

**The closed-vocabulary regime — four files change in one diff.** The registry is locked three ways; adding `zcode` breaks all three until they are edited in the same PR (this is by design — the lock test's header, `vocabulary-lock.test.ts:4-10`, states the protocol):

| File | What breaks | Change |
|---|---|---|
| `packages/mcp-server/src/vocabulary-lock.test.ts:33-78` | Literal equality on `[...SURFACES]` | **MODIFIED** — add `"zcode"` at its position |
| `scripts/phase-close-check.ts:99-135` (`REVIEWED_SURFACE_ADDITIONS` / `diffSurfaces`) | `bun run check:phase-close` diffs `SURFACES` index-by-index against baseline + reviewed additions + `substrate`; any insertion shifts indexes and fails | **MODIFIED** — teach the gate the new reviewed addition (and `scripts/phase-close-check.test.ts:115-125`) |
| `docs/event-vocabulary.md` | The reviewed document pinned to the same diff | **MODIFIED** — record zcode as a reviewed surface addition |
| `packages/mcp-server/src/types.ts` | The registry itself | **MODIFIED** |

**The CLI probe registry.** `packages/cli/src/plugins.ts` deliberately *replicates* the registry instead of importing it (header comment lines 6-8, 32: importing would couple the CLI to mcp-server's load graph). Two edits, **both MODIFIED**:

- `PLUGIN_SURFACES` (`plugins.ts:33-44`) — add `"zcode"`.
- `PATHS` (`plugins.ts:111-161`) — add a zcode row. Model: `{ mcp: ".zcode/cli/config.json", marker: "substrate" }` (user-scope config; the marker is the substring proving a substrate entry — `probe()` at 163-175).
  - Known probe limitation to document rather than fix: `PATHS` paths are home-relative, so the workspace scope (`<repo>/.zcode/config.json`) is invisible to the probe. A workspace-only connector reports `absent`, not `present`. Extending `probe` to take a repo-relative path is a small, optional improvement.
  - `hook_present`: if the hook ships via the plugin bundle, there is no single hook *file* at a fixed home path — the plugin's `hooks/hooks.json` lives wherever the plugin is installed (the client caches plugins under `~/.zcode/cli/plugins/cache/...`). Probe the workspace `<repo>/.zcode/config.json` `hooks` block, or leave `hook` unset (tri-state `unknown`) for v1.10 and report the plugin path from the bundle's own `--check`.
- `packages/cli/src/plugins.test.ts` (the `PROBED` map, lines 45-53) — add the zcode row. **MODIFIED.**

**Tests that enumerate surfaces** (verified; none needs more than the edits above):

- `vocabulary-lock.test.ts`, `phase-close-check.test.ts`, `plugins.test.ts` — edited as above.
- `packages/mcp-server/src/admission.test.ts:578` iterates `SURFACES` generically — zcode is covered automatically.
- `packages/mcp-server/src/event-sources.test.ts:93` asserts sample surfaces are in `SURFACES` — unaffected (no new event source rows needed; zcode events use the existing `caller` rule).
- `herdr-map.test.ts` — unchanged (see pitfalls: do not add a herdr mapping).

**Explicitly NOT changed:** `packages/collectors/src/herdr-map.ts:18-28` (`HERDR_AGENT_SURFACES` — herdr 0.9.1's `IntegrationTarget` enum has no zcode id; mapping one would invent detection); `packages/cli/src/token.ts`; `packages/mcp-server/src/config.ts` beyond nothing; `packages/mcp-server/src/hook`-side surface checks (`hook.ts:226` already degrades gracefully for non-claude-code surfaces).

### (2) The zcode-side connector — where the MCP entry lives

Verified against the zcode client's own shipped configuration guide (`~/.zcode/cli/plugins/cache/zcode-plugins-official/zcode-guide/0.3.0/skills/zcode-configuration-guide/SKILL.md` and `diagnosing-mcp/SKILL.md`):

| Scope | File | Key |
|---|---|---|
| User | `~/.zcode/cli/config.json` | `mcp.servers` (nested) |
| User fallback | `~/.agents/mcp.json` | top-level `mcpServers` — read only if the user `.zcode` file has no MCP servers |
| Workspace | `<repo>/.zcode/config.json` (or `<repo>/zcode.json`) | `mcp.servers` |
| Workspace fallback | `<repo>/.agents/mcp.json` | top-level `mcpServers`, same fallback rule |
| Plugin | `<pluginRoot>/.mcp.json` or the manifest's `mcpServers` field | keys namespaced `plugin:<plugin>:<server>` |

- Same-named server: **user overrides workspace**; every scope auto-connects at session start.
- HTTP entry schema (strict — an unknown key silently drops the server): `{ "type": "http", "url": ..., "headers": { "Authorization": ... }, "enabled"?, "timeoutMs"? }`.
- The live user config on this host currently holds only a `plugins` key — no conflicting `substrate` entry exists (verified; the entry will not shadow or be shadowed).

**The decisive constraint.** `diagnosing-mcp` §2: *"Template variables `${...}` are expanded only for plugin-provided MCP servers … Configuration-file MCP servers do **not** expand templates — use absolute paths there."* The v1.2 workspace-install pattern writes the literal templates `${SUBSTRATE_URL}/mcp` + `Bearer ${SUBSTRATE_TOKEN}` (`packages/projector/src/swarm-workspace.ts:56-57`) and relies on the runtime expanding them from its own environment. Claude Code, omp and Grok Build do this; **a zcode config-file entry would send the literal string `Bearer ${SUBSTRATE_TOKEN}`** — and because hooks fail open, the agent would look almost healthy while unbriefed and untraced (the exact failure mode `docs/swarm-workspace.md:86-88` warns about).

Three viable connector designs, in order of preference:

1. **Plugin bundle (primary candidate, one spike).** A substrate zcode plugin: `.zcode-plugin/plugin.json` (manifest requires only `name` matching `^[a-z0-9][a-z0-9._-]{0,127}$`; component fields `commands`/`skills`/`hooks`/`mcpServers`/`agents`) + `.mcp.json` with the substrate entry + `hooks/hooks.json`. Plugin-provided servers *do* expand templates, and the manifest compatibility names `.claude-plugin/` and `.codex-plugin/` are recognized — so the existing Claude bundle shape (`packages/projector/src/agent-plugins.ts:51-63`) is nearly a zcode bundle already. **[SPIKE]** the documented expansion set is `${CLAUDE_PLUGIN_ROOT}`/`${ZCODE_PLUGIN_ROOT}`, `${CLAUDE_PROJECT_DIR}`, `${user_config.KEY}`, plugin-data dir (confirmed by live plugin caches on this host, e.g. `android-emulator/0.1.3/.mcp.json`). Whether an arbitrary env template like `${SUBSTRATE_TOKEN}` expands in a plugin MCP entry is *undocumented*. One cheap probe (configure, restart session, read the admission/identity log) settles it.
2. **stdio shim (recommended default if the spike fails — NEW component).** A small `substrate connect stdio` subcommand (new file, e.g. `packages/cli/src/connect.ts`) bridging stdio ↔ `http://127.0.0.1:7410/mcp`, resolving the bearer itself through `resolveBearer` (`token.ts`) — env → token-file var → `/etc/substrate/tokens/zcode`. The zcode entry is then `{"type":"stdio","command":"<abs path> substrate","args":["connect","stdio"]}`: no template needed, no secret in any config, and the child holds only its own token (the v1.2 "one token per child" property survives intact). Use an absolute command path (`diagnosing-mcp` pitfall 2).
3. **Literal header (owner decision only, not default).** Write the resolved `Authorization` header into user-scope `~/.zcode/cli/config.json`. It sits outside every checkout (so the ADR 0001 S4 git-checkout rationale does not strictly apply) but it is not a substrate-managed 0600 file, and it breaks the projector rule "no token value is ever written to a bundle". Requires an explicit owner decision; the token file (`/etc/substrate/tokens/zcode`, 0600) remains the provisioning source either way.

**Token provisioning (per the v1.2 split, `docs/swarm-workspace.md:72-97`):** the operator generates `openssl rand -hex 32`, sets the same value as `SUBSTRATE_TOKEN_ZCODE` in `/etc/substrate/substrate.env` (0600, server side) and as the first line of the client's token file `/etc/substrate/tokens/zcode` (0600) — or exports `SUBSTRATE_TOKEN` into the zcode session's env file outside every checkout. Never both under two surface names (config.ts refuses duplicate values across surfaces, 1002-1007).

**Print vs write:** ADR 0007 D55-4 governs *hooks* (print, operator installs). For the MCP entry the v1.2 projector precedent is a strict `--plan|--check|--apply` writer with ownership-by-name, refuse-don't-replace semantics (`swarm-workspace.ts` header). For zcode the analogous artifacts are the plugin bundle directory (safe to `--apply` with `agent-plugins.ts --check`) and the user-scope config (operator-edited; the CLI should **print** the exact JSON block, never edit `~/.zcode/cli/config.json` from code). `diagnosing-mcp` pitfall 3/9 and the strict schema make a hand-edited user config the operator's step.

### (3) The zcode session hook

Verified against `diagnosing-hooks/SKILL.md`:

- **Config-file hooks** live under the top-level `hooks` key of `~/.zcode/cli/config.json` or `<repo>/.zcode/config.json`, shaped `{ enabled?, timeoutMs?, maxOutputBytes?, events: { <Event>: [ { matcher?, hooks: [...] } ] } }` — and are **disabled by default: `hooks.enabled: true` is required** or nothing fires.
- **Plugin hooks** live in the plugin's `hooks/hooks.json` with the outer `hooks` wrapper — the *same inner shape as Claude Code*, so `TURN_HOOKS` (`agent-plugins.ts:41-45`) is directly reusable; a plugin hook auto-enables the runner.
- **Events (exactly seven):** `SessionStart` (matcher `startup|resume|clear|compact`), `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `PostToolUseFailure`, `Stop` (matcher tested against the response preview; omit the matcher to match all). `Notification`/`SubagentStop`/`PreCompact` do not exist here.
- `type: "command"` takes `timeout` in **seconds** — the same convention as `CLAUDE_CODE_TIMEOUT_SECONDS` (`hook-config.ts:26`), so the existing timeout math ports unchanged.
- Template variables in the hook command/args: `${CLAUDE_PROJECT_DIR}`/`${ZCODE_PROJECT_DIR}`, `${CLAUDE_SESSION_ID}` (also injected as an env var).

**Mapping proposal** (record it — ADR 0007 currently maps no host event to `baseline`/`context`, and the print text must name a real event, not invent one):

| zcode event | Substrate trigger | Command printed |
|---|---|---|
| `Stop` | `turn` | `substrate session hook turn` (reads `session_id`/`cwd` from the stdin envelope) |
| `SessionStart` (matcher `startup`) | `baseline` | `substrate session hook baseline --session "${CLAUDE_SESSION_ID}" --surface zcode` |
| `UserPromptSubmit` (optional differentiator) | `context` | `substrate session hook context --session "${CLAUDE_SESSION_ID}" --surface zcode` |

**CLI changes:**

- `packages/cli/src/session/hook-config.ts:15` — `HOOK_CONFIG_TARGETS` gains `"zcode"`; `renderHookConfig` (112-125) gains the case printing the zcode-shaped configuration (both the config-file `hooks` block **with `enabled: true`** and/or the plugin `hooks/hooks.json` fragment). Deterministic text, pinned by test like the others. **MODIFIED.**
- `packages/cli/src/session/command.ts` — usage text (line 76) mentions the new target. **MODIFIED.**
- `packages/cli/src/session/hook.ts` — **no change.** The envelope parser (`hook.ts:129-155`) reads `session_id`/`cwd`/`transcript_path`/`turn_no` and tolerates extra fields (Claude Code's envelope carries extras today). Transcript pointers stay claude-code-only by design (`hook.ts:226`); zcode checkpoints work and rollback is the existing `marker-only` default (`packages/cli/src/session/transcript-port.ts:14,232`). **[SPIKE]** verify zcode's Stop stdin payload carries `session_id` + `cwd` (its hook-input schema is not in the shipped docs; one live run settles it, with `--session "${CLAUDE_SESSION_ID}"` as the printed fallback).
- `packages/cli/src/session/hook-install.ts` — **no change.** It stays claude-code-only (header, lines 11-13): the config-file hook shape differs from Claude's settings file, and installing stays an operator step (ADR 0007).

### (4) Data flow — zcode session to ledger

```
operator provisions token (one value, two names)
  ├─ server: SUBSTRATE_TOKEN_ZCODE in /etc/substrate/substrate.env (0600)
  └─ client: /etc/substrate/tokens/zcode (0600) or SUBSTRATE_TOKEN in the session env
        ↓
zcode session start → connector entry loads (plugin or config, auto-connect)
        ↓
MCP POST http://127.0.0.1:7410/mcp   Authorization: Bearer <token>
        ↓
server.ts:898  surfaceForToken(config, authorization) → Surface "zcode"
  (tokenConfig built from SUBSTRATE_TOKEN_*; the bearer names the caller —
   a body-claimed surface is never the bucket or the attribution)
        ↓
admitBatch (admission.ts:498) steps substrate:v1:budget:zcode:<read|write|coordination>
  (per-surface overrides SUBSTRATE_BUDGET_ZCODE_<CLASS>_* parsed from SURFACES)
        ↓
tools run, attributed to zcode (mcp.ts attribution: a tokened caller acts as its own
  surface; supplied-surface params stand for non-swarm surfaces)
  ├─ reads: memory_brief / memory_search / docs_search / planning_status / graph_get …
  └─ writes: memory_write → writer "zcode" (RBAC wildcard grants now match),
             events_emit → agent_events rows surface=zcode (hash/prev chain)
        ↓
ledger (Greptime) · memory bank agent:zcode / sub-zcode · Agent Card ?surface=zcode
        ↓
hooks (if installed): Stop → `substrate session hook turn` → checkpoint note,
  emitted as the caller's surface ("caller" rule, event-sources.ts)
        ↓
substrate plugins --json reports zcode truthfully (plugins.ts:192-203)
```

No new plane credentials: zcode reaches every plane through `substrate-mcp` over loopback, like every other surface. The Grok Bot connector pattern (OAuth gateway, separate service) is *not* needed.

### (5) E2E verification surface

- `scripts/rehearsal.ts` — **no code change.** The harness validates `--surfaces` against `SURFACES` (160-161) and provisions per-surface tokens generically (1067-1074, 0600 token files under the run dir). After registration: `bun run rehearsal up --surfaces claude-code,zcode` works as-is.
- The proof script then drives a real zcode session with the connector: brief resolves, `memory_search`/`docs_search`/planning tools answer, ledger rows carry `surface=zcode`, admission buckets appear, and `substrate plugins --json` shows zcode `registry=yes, token=yes, mcp=present`.

## Suggested Phase Decomposition (phases 87+)

```
87 registration ──► 88 connector ──► 89 hook ──► 90 E2E verification
      │                  │  ▲              ▲
      │                  └──┴── both consume the two cheap spikes
      │                     (plugin template expansion; Stop envelope shape),
      │                     runnable in 87's spike window
      └── nothing downstream can start until SURFACES carries zcode:
          the token var is illegal (boot ConfigError) and the rehearsal
          harness refuses the surface name before 87 lands
```

**Phase 87 — Surface registration and vocabulary gate.**
Addresses: registry membership, admission, RBAC, agent card, probe truthfulness.
Files: `types.ts`, `vocabulary-lock.test.ts`, `scripts/phase-close-check.ts` + test, `docs/event-vocabulary.md`, `plugins.ts` (`PLUGIN_SURFACES` + `PATHS`), `plugins.test.ts`.
Why first: every later artifact (token provisioning, connector, hook print, E2E) is refused until the name is registered. Small, mechanical, reviewable as the "reviewed surface addition" the vocabulary regime demands.

**Phase 88 — Connector: token provisioning + MCP entry.**
Addresses: `SUBSTRATE_TOKEN_ZCODE` + 0600 `/etc/substrate/tokens/zcode`, the zcode plugin bundle (`agent-plugins.ts` new target or a dedicated `zcode-connector.ts`), the printed user/workspace config block, the spike verdict (template expansion), and — if needed — the `substrate connect stdio` shim (the only genuinely NEW runtime component).
Depends on 87. Contains the **[SPIKE]** for plugin template expansion; the shim decision falls out of it.

**Phase 89 — Session hook configuration for zcode.**
Addresses: `hook-config.ts` `zcode` target printing the `enabled: true` config-file block and/or plugin `hooks/hooks.json`; the trigger-mapping decision (Stop→turn, SessionStart→baseline) recorded alongside ADR 0007; the Stop-envelope **[SPIKE]**.
Depends on 87 only (the print target is independent of 88); the live hook *proof* folds into 90.

**Phase 90 — E2E verification.**
Addresses: rehearsal twin with `--surfaces zcode`, live zcode session proof (brief, memory, docs, planning attributed to zcode), ledger rows, admission buckets, `substrate plugins --json` truthfulness, repo-scope grant if scoping is enabled (`SUBSTRATE_REPO_SCOPES`).
Depends on 87+88 (and 89 for the hook leg of the proof). Production deploy stays operator-gated per project constraint.

## New Components vs Modified Files

| # | File | New/Modified | Phase | What |
|---|------|--------------|-------|------|
| 1 | `packages/mcp-server/src/types.ts` | Modified | 87 | `"zcode"` in `SURFACES` (after `rivet-agentos`, `substrate` stays last) |
| 2 | `packages/mcp-server/src/vocabulary-lock.test.ts` | Modified | 87 | Closed literal gains `"zcode"` |
| 3 | `scripts/phase-close-check.ts` (+ `.test.ts`) | Modified | 87 | Gate accepts the reviewed zcode addition |
| 4 | `docs/event-vocabulary.md` | Modified | 87 | Reviewed-addition record |
| 5 | `packages/cli/src/plugins.ts` | Modified | 87 | `PLUGIN_SURFACES` + `PATHS` zcode row |
| 6 | `packages/cli/src/plugins.test.ts` | Modified | 87 | Probe test rows |
| 7 | `packages/projector/src/agent-plugins.ts` (or new `packages/projector/src/zcode-connector.ts`) | Modified (new bundle fn) | 88 | `zcodeBundle()`: `.zcode-plugin/plugin.json` + `.mcp.json` + `hooks/hooks.json`, reusing `jsonEntry()`/`TURN_HOOKS` |
| 8 | `packages/cli/src/connect.ts` (proposed) | **New** | 88 | `substrate connect stdio` — stdio↔HTTP bridge resolving the bearer via `token.ts` (only if the template spike fails; the design hedge) |
| 9 | `packages/cli/src/session/hook-config.ts` | Modified | 89 | `zcode` target; deterministic printed config |
| 10 | `packages/cli/src/session/command.ts` | Modified | 89 | Usage text for the new target |
| 11 | `packages/cli/src/session/hook-config.test.ts` (+ hook tests) | Modified | 89 | Pin the printed zcode text |
| 12 | `docs/swarm-workspace.md` (or a new `docs/zcode-surface.md`) | Modified/New | 88 | The zcode connector + token split documented |
| — | `packages/cli/src/token.ts` | Not changed | — | Regex + per-surface file already accept zcode |
| — | `packages/mcp-server/src/config.ts`, `admission.ts`, `memory-policy.ts`, `flag-registry.ts`, `mcp.ts` | Not changed | — | All derive from `SURFACES` |
| — | `packages/cli/src/session/hook.ts`, `hook-install.ts`, `transcript-port.ts` | Not changed | — | Graceful defaults for non-claude-code surfaces |
| — | `scripts/rehearsal.ts` | Not changed | — | Validates against `SURFACES`; per-surface tokens generic |
| — | `packages/collectors/src/herdr-map.ts` | Not changed | — | herdr has no zcode agent id yet (see pitfalls) |

## Architectural Patterns

### Pattern 1: Registry-derivative configuration (already built — rely on it)

**What:** one `as const` surface list; every per-surface capability (tokens, budgets, RBAC, cards, harness) iterates or validates against it.
**When:** adding a surface. Resist adding per-feature surface lists.
**Trade-off:** the deliberate CLI replication (`PLUGIN_SURFACES`) and the closed-vocabulary gates mean "add a name" touches 4-6 files in lockstep — by design, so the change is reviewed rather than accidental.

### Pattern 2: Print-don't-install (ADR 0007 D55-4)

**What:** the CLI prints exact, deterministic host configuration; the operator installs it.
**When:** anything living in the host's own config (`~/.zcode/cli/config.json`, plugin installs).
**Trade-off:** one manual step per host; in exchange the repository never edits a host's live config and never holds credentials.

### Pattern 3: Token as identity, never as config content (v1.2 workspace split)

**What:** the same secret has two names — server-side `SUBSTRATE_TOKEN_ZCODE`, client-side `SUBSTRATE_TOKEN` or the 0600 tokens-dir file; config files name the variable, never the value.
**When:** the connector, always.
**Trade-off:** zcode's no-template-expansion rule for config files forces either the plugin path (spike) or the stdio shim; do not trade the invariant away for convenience.

## Anti-Patterns

### Anti-Pattern 1: Registering zcode in only one of the lockstep files

**What people do:** edit `types.ts` and ship.
**Why it's wrong:** `vocabulary-lock.test.ts` and `bun run check:phase-close` fail at close; `docs/event-vocabulary.md` drifts from the table it documents.
**Do this instead:** one diff: `types.ts` + lock test + `phase-close-check.ts` (+ its test) + `event-vocabulary.md`; and always in tandem `plugins.ts` (`PLUGIN_SURFACES` *and* `PATHS` — the replication is documented and deliberate).

### Anti-Pattern 2: Assuming Claude Code's config semantics port to zcode

**What people do:** print the Claude `${SUBSTRATE_TOKEN}` template entry and tell the operator to paste it into `~/.zcode/cli/config.json`.
**Why it's wrong:** zcode does not expand config-file templates; the session sends a literal bearer, gets 401/anonymous, and — because everything fails open — looks healthy while unbriefed and untraced.
**Do this instead:** plugin bundle (after the spike) or the stdio shim; verify with a live authorized call, not a clean exit.

### Anti-Pattern 3: Inventing zcode integrations the host does not declare

**What people do:** add `HERDR_AGENT_SURFACES.zcode`, a zcode `hook-install` target, or transcript-ref support preemptively.
**Why it's wrong:** herdr 0.9.1 has no zcode `IntegrationTarget` (mapping one invents detection); ADR 0007 maps no zcode events, and `hook-install` is claude-code-only by recorded decision; zcode transcript pointers are unverified.
**Do this instead:** leave the graceful defaults (marker-only rollback, no transcript pointer) and record the SessionStart→baseline mapping as the one new decision.

## Scaling Considerations

| Scale | Impact of adding zcode |
|-------|------------------------|
| One host, a few sessions | One more bearer map entry, one budget bucket per class, one memory bank (`agent:zcode`), one plugin cache dir. Negligible. |
| All 11 surfaces active + swarm | Bucket keys and metric labels grow linearly with surfaces — already the model (`surface` is a bounded metric label, `admission.ts:388-390`). |
| Surfaces with distinct load profiles | Use `SUBSTRATE_BUDGET_ZCODE_<CLASS>_RPS/_BURST` overrides after shadow-mode observation; no code. |

## Integration Points

### External Services

| Service | Integration Pattern | Notes |
|---------|---------------------|-------|
| zcode client (this runtime) | Plugin bundle and/or config-file MCP entry; plugin/config hooks | Templates expand only for plugin servers; config-file hook schema needs `enabled: true`; strict entry schema drops unknown keys |
| substrate-mcp (existing) | MCP streamable HTTP `127.0.0.1:7410/mcp`, Bearer | The only door; no direct plane credentials for zcode |

### Internal Boundaries

| Boundary | Communication | Notes |
|----------|---------------|-------|
| cli ↔ mcp-server | Registry *replication* (`PLUGIN_SURFACES`) | Change both sides in one diff; documented decoupling, not drift |
| projector ↔ cli | Hook command string contract (`TURN_HOOK_COMMAND` = `CLAUDE_CODE_HOOK_COMMAND`) | Reuse for the zcode bundle so a drift fails a test, not a host |
| operator ↔ substrate | `/etc/substrate/substrate.env` (server) + 0600 token file (client) | `docs/swarm-workspace.md` split; store-lock secret scan guards tracked files |

## Confidence Assessment

| Area | Confidence | Reason |
|------|------------|--------|
| Registration file map (new vs modified) | HIGH | Every file read at source; the lockstep behaviour of the gates is stated in their own headers |
| Server-side auto-derivation | HIGH | `tokenConfig`, admission, RBAC, flag registry, mcp schema all cite `SURFACES` directly |
| zcode config locations & schemas | HIGH | From the client's shipped 0.3.0 skills; live host config cross-checked (no existing substrate entry) |
| Connector design | MEDIUM→HIGH after spike | The no-template-expansion constraint is documented HIGH; arbitrary-env expansion in plugin MCP entries is undocumented — one probe settles it |
| Hook mapping | MEDIUM→HIGH after spike | Event/matcher/timeout model documented HIGH; zcode's Stop stdin envelope shape is not — one live run settles it |
| Phase decomposition | MEDIUM | Dependencies are structural (registration precedes everything); sizing is an estimate |

## Open Questions (phase-specific, cheap to close)

- **[SPIKE, phase 88]** Does a plugin-provided zcode MCP entry expand `${SUBSTRATE_TOKEN}` / `${SUBSTRATE_URL}`? If yes, the plugin bundle alone suffices; if no, build `substrate connect stdio` (new component #8).
- **[SPIKE, phase 89]** Does zcode's `Stop` hook stdin envelope carry `session_id` and `cwd` in the substrate parser's shape? Printed config can hedge with `--session "${CLAUDE_SESSION_ID}"` regardless.
- **[Owner decision, phase 88]** Whether to permit a literal Authorization header in user-scope config as a last-resort connector (breaks the no-secret-in-config rule; not recommended).
- **[Owner decision, phase 87]** Placement of `"zcode"` in the `SURFACES` literal (recommended: with the agent surfaces, after `rivet-agentos`) — any position shifts the phase-close index diff, so the gate edit follows the placement either way.
- **[Deferred]** herdr detection of zcode panes (`HERDR_AGENT_SURFACES.zcode`) — only when herdr grows a zcode `IntegrationTarget`.

## Sources

- Repo (all HIGH, read 2026-11-28): `packages/mcp-server/src/types.ts` (SURFACES), `config.ts` (tokenConfig 962-1010, tokenEnvName 937-938, budget overrides 1869-1881, surfaceForToken 2092), `admission.ts` (buckets, ROUTE/TOOL_CLASSES), `mcp.ts` (surfaceSchema 73, attribution), `memory-policy.ts` (wildcard grants, isKnownSurface), `flag-registry.ts:184`, `planning/steering-sessions-store.ts:20`, `agent-card.ts`; `packages/cli/src/plugins.ts` (PLUGIN_SURFACES, PATHS, probe), `token.ts`, `session/hook-config.ts`, `session/hook.ts` (envelope 129-155, transcript gate 226), `session/hook-install.ts`, `session/transcript-port.ts`, `session/command.ts`, `index.ts` (plugins wiring, DEFAULT surface), `steer/index.ts:73`; `packages/projector/src/swarm-workspace.ts` (templates 54-75), `agent-plugins.ts` (bundles); `packages/collectors/src/herdr-map.ts`, `event-sources.ts` + `event-sources.test.ts`; `scripts/phase-close-check.ts` + test, `scripts/rehearsal.ts`; `packages/mcp-server/src/vocabulary-lock.test.ts`, `admission.test.ts:578`, `plugins.test.ts`
- Repo docs (HIGH): `docs/swarm-workspace.md` (token split, expand-from-env premise), `docs/event-vocabulary.md` (closed vocabulary), `docs/adr/0007-checkpoint-triggers-and-sibling-hooks.md` (D55-4, printed configuration, operator install), `docs/config-reference.md` (surface-derived flags)
- Planning (HIGH): `.planning/PROJECT.md` (v1.10 goal, target features, phase numbering 87+), `.planning/STATE.md` (milestone v1.10, status planning)
- zcode client (HIGH, shipped skills 0.3.0): `zcode-configuration-guide/SKILL.md`, `diagnosing-mcp/SKILL.md` (locations, strict schema, template rule), `diagnosing-hooks/SKILL.md` (7 events, enabled flag, shapes, timeouts), `diagnosing-plugins/SKILL.md`; live plugin caches (`android-emulator/0.1.3/.mcp.json`) and live `~/.zcode/cli/config.json` structure (keys only; no secrets read)

---
*Architecture research for: Agent Substrate v1.10 zcode Integration*
*Researched: 2026-11-28*

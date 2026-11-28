# Stack Research

**Domain:** Agent-surface integration — adding the `zcode` surface (Kimi-based coding-agent CLI/GUI) to the existing Agent Substrate (v1.10 milestone)
**Researched:** 2026-11-28
**Confidence:** HIGH (every integration fact below verified against on-disk vendor documentation shipped with the zcode client, the live zcode install, and the substrate source; the five UNVERIFIED items are called out explicitly and none is load-bearing)

## Executive verdict

**Zero new npm dependencies.** The zcode integration is a configuration-and-provisioning milestone, not a framework milestone. Everything ships inside the existing Bun/TypeScript workspace: add `"zcode"` to two constants, extend the `substrate plugins` probe with zcode's config paths (the token resolver is already surface-generic — untouched), and extend the `substrate session hook` printed host configuration. The substrate-mcp HTTP transport (`http://127.0.0.1:7410/mcp`, Bearer admission) is consumed by zcode as-is.

**One genuine stack delta versus the other surfaces:** zcode's configuration-file MCP servers do **not** expand `${VAR}` templates (vendor guide, pitfall 3 — verified). The v1.2 workspace-install pattern for other surfaces writes `Authorization: Bearer ${SUBSTRATE_TOKEN}` and relies on the host expanding it (verified live in `/root/.claude.json` for claude-code). That pattern does **not** port to zcode config files. The zcode installer must inline the **literal token** read from `/etc/substrate/tokens/zcode` into the header of `~/.zcode/cli/config.json` (mode 0600 on this host — the "secret outside every checkout" invariant holds). A zcode plugin (which does expand templates) is the deferred alternative route.

## zcode contract facts (verified on disk — the integration surface)

Primary source: the vendor-shipped guides inside the running client (zcode-guide plugin 0.3.0, client release `4.0.0-linux-x64-e68f1d7b9453` under `/root/.zcode/server/releases/`), cross-checked against the official public docs ([zcode.z.ai — MCP](https://zcode.z.ai/en/docs/mcp-services), which match on every path and key shape) and the live filesystem.

### 1. MCP client configuration — paths and schema

| Scope | File | Key | Notes |
|---|---|---|---|
| User (primary) | `~/.zcode/cli/config.json` | `mcp.servers` (nested) | Exists on this host (mode 0600, 186 bytes); currently holds only `plugins.enabledPlugins`, so `mcp` and `hooks` are additive keys |
| User (fallback) | `~/.agents/mcp.json` | `mcpServers` (top-level) | Read **only if** the user `.zcode` file defines no MCP servers; does not exist on this host yet |
| Workspace (primary) | `<repo>/.zcode/config.json` (or `<repo>/zcode.json`) | `mcp.servers` (nested) | Every directory from the repo root down to the working directory is read |
| Workspace (fallback) | `<repo>/.agents/mcp.json` | `mcpServers` (top-level) | Same same-scope fallback rule; no repo under `/root/src/repos/` has `.zcode/` or `.agents/mcp.json` yet |

Verified behavior (from `diagnosing-mcp/SKILL.md` §1–2 and the configuration guide):

- **Key-shape asymmetry is a silent-failure trap:** `.zcode` files use nested `mcp.servers`; `.agents/mcp.json` uses top-level `mcpServers`. Wrong key = server silently dropped (guide pitfall 12). The sibling researcher's contract facts are confirmed verbatim.
- **Fallback is shadowed per scope:** once a scope's `.zcode` file defines any MCP server, that scope's `.agents/mcp.json` is ignored entirely for that scope.
- **Strict schema:** an unknown key on a server entry causes the entry to be dropped (guide pitfall 5). Allowed http fields: `url` (required), `headers`, `enabled`, `timeoutMs`; `type` may be omitted (a `url` implies `http`), but prefer explicit `"type": "http"` because the desktop app-managed path expects canonical fields (guide §2).
- **Default timeout 30000 ms**; raise with `"timeoutMs"` if needed (not needed for substrate-mcp on loopback).
- **Override order:** CLI → environment → user → workspace → system; **user overrides workspace** for a same-named server. Write the substrate entry in user scope; then no workspace file can shadow or duplicate it.
- **Auto-connect:** servers from every scope (including workspace) are trusted and connected automatically at session start — no trust-gate step in the installer.

Canonical substrate entry for zcode (what the installer writes, token inlined — see §2 below):

```json
{
  "mcp": {
    "servers": {
      "substrate-mcp": {
        "type": "http",
        "url": "http://127.0.0.1:7410/mcp",
        "headers": { "Authorization": "Bearer <literal token from /etc/substrate/tokens/zcode>" },
        "enabled": true
      }
    }
  }
}
```

### 2. `${VAR}` expansion in headers — **NO for config files** (the delta)

- `diagnosing-mcp/SKILL.md` §2 and pitfall 3: "Template variables `${...}` are expanded only for plugin-provided MCP servers … Configuration-file MCP servers do **not** expand templates." Pitfall 3's symptom is "`${...}` reaches the process literally."
- The documented expansion set (even for plugins) is `${CLAUDE_PLUGIN_ROOT}` / `${ZCODE_PLUGIN_ROOT}`, `${CLAUDE_PROJECT_DIR}`, `${user_config.KEY}` — **arbitrary env vars such as `${SUBSTRATE_TOKEN}` are not in the documented set anywhere.**
- Contrast verified live: `/root/.claude.json` carries the claude-code entry `"Authorization": "Bearer ${SUBSTRATE_TOKEN}"`, which works because Claude Code expands it. Copying that line into `~/.zcode/cli/config.json` would send the literal string `Bearer ${SUBSTRATE_TOKEN}` → substrate Bearer admission mismatch → 401 on every call.
- Consequence: the zcode connector step is "read `/etc/substrate/tokens/zcode`, merge the literal token into the user-scope config header, keep the file at 0600, preserve unknown keys and JSON validity." Token rotation = re-run the installer (same story as re-provisioning any per-surface token file).

### 3. Hooks (session lifecycle) and skill/agent packaging

From `diagnosing-hooks/SKILL.md` and the configuration guide — all confirmed against the sibling researcher's contract facts:

- **Location:** top-level `hooks` key in the same `~/.zcode/cli/config.json` (or workspace `<repo>/.zcode/config.json`), shaped `hooks.events.<Event>: [{ matcher?, hooks: [...] }]`. **Config-file hooks are disabled by default — `hooks.enabled: true` is required** (any plugin-contributed hook auto-enables the runner). The live config.json has no `hooks` key, so this is additive.
- **Exactly seven events:** `SessionStart` (matchers `startup` / `resume` / `clear` / `compact`), `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `PostToolUseFailure`, `Stop`. `Notification`, `SubagentStop`, `PreCompact` are **not** supported — the substrate printed host configuration must map checkpoint/brief/steering/baseline triggers onto these seven only (recommendation: SessionStart on all matchers → checkpoint/baseline; UserPromptSubmit → brief + steering read; the final trigger policy belongs to the CLI's existing code).
- **Hook types:** `command` (shell string; `timeout` in **seconds**, `timeoutMs` overrides) and `process` (executable + `args[]`, no shell, `timeoutMs` in ms). Fields are strict per type; mixing drops the hook.
- **Template variables in hook commands:** `${CLAUDE_PROJECT_DIR}` / `${ZCODE_PROJECT_DIR}` and `${CLAUDE_SESSION_ID}` are expanded in the command and args **and injected as environment variables** — a zcode hook script can locate the repo and session without extra plumbing.
- **Output contract:** stdout parsed as **strict JSON — any extra key fails validation**; `additionalContext` is injected into the conversation; empty output is fine; exit `0` pass, `2` block, other non-zero error. So the zcode hook invocation of substrate must emit exactly `{"additionalContext": "..."}` or nothing.
- **`async` has no runtime effect** — hooks run inline and block the session. The substrate hook command must be fast and fail-open (the existing 1.5 s `fetchBrief` timeout discipline applies) and the installer should set an explicit small `timeoutMs` (e.g. 2000–3000) rather than inherit the 60000 ms default, so a substrate outage cannot stall zcode sessions for a minute.
- **Hooks cannot call MCP tools** (substrate constraint) — the zcode hook command goes through the plain-HTTP `POST /brief` / `POST /events` endpoints exactly like every other surface.
- **No trust gate** for non-plugin config-file hooks once enabled — no approval step to automate.

**Skill / agent / instruction packaging (no deps, filesystem conventions):**

| Resource | User scope | Workspace scope | Merge rule |
|---|---|---|---|
| Skills | `~/.zcode/skills/`, `~/.agents/skills/` | `<repo>/.zcode/skills/` (every dir level from cwd to repo root), `<repo>/.agents/skills/` | First same-named skill in discovery order wins; plugin roots are lowest precedence |
| Commands | `~/.zcode/commands/`, `~/.agents/commands/` | `<repo>/.zcode/commands/`, `<repo>/.agents/commands/` | First normalized name wins; nested dirs join with `:` (`review/code.md` → `/review:code`) |
| Instructions | `~/.zcode/AGENTS.md` | `<repo>/AGENTS.md` (searched upward from cwd to detected project root) | User file injected first, workspace file later (workspace can narrow user defaults) |

zcode **does read `<repo>/AGENTS.md`** — but workspace instruction discovery stops at the detected project root, so the parent-directory `/root/src/repos/AGENTS.md` (test commands, loop conventions) is not guaranteed to load. Repo-level `AGENTS.md` is documentation, not wiring; MCP config and hooks do the wiring.

### 4. Substrate registration points (verified in-repo; no dependency changes)

| Integration point | File (verified) | Current state |
|---|---|---|
| mcp-server surface registry | `packages/mcp-server/src/types.ts:45` (`SURFACES`) | 11 agent surfaces + swarm + `substrate`; no `zcode` — add it |
| CLI compat probe registry | `packages/cli/src/plugins.ts:33` (`PLUGIN_SURFACES`) | 10 surfaces; add `zcode` and teach the probe to check `~/.zcode/cli/config.json` → `mcp.servers` plus the `.agents/mcp.json` fallback rules |
| Token resolver | `packages/cli/src/token.ts` (`SUBSTRATE_TOKEN` env → `SUBSTRATE_TOKEN_FILE` → per-surface file in `SUBSTRATE_TOKENS_DIR` or `DEFAULT_TOKENS_DIR=/etc/substrate/tokens`) | Surface-generic already; only the `/etc/substrate/tokens/zcode` file (0600) needs provisioning — the dir holds ten per-surface 0600 files and no `zcode` yet |
| Session hook printed config | `substrate session hook` (v1.6 phase 61; four checkpoint triggers printed since Run 13) | Extend the printed host configuration with a zcode section (seven events, matchers, hook command, `hooks.enabled: true` reminder, explicit `timeoutMs`) |

Existing dependency baseline (verified in `packages/*/package.json`): `cli` has only workspace deps; `mcp-server` has `@modelcontextprotocol/sdk` `^1.32.1`, `zod` `^4.6.7` plus workspace deps. Nothing for zcode touches these.

## Recommended Stack

### Core Technologies

| Technology | Version | Purpose | Why Recommended |
|------------|---------|---------|-----------------|
| Existing Bun + TypeScript workspace | as-is (no bump) | All registration, probing, and installer code | The milestone adds constants and config writers; zero new runtime requirements |
| `@modelcontextprotocol/sdk` | `^1.32.1` (existing) | substrate-mcp streamable HTTP on `127.0.0.1:7410` | zcode's `http` transport is a standard MCP client; no server-side change for zcode |
| Node `JSON.parse`/`JSON.stringify` | built-in | Merge `~/.zcode/cli/config.json` | The file is strict JSON (a syntax error drops MCP servers wholesale — guide pitfall 9); the live file is plain JSON. A merge must preserve unknown keys (`plugins.enabledPlugins` already lives there) |
| zcode user config `~/.zcode/cli/config.json` → `mcp.servers.substrate-mcp` | client 4.0.0 | The connector | Auto-connects at session start, user scope outranks workspace, and the file sits outside every checkout at 0600 — the v1.2 security invariant holds |
| `/etc/substrate/tokens/zcode` (0600) | existing pattern | Per-surface token | Resolver is already generic; only provisioning is new |
| zcode config-file hooks (`hooks` key, `enabled: true`) | client 4.0.0 | Session hook wiring | Seven events map onto substrate's checkpoint/brief/steering triggers; no plugin packaging needed |

### Supporting Libraries

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| None | — | — | No new library is justified by this milestone. If a later milestone ships a zcode plugin (marketplace packaging), that is zcode-side content, not an npm dep of this repo |

### Development Tools

| Tool | Purpose | Notes |
|------|---------|-------|
| Existing test gate (`npm test` / `npm run lint`) | Regression for registry/probe/hook-config changes | zcode cases join the existing `substrate plugins` and token tests |
| `substrate plugins --json` | E2E compat probe must report zcode truthfully | Extend the probe's config-path checks with the `.zcode`/`.agents` fallback semantics |
| zcode **Settings → MCP** page | Manual inspection during E2E verification | Status shows connected/failed per server; restart the session after config edits (guide §3) |
| Local substrate-mcp (rehearsal harness) | Local-first proofs per the milestone constraint | Production deploy stays operator-gated |

## Installation

```bash
# Nothing to npm install. The whole "install" is provisioning, performed by the new installer:
# 1. Token: write /etc/substrate/tokens/zcode (0600), minted by the substrate token flow.
# 2. Connector: merge into ~/.zcode/cli/config.json (preserve unknown keys, keep 0600):
#      mcp.servers["substrate-mcp"] = {
#        "type": "http",
#        "url": "http://127.0.0.1:7410/mcp",
#        "headers": { "Authorization": "Bearer <LITERAL token>" },   # NOT ${SUBSTRATE_TOKEN}
#        "enabled": true
#      }
# 3. Hooks (optional): merge a top-level "hooks" block into the same file with
#      "hooks": { "enabled": true, "events": { "SessionStart": [...], "UserPromptSubmit": [...] } }
#    hook commands emit strict {"additionalContext": "..."} and set an explicit timeoutMs ~2000-3000.
# 4. npm dependencies changed: none.
```

## Alternatives Considered

| Recommended | Alternative | When to Use Alternative |
|-------------|-------------|-------------------------|
| Literal token inlined in user-scope `config.json` header | zcode plugin shipping the substrate MCP server (plugin servers expand `${...}`, incl. `${user_config.KEY}` for plugin-managed values) | If token rotation without a file rewrite, or marketplace distribution to many hosts, becomes a requirement. Deferrable; costs plugin packaging (`.zcode-plugin/plugin.json`, marketplace) |
| User-scope connector entry | Workspace `<repo>/.zcode/config.json` entry | Never for the token (it would be committed). User scope also outranks workspace, so a workspace entry can only be shadowed, not additive |
| Config-file hooks with `hooks.enabled: true` | zcode plugin `hooks/hooks.json` (runner auto-enables) | Only if the plugin route is chosen anyway; otherwise config-file hooks are simpler and have no trust gate |
| HTTP MCP transport (existing) | stdio substrate-mcp child spawned by zcode | Never — it would bypass the one-server Bearer admission model and multiply processes; HTTP + per-surface token is the validated pattern on all 10 existing surfaces |
| `JSON.parse` merge | A JSON5/JSONC parser | Never — the config file is strict JSON and comment tolerance is undocumented; do not add a parser dep for this |

## What NOT to Use

| Avoid | Why | Use Instead |
|-------|-----|-------------|
| `Authorization: Bearer ${SUBSTRATE_TOKEN}` in zcode config files | Config-file MCP servers do not expand `${...}` (vendor guide pitfall 3) — the literal string reaches substrate and every call 401s | Inline the literal token from `/etc/substrate/tokens/zcode` |
| Top-level `mcpServers` inside a `.zcode/config.json`, or nested `mcp.servers` inside `.agents/mcp.json` | Wrong key shape = silent no-op (guide pitfall 12); fallback ignored once the same scope's `.zcode` has servers | Nested `mcp.servers` in `.zcode` files; top-level `mcpServers` only in `.agents/mcp.json` |
| Unknown keys on a server entry (e.g. Claude-style `env` on an http server) | Strict schema — the server is dropped without an error surface in-file (guide pitfall 5) | Exactly `type`/`url`/`headers`/`enabled`/`timeoutMs` for http |
| `async: true` on zcode hooks | The field has no runtime effect; hooks always run inline (guide pitfall 9) | Fast fail-open hook command + explicit small `timeoutMs` |
| The "environment" MCP scope as a token channel | Its mechanism is undocumented anywhere — UNVERIFIED | User-scope config with literal token |
| New npm dependencies / frameworks | Nothing in the integration needs one; the milestone is constants + config provisioning | Existing workspace tooling only |
| Relying on `<repo>/AGENTS.md` discovery for substrate wiring | Workspace AGENTS.md search stops at the detected project root; parent-dir files are not guaranteed | MCP config + hooks do the wiring; AGENTS.md is documentation only |

## Stack Patterns by Variant

**If provisioning this single VPS user (the milestone's E2E scope):**
- Write user-scope `~/.zcode/cli/config.json` (connector with literal token) + `/etc/substrate/tokens/zcode` (0600) + hooks block with `enabled: true`.
- Because user overrides workspace and all scopes auto-connect, one file write makes every zcode workspace on the host substrate-aware.

**If a repo needs a different substrate endpoint (worktree/twin installs):**
- Workspace `<repo>/.zcode/config.json` may carry a different `url` — but user scope still wins for a same-named server, so a workspace override needs a different server name or must stay out of user scope. Prefer user scope; keep workspace files free of secrets.

**If the token must remain variable-expanded (rotation without rewrite):**
- Take the zcode-plugin route (plugin servers expand templates; `${user_config.KEY}` maps to plugin settings). Defer unless required — it is a packaging project, not a config write.

## Version Compatibility

| Package A | Compatible With | Notes |
|-----------|-----------------|-------|
| zcode client 4.0.0-linux-x64 (this host) | zcode-guide plugin 0.3.0 docs | The guides describe current behavior (workspace auto-connect, seven events, strict schema) — treat them as authoritative for this client generation |
| `@modelcontextprotocol/sdk` `^1.32.1` (substrate-mcp) | zcode http client "Protocol version: Auto" | Public docs mention an "Auto (recommended) / Legacy compatibility" protocol choice. Streamable HTTP negotiates at initialize, so Auto should be fine; if the E2E phase sees a protocol-negotiation failure, switch the entry to Legacy compatibility in Settings → MCP or bump the SDK within `^1.x`. MEDIUM confidence — verify in the E2E phase |
| Config-file schema | Strict / unknown-key-intolerant | Any installer merge must round-trip the existing file (the live file already carries `plugins.enabledPlugins`) |

## UNVERIFIED (do not build on these without a phase probe)

1. **"environment" MCP scope mechanism** — named only in the override order (CLI → environment → user → workspace → system) in the bundled guide; no mechanism documented on disk or publicly. LOW confidence.
2. **Exact hook stdin payload schema** — hooks receive event input and matchers test prompt/tool values, but the stdin JSON fields are not enumerated in the guides. A live probe in the hook phase should capture one event's stdin before the installer depends on any field. (Not needed if the hook command relies on `${ZCODE_PROJECT_DIR}`/`${CLAUDE_SESSION_ID}` only.)
3. **Arbitrary env-var expansion for plugin servers** — the documented plugin expansion set excludes `${SUBSTRATE_TOKEN}`; undocumented expansions must not be assumed.
4. **MCP protocol-version negotiation** against SDK 1.32.1 — expected fine (Auto), verified only in E2E.
5. **JSONC/comment tolerance of `config.json`** — undocumented; treat as strict JSON.

## Sources

- `/root/.zcode/cli/plugins/cache/zcode-plugins-official/zcode-guide/0.3.0/skills/zcode-configuration-guide/SKILL.md` — scopes, key shapes, discovery order, hooks `enabled: true`, seven events, skills/AGENTS.md locations (vendor-shipped, HIGH)
- `/root/.zcode/cli/plugins/cache/zcode-plugins-official/zcode-guide/0.3.0/skills/diagnosing-mcp/SKILL.md` — config locations/precedence table, strict schema, no-expansion rule (§2, pitfalls 3, 5, 9, 12), auto-connect, timeout default (HIGH)
- `/root/.zcode/cli/plugins/cache/zcode-plugins-official/zcode-guide/0.3.0/skills/diagnosing-hooks/SKILL.md` — hooks schema, seven events, matchers, command/process fields, strict stdout JSON, exit codes, async no-op, timeout units, template vars (HIGH)
- `/root/.zcode/cli/config.json` — live user config: mode 0600, `plugins.enabledPlugins` only; no `mcp`/`hooks` keys yet (HIGH, primary artifact)
- `/root/.zcode/server/releases/4.0.0-linux-x64-e68f1d7b9453/` — zcode client version (HIGH)
- `/root/.claude.json` — claude-code `substrate` entry with `Bearer ${SUBSTRATE_TOKEN}` (existing-surface contrast, HIGH)
- `/etc/substrate/tokens/` — ten per-surface 0600 token files, no `zcode` yet (HIGH)
- `/root/src/repos/agent-substrate/packages/mcp-server/src/types.ts` (`SURFACES`, line 45), `packages/cli/src/plugins.ts` (`PLUGIN_SURFACES`, line 33), `packages/cli/src/token.ts` (resolver order, `DEFAULT_TOKENS_DIR`), `packages/cli/package.json`, `packages/mcp-server/package.json` (HIGH)
- [zcode.z.ai — MCP docs](https://zcode.z.ai/en/docs/mcp-services) — public vendor docs; paths, key shapes, http fields, `enabled: false` semantics, protocol-version choice all match the on-disk guides (MEDIUM-HIGH)
- [Public copy of the diagnosing-mcp guide](https://github.com/asgeirtj/system_prompts_leaks/blob/main/GLM/skills/diagnosing-mcp/SKILL.md) — corroborates the no-expansion rule (MEDIUM)

---
*Stack research for: v1.10 zcode Integration (Agent Substrate)*
*Researched: 2026-11-28*

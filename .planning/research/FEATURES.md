# Feature Research: zcode Integration (v1.10)

**Domain:** Adding a fifth first-class agent-surface integration ("zcode") to the Agent Substrate, alongside claude-code, cursor, hermes and omp.
**Researched:** 2026-11-28
**Confidence:** HIGH for every claim about existing surfaces and about zcode's own contract (each cites the file read; the zcode contract comes from the bundled official zcode guide on this host, cross-checked against the live `~/.zcode` layout). MEDIUM where marked [VERIFY] for zcode env-interpolation and hook-stdout details that only the E2E proof can settle.

**Existing features deliberately NOT re-researched** (per milestone context): per-surface MCP admission with Bearer tokens, surface registry + `substrate plugins` compat probe, per-surface token files, `substrate session hook` printed host configuration, brief endpoint with recall fan-out, memory/docs/planning/ledger tools, lessons bank. All are cited below only as dependencies.

## How the four existing surfaces integrate (primary source)

Every surface integration has the same four pieces — (a) an MCP entry naming the substrate server, (b) token provisioning, (c) hooks, (d) registry membership. The shared contract:

- The MCP entry is always the same object, templated once: `SERVER = "substrate"`, `URL_TEMPLATE = "${SUBSTRATE_URL}/mcp"`, `AUTHORIZATION_TEMPLATE = "Bearer ${SUBSTRATE_TOKEN}"` (`packages/projector/src/swarm-workspace.ts:54-57`, `jsonEntry()` at `:68-70`). The token is named, never written; the URL has no `:-default` so an unset `SUBSTRATE_URL` means off (`docs/swarm-workspace.md`).
- Server-side identity: every surface gets `SUBSTRATE_TOKEN_<SURFACE>`; `tokenEnvName()` maps `"swarm-a05-be"` → `SUBSTRATE_TOKEN_SWARM_A05_BE` (`packages/mcp-server/src/config.ts:936-938`), and `tokenConfig()` builds the bearer→surface map from every `SUBSTRATE_TOKEN_*` variable, throwing `ConfigError` for a variable naming a surface outside `SURFACES` and refusing one token value listed under two surfaces (`config.ts:961-1008`). Boot warns when no surface token exists (anonymous accept) and when an operator token can never authenticate (`config.ts:2237, 2246, 2273-2278`).
- Client-side identity: `resolveBearer(surface)` = `SUBSTRATE_TOKEN` env → `SUBSTRATE_TOKEN_FILE` → first line of `/etc/substrate/tokens/<surface>` (0600, outside every checkout), else null, fail-open (`packages/cli/src/token.ts:19, 62-77`). The surface name must match `^[a-z0-9][a-z0-9-]{0,63}$` (`token.ts:25`) — `zcode` passes unchanged; no code change needed for a new surface's token file.
- Admission is per bearer surface, never per body-claimed surface ("Identity is the bearer's surface", `packages/mcp-server/src/admission.ts:12-14`); per-surface budget overrides are `SUBSTRATE_BUDGET_<SURFACE>_<CLASS>_*` (`admission.ts:63-64`), so they exist for zcode automatically once it is a `Surface`.
- Attribution guard: brief recall fan-out activates only when `bearerSurface === request.surface` (`packages/mcp-server/src/service.ts:2454`) — a zcode session must present the zcode token to get its own recall.
- The caller-supplied `surface` field must equal the token's surface or be refused (`docs/architecture/blueprint.md:209`).

Per surface:

| Piece | claude-code | cursor | hermes | omp |
|---|---|---|---|---|
| (a) MCP entry | `<ws>/.mcp.json` `mcpServers.substrate` (`docs/swarm-workspace.md` runtime table); plugin-bundle alternative `.claude-plugin/plugin.json` + `.mcp.json` (`packages/projector/src/agent-plugins.ts:55-68`); probed at `~/.claude.json` (`packages/cli/src/plugins.ts:113-117`) | `~/.cursor/mcp.json` via a dedicated projector that creates/appends the key, is idempotent, refuses a differing existing `substrate` entry, supports `--remove`, refuses symlinks/non-objects (`packages/projector/src/cursor-mcp.ts:1-13`, `planMcp`); probed at `.cursor/mcp.json` (`plugins.ts:118-121`) | `~/.hermes/config.yaml` `mcp_servers:` block, shipped as a merge fragment ("Merge this block under `mcp_servers:` … then run /reload-mcp") (`agent-plugins.ts:87-100`); probed at `.hermes/config.yaml` (`plugins.ts:122-125`) | Reads Claude's `<ws>/.mcp.json` (`docs/swarm-workspace.md` runtime table); probed at `~/.config/omp/config.json` (`plugins.ts:141-145`). Notably omp long had **no** substrate MCP entry and its status extension counted substrate-attributed traffic instead ("Omp has no substrate MCP server… a tool call made inside Omp never reaches the substrate", `docs/omp-substrate-status.md`) — the exact integration gap this kind of milestone closes |
| (b) Token | `${SUBSTRATE_TOKEN}` in the entry + per-surface file `tokens/claude-code` (`token.ts:75-76`); v1.2 Phase 14 wrote one 0600 env file per agent outside every checkout (`.planning/milestones/v1.2-ROADMAP.md:121`, criterion 3) | same | same | same; omp's known-clients list is literally the files in `SUBSTRATE_TOKENS_DIR` (`docs/omp-substrate-status.md` "Known clients") |
| (c) Hooks | The only fully wired host: `Stop` hook runs `substrate session hook turn` (`packages/cli/src/session/hook-config.ts:19, 29-36`); `substrate session hook-install claude-code --settings PATH` merges it into the settings file with backup + symlink refusal — the only installable target, because ADR 0007 maps Claude Code's `Stop` event to it; everything else stays printed text (`packages/cli/src/session/hook-install.ts:5-14`) | `~/.cursor/hooks.json` appends entries tagged `substrate-managed: true` alongside GSD's `gsd-managed` entries so both projectors converge; every command wraps `\|\| true` so a substrate outage never stalls a turn; only events the Cursor build actually declares are used (`packages/projector/src/cursor.ts:1-13, 53-65`) | None installed — hermes' own host engine fetches the brief (cross-repo `claude-ultrathink` host engine); hermes has no hook path in `PATHS` (`plugins.ts:122-125` has no `hook` key) | Hook path probed at `.config/omp/hooks.json` (`plugins.ts:141-145`); the `baseline` hook doc names omp's `session_start` as its proposed wiring ("it names omp's `session_start` and a Swarm lane start as proposals", `hook-config.ts:80-82`) |
| (d) Registry | First in both lists | Second in both | Both | Both |

Registries: `SURFACES` is a closed literal list in `packages/mcp-server/src/types.ts:45-62` (11 agent surfaces + 30 swarm + `substrate` last), pinned by `packages/mcp-server/src/vocabulary-lock.test.ts:33-59` ("SURFACES is the closed literal list, substrate last, in order"). `PLUGIN_SURFACES` is the CLI's replicated subset (`packages/cli/src/plugins.ts:32-44`, "subset of mcp-server `SURFACES`" — deliberately decoupled from the mcp-server load graph, `plugins.ts:7-9`). The `PATHS` probe reports tri-state `present/absent/unknown` per file with marker `"substrate"`; a surface with no PATHS entry reads `unknown`, not a guessed `absent` (`plugins.ts:99-109, 163-175`). The most recent surface-onboarding precedent is PR #224 ("CLI agent compat plugins for Omp, Grok Bot, GSD-Core + substrate plugins compat check", `git log 95fc8901`), which added `PATHS` entries and the probe.

Hooks contract (what any host wiring must satisfy): `substrate session hook <trigger>` is fail-open, exits 0, never blocks the host, and self-times-out within `HOOK_TIMEOUT_MS` = 10 s (`packages/cli/src/session/hook.ts` docstring); triggers are `turn | plan-step | steering | baseline | context` (`packages/cli/src/session/trigger-policy.ts:37-41`); `context` is the only one whose stdout is kept (the live-context digest, ≤ 4,000 chars, printed so "the host injects it into the session", `hook-config.ts:92-109`). Hooks cannot call MCP tools, which is why `POST /brief` and `POST /events` exist as plain HTTP, and hooks fail open with a 1.5 s brief budget (`.planning/PROJECT.md` Constraints; `docs/architecture/blueprint.md` route table).

## How other agent CLIs structure this, and what zcode expects

General pattern across agent CLIs (claude-code, cursor, grok, codex TOML, opencode, pi — all present in `PATHS`, `plugins.ts:111-161`): a per-scope config file holding an MCP server entry with `${ENV}` placeholders, a token the agent's environment supplies outside the checkout, optional lifecycle hooks, and optionally a packaged plugin/skills bundle. zcode matches this pattern exactly. Its authoritative contract (bundled official guide, `~/.zcode/cli/plugins/cache/zcode-plugins-official/zcode-guide/0.3.0/skills/diagnosing-mcp/SKILL.md` and `…/diagnosing-hooks/SKILL.md`, verified against the live host):

- **MCP config scopes** (diagnosing-mcp `:16-20`): user `~/.zcode/cli/config.json` under nested key `mcp.servers`; user fallback `~/.agents/mcp.json` under top-level `mcpServers` (read only when the same scope's `.zcode` has no MCP servers); workspace `<repo>/.zcode/config.json` (or `zcode.json`, read from repo root down to the working directory) under `mcp.servers`; workspace fallback `<repo>/.agents/mcp.json`; plugin servers from `<pluginRoot>/.mcp.json` or the manifest, namespaced `plugin:<plugin>:<server>`. Override order CLI → environment → user → workspace → system; user overrides workspace (`:24`). All scopes are trusted and auto-connect at session start (`:25`). Server fields include `command/args/cwd/env/headers/timeoutMs/enabled`; HTTP entries carry `url`/`headers` (`:97`).
- **Hooks** (diagnosing-hooks): exactly seven events — `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PostToolUse`, `PostToolUseFailure`, `Stop`; anything else is unsupported, and `Notification`/`SubagentStop`/`PreCompact` explicitly do not exist (`:26`). Config-file hooks live under the top-level `hooks` key (`{ enabled?, timeoutMs?, maxOutputBytes?, events: { <Event>: [ { matcher?, hooks: [...] } ] } }`) and are **disabled by default** — `hooks.enabled: true` is required; a plugin's `hooks/hooks.json` auto-enables the runner (`:14-15`). `SessionStart` matcher values are `startup|resume|clear|compact` (`:28`). Hook stdout is parsed as strict JSON (any extra key fails validation) or read via exit codes (0 pass, 2 block); `additionalContext` output is injected into the conversation; `Stop` may request continuation up to three times (`:37`). Template vars `${CLAUDE_PROJECT_DIR}`/`${ZCODE_PROJECT_DIR}` and `${CLAUDE_SESSION_ID}` expand in commands and are injected as env vars; `${CLAUDE_PLUGIN_ROOT}` is plugin-only (`:35`). `async: true` has no runtime effect — hooks always run inline (`:54`). Non-executable scripts should be invoked through an interpreter (`:49`).
- **Skills / plugins / instructions** (live host layout, verified this session): skills at `~/.zcode/skills/<skill>/SKILL.md` and per-plugin under `~/.zcode/cli/plugins/cache/<publisher>/<plugin>/<version>/skills/…`; plugins installed via `~/.zcode/cli/plugins/installed_plugins.json` from marketplaces; `AGENTS.md` is read as project instructions (this session loaded `/root/src/repos/AGENTS.md` as such).
- Verified host state: `~/.zcode/cli/config.json` exists (top-level key `plugins`; no MCP servers yet); `~/.zcode/config.json` and `~/.agents/mcp.json` do not exist yet — the integration would create them in workspace scope.

The milestone target contract is fixed in `.planning/PROJECT.md:63-69`: registry entry with the three probe paths (`~/.zcode/cli/config.json` user, `<repo>/.zcode/config.json` workspace, `.agents/mcp.json` fallback), HTTP MCP entry `http://127.0.0.1:7410/mcp` with `Authorization: Bearer ${SUBSTRATE_TOKEN}`, 0600 per-surface token file, `substrate session hook` triggers wired for zcode with the printed host configuration extended for zcode, and an E2E proof (brief resolves; `memory_search`/`docs_search`/planning tools attributed to `zcode`; ledger records the surface; `substrate plugins --json` truthful).

## Feature Landscape

### Table Stakes (Users Expect These)

What "integrated like the other surfaces" means. Missing any one of T1–T6 leaves the surface story incomplete; T7 is the proof that the others are real.

| Feature | Why Expected | Complexity | Depends on (existing component) | Notes |
|---|---|---|---|---|
| **T1. `zcode` in the mcp-server surface registry** | Every substrate plane attributes to a `Surface`; `tokenConfig` refuses a `SUBSTRATE_TOKEN_ZCODE` while the name is unknown (`config.ts:982-986`) | **LOW** — one literal in `SURFACES` (`types.ts:45-62`) + update the pinned `vocabulary-lock.test.ts:33-59` expectations (the pin failing is designed friction, not a bug) | `types.ts`, `vocabulary-lock.test.ts`, `tokenConfig()` | Place `zcode` among the agent surfaces, before the swarm list; `substrate` stays last. Nothing downstream keys off position except the pinned test |
| **T2. `zcode` in the CLI compat probe** | `substrate plugins --json` must report zcode "compat truthfully" (PROJECT.md:69); today zcode is absent from `PLUGIN_SURFACES` (`plugins.ts:33-44`) so it cannot be reported at all | **LOW-MEDIUM** — one literal + a `PATHS` entry; one shape decision: `PATHS` holds a single `mcp`/`hook` path per surface (`plugins.ts:105-109`) while zcode has three candidate paths (user `~/.zcode/cli/config.json`, workspace `<repo>/.zcode/config.json`, fallback `.agents/mcp.json`) | `plugins.ts` `PATHS`/`probe()`, table/JSON output shape | Cheapest honest probe: user-scope path as `mcp`, or extend `PATHS` values to a small list; the module header (`plugins.ts:16-23`) promises output-shape stability, so prefer extending `PATHS` (e.g. `mcp?: string[]`) over changing `PluginStatus` |
| **T3. Server-side credential: `SUBSTRATE_TOKEN_ZCODE`** | Without it the server either runs anonymous or refuses zcode; boot warnings already check the exact shape (`config.ts:2237, 2246`) | **LOW** — configuration only, zero code: add the variable to `/etc/substrate/substrate.env` (or rehearsal env); `tokenConfig` picks it up automatically | `tokenConfig()` (`config.ts:961-1008`), `tokenEnvName()` (`config.ts:936-938`), rehearsal-env (`rehearsal-env.ts:290-317`) for scratch runs | Local-first proofs use the rehearsal harness, which already provisions one bearer per surface (`rehearsal-env.ts:125-134`) — add zcode to its surface list for the proof |
| **T4. Client-side credential: 0600 token file** | The v1.2 workspace-install pattern: one token file per agent outside every checkout, mode 0600, holding that agent's `SUBSTRATE_TOKEN` and nothing else (`.planning/milestones/v1.2-ROADMAP.md:121`) | **LOW** — operator/provisioning step + doc line; `resolveBearer("zcode")` already resolves `/etc/substrate/tokens/zcode` with no code change (`token.ts:74-76`) | `token.ts` `DEFAULT_TOKENS_DIR`/`resolveBearer`; the tracked-file secret scan convention ("flags `SUBSTRATE_TOKEN*`", v1.2 criterion 2) | File `tokens/zcode`, first line = value; never inside a checkout; the compat probe reports `token_present` from this |
| **T5. MCP connector entry for zcode** | PROJECT.md:67 names the entry: HTTP `http://127.0.0.1:7410/mcp` (or `${SUBSTRATE_URL}/mcp`), `Authorization: Bearer ${SUBSTRATE_TOKEN}`; without it a zcode session has no substrate tools — exactly the omp gap `docs/omp-substrate-status.md` documents | **MEDIUM** — a new projector module (zcode-mcp) following the cursor-mcp pattern: idempotent, identical-entry-is-no-op, refuse a differing existing `substrate` entry, refuse symlinks/non-objects, never write a token literal (`packages/projector/src/cursor-mcp.ts:1-13`; `docs/swarm-workspace.md` ownership rules) | `jsonEntry()`/`URL_TEMPLATE`/`AUTHORIZATION_TEMPLATE`/`SERVER` (`swarm-workspace.ts:54-70`), mcp-server HTTP transport, admission (`admission.ts`) | Two zcode-specific details: (1) the key is nested `mcp.servers` in `.zcode` files but top-level `mcpServers` in `.agents/mcp.json` (diagnosing-mcp `:16-20, :84` — the wrong key is a silent no-op); (2) [VERIFY] whether zcode expands `${VAR}` inside HTTP `headers` — claude/omp/grok do (`docs/swarm-workspace.md`), the zcode guide does not state it; if not, use the literal loopback URL and find a token-delivery fallback. Workspace scope (`<repo>/.zcode/config.json`) is the natural primary target: per-repo, outside `~`, checkable, and auto-connects at session start |
| **T6. Truthful `substrate plugins --json` for zcode** | Milestone E2E criterion (PROJECT.md:69); the probe's contract is truthfulness — `unknown` rather than a guessed `absent` (`plugins.ts:16-17, 99-109`) | **LOW** — falls out of T1+T2 once `PATHS` knows zcode's paths; no extra code | T1, T2, T4 | The marker substring `"substrate"` proves the entry (`plugins.ts:105-109`); zcode's user config today holds no MCP servers (host check), so pre-install the probe correctly reports `absent` |
| **T7. E2E verification: a zcode session end to end** | Milestone goal (PROJECT.md:63): brief resolves, tools answer attributed to `zcode`, ledger records the surface, probe is truthful | **MEDIUM** — orchestration + assertions, no new substrate code beyond T1/T2 | T1–T6, rehearsal harness (`bun run rehearsal up|smoke|down`, PROJECT.md Validated 2026-10-08), `POST /brief` + `POST /events` (hooks' HTTP door), recall fan-out guard (`service.ts:2454`), ledger hash chain | Run local-first against a scratch substrate-mcp (PROJECT.md:71 keeps production operator-gated). Assert: bearer surface = `zcode` on every tool call; `events_query` shows `surface: "zcode"`; cross-surface emit as another surface refused (v1.1 precedent, PROJECT.md Validated); brief recall active only under the zcode token |

### Differentiators (Not Required, But Valuable)

These make zcode sessions substrate-aware automatically instead of tool-aware only. Each maps to an existing substrate capability the other surfaces only partially use.

| Feature | Value Proposition | Complexity | Depends on | Notes |
|---|---|---|---|---|
| **D1. Session-start brief injection via zcode's `SessionStart` hook** | A new zcode session opens already carrying the substrate brief / live-context digest, without the model having to know to call `memory_brief` — the thing omp never had and claude-code gets via hook wiring | **MEDIUM** | `substrate session hook context` (prints the digest, stdout kept — `hook-config.ts:92-109`), printed host configuration extension (PROJECT.md:68), fail-open budget | zcode specifics: hook under `hooks.events.SessionStart`, matcher `startup` (plus `resume`/`clear` candidates), `hooks.enabled: true` mandatory for config-file hooks (diagnosing-hooks `:14`), command wrapped `\|\| true`, self-timeout. Two contract frictions: (1) zcode parses hook stdout as strict JSON (`:37`) — the digest must be wrapped as `{"additionalContext": "<digest>"}` or stdout silenced; (2) hooks run inline (`async` ignored, `:54`), so keep the 1.5 s fail-open budget sacred. Pass `--surface zcode --session "${CLAUDE_SESSION_ID}"` (env-injected, `:35`), mirroring the printed `baseline`/`context` text (`hook-config.ts:83-86, 102-105`) |
| **D2. `Stop` checkpoint hook for zcode** | Every finished zcode turn takes a rate-limited worktree checkpoint — Eternal Rollback coverage for zcode sessions, same as claude-code's | **LOW-MEDIUM** | `substrate session hook turn` + `trigger-policy.ts` rate limits (1/min, unchanged-tree skip — `trigger-policy.ts:27-37, 93-116`), `hook-config.ts` target list | Extend `HOOK_CONFIG_TARGETS` with a `zcode` target whose printed JSON is zcode's `hooks.events.Stop` shape (the printed host configuration extension PROJECT.md names). Printed-text first, operator installs (ADR 0007 precedent — `hook-install.ts` stays claude-code-only); a zcode merge-installer would be a later, separately-proven step |
| **D3. A packaged substrate plugin for zcode (MCP + hooks + skills in one install)** | One install turns everything on: plugin `.mcp.json` auto-connects the substrate server and **plugin hooks auto-enable the hook runner** (no manual `hooks.enabled: true`), skills ship alongside (diagnosing-hooks `:14-15`, diagnosing-mcp `:20`) | **MEDIUM** | `agent-plugins.ts` bundle pattern (`claudeCodeBundle`/`grokBuildBundle` — `agent-plugins.ts:55-81`), shared `jsonEntry()` templates, the contract test pinning the hook command to `CLAUDE_CODE_HOOK_COMMAND` (`agent-plugins.ts:25-29`) | zcode reads `<pluginRoot>/.mcp.json` and `hooks/hooks.json` in the claude-code bundle shape; namespacing `plugin:substrate:*` is handled by zcode. Highest-leverage differentiator, but must follow T5/D1 landing as raw config so the plugin only repackages proven text |
| **D4. AGENTS.md guidance block in repos** | zcode reads `AGENTS.md` as project instructions (verified this session); a short idempotent section teaches sessions to fetch the brief and which tools exist, complementing hooks | **LOW** | Muse precedent: "an idempotent AGENTS.md pointer" written by the projector (v1.3 research A-T3; `packages/projector/src/muse.ts` exists for Muse projection) | Additive-only, marker-delimited, idempotent like every projector write; never replaces existing content |
| **D5. Substrate skills projected for zcode** | A `substrate` skill (how/when to call brief, memory, docs_search, planning tools, checkpoint/rollback) surfaces at the right moment instead of relying on tool descriptions alone | **LOW-MEDIUM** | Skills plane projections (`packages/projector/src/skills.ts`, skills-sync symlink projection), zcode skills dir `~/.zcode/skills` | Follows the same symlink/projection rules (backup + restore, no checkout writes); lowest priority of the differentiators |

### Anti-Features (Commonly Requested, Often Problematic)

| Feature | Why Requested | Why Problematic | Alternative |
|---|---|---|---|
| Mutating zcode's own runtime/GUI state (`~/.zcode/v2/setting.json`, `provider_config.json`, `credentials.json`, Settings → MCP records) | "Manage the whole zcode config" | The v2 directory is runtime/credential state, not integration config; the projector's ownership rule is name-keyed, additive, and refuses what it cannot read (`docs/swarm-workspace.md`) | Touch only `mcp.servers` / `hooks` keys in the scope config files where the substrate owns an entry |
| Editing `.agents/mcp.json` as the primary target | It is the "shared agent" fallback concept | The fallback is read **only** when the same scope's `.zcode` defines no MCP servers; if a `.zcode` file later gains servers, the substrate entry silently disappears (diagnosing-mcp `:22, :84` — "ignored entirely") | Write `<repo>/.zcode/config.json` (workspace) as primary; treat `.agents/mcp.json` as fallback only when no `.zcode` file exists, and have the compat probe report which scope is live |
| Requiring a zcode restart or mid-session reload to activate the integration | Simplest way to load config | Sessions in flight would break; agents never restart live processes (PROJECT.md Key Decisions: "agents only read… Killing or restarting production processes from an agent session is unrecoverable") | Provision config before session start; zcode auto-connects MCP at session start (diagnosing-mcp `:25`), so install-then-start suffices. zcode *does* need a session (re)start to pick up new config — acceptable; a mid-session restart requirement is not |
| Relying on `async: true` for the checkpoint hook | Non-blocking turns | It has no runtime effect in zcode — hooks always run inline (diagnosing-hooks `:54`); an unbounded inline hook is a per-turn latency tax | Keep the hook's own 10 s self-timeout + rate limits (`trigger-policy.ts:27-37`), `\|\| true`, and `>/dev/null 2>&1` as the claude-code printed text does (`hook-config.ts:32-35`); daemonize inside the script only if ever proven necessary |
| Emitting plain-text (non-JSON) hook stdout, or extra JSON keys | Reuse `substrate session hook context` output as-is | zcode validates hook stdout against a strict schema; plain text or an extra key marks the run failed and discards the effect (diagnosing-hooks `:37, :53`) | Wrap the digest in `{"additionalContext": …}` only, or emit nothing and rely on exit codes; keep the substrate side unchanged and adapt at the printed-config layer |
| Using unsupported zcode hook events (`Notification`, `SubagentStop`, `PreCompact`) or new event kinds | Richer lifecycle coverage | zcode supports exactly seven events (`:26`); substrate's `EVENT_KINDS` is closed and stayed unchanged when the `substrate` system surface was added (PROJECT.md, Phase 17) | Map zcode's seven events onto existing triggers: `SessionStart`→`context`/`baseline`, `Stop`→`turn`; never add kinds |
| Writing token values or plane credentials into zcode config or bundles | "Simpler wiring" | Violates v1.2 criterion 2 ("Every generated config names `${SUBSTRATE_TOKEN}` in its headers, never the value"; secret scan) and the no-secrets rules | Template placeholders only; the token travels via the 0600 file + session env (T3/T4) |
| A per-session or stdio substrate server for zcode | Sandbox isolation | The substrate is one shared loopback service per VPS (`127.0.0.1:7410`, PROJECT.md Components); a second server forks attribution and admission state | One `substrate` HTTP entry; per-surface identity comes from the bearer token |
| Silently overwriting a hand-edited substrate entry | "Just fix it" | An existing `substrate` entry that differs may be an operator's edit; the projector cannot tell (`docs/swarm-workspace.md` "Never replace"; `cursor-mcp.ts` refuses differing) | Refuse + instruct to remove and re-run; `--remove` deletes only the `substrate` key |

## Feature Dependencies

```
[T1 zcode in SURFACES (mcp-server)]
    └──required by──> [T3 SUBSTRATE_TOKEN_ZCODE]  (tokenConfig throws on unknown surface)
                          └──required by──> [T4 token file] → [T5 MCP entry] → [T7 E2E]
[T2 CLI PLUGIN_SURFACES + PATHS]
    └──required by──> [T6 plugins --json truthful]
[T1] + [T2] ──together──> the truthful registration story (server registry + CLI probe)

[T5 MCP entry] ──enhances──> [T7 E2E] (tools exist for a session to call)
[D1 SessionStart brief hook] ──requires──> [T5] for tool use; ──requires──> [T3/T4] for attribution
[D2 Stop checkpoint hook] ──requires──> [T1-T4] (surface identity for checkpoint events)
[D3 plugin bundle] ──repackages──> [T5] + [D1/D2] printed text; must land after them
[D4 AGENTS.md] / [D5 skills] ──enhance──> [T7] (discoverability); depend on nothing new server-side
```

### Dependency Notes

- **T1 is the root.** `tokenConfig` refuses any `SUBSTRATE_TOKEN_*` variable whose name does not resolve into `SURFACES` (`config.ts:982-986`), so T3 cannot even be configured before T1 lands. The pinned vocabulary test makes this deliberate.
- **T2 is independent of T1 by design** (the CLI replicates the list rather than importing it — `plugins.ts:7-9`), so both registries must be updated in the same phase or the server and the probe drift; the probe's `surface_in_registry` boolean reports the CLI's own list either way.
- **T5 carries the only real design risk** (nested `mcp.servers` vs top-level `mcpServers` key shapes, and [VERIFY] header `${VAR}` expansion). Prove it against a scratch instance with a placeholder-token secret scan before anything else consumes the projector output.
- **D1/D2 are printed-text first.** ADR 0007 made hook *install* an operator step (`hook-install.ts:5-14`); the same posture keeps `hook-config.ts` the source of truth and defers any zcode `hook-install`-style merger.
- **D3 must not precede T5/D1.** Repackaging unproven config into a plugin multiplies the [VERIFY] items; the claude-code bundle precedent pins its hook command to the CLI's export by contract test (`agent-plugins.ts:25-29`) — copy that only once zcode's own text is pinned.
- **v1.9 boundary:** v1.9 Unison is in flight by other agents; v1.10 phases number from 87 and stay off v1.9 files (PROJECT.md:71). None of T1–T7's target files (`types.ts`, `plugins.ts`, `hook-config.ts`, a new projector module, docs) is a v1.9-phase file; the one overlap is the `vocabulary-lock.test.ts` expectation update, which is T1's own deliverable.

## MVP Definition

### Launch With (v1.10)

- [ ] **T1** — `zcode` in `SURFACES` + vocabulary-lock update: the root of every credential and attribution path
- [ ] **T2 + T6** — CLI probe entry so compat reporting is truthful from the first install
- [ ] **T3 + T4** — `SUBSTRATE_TOKEN_ZCODE` and the 0600 `tokens/zcode` file (config-only; rehearsal env gains zcode for scratch proofs)
- [ ] **T5** — zcode MCP entry projector (workspace scope primary; refuse-on-differing; no token literals; settle the [VERIFY] header expansion here)
- [ ] **T7** — E2E: scratch substrate-mcp + a real zcode session; brief resolves, tools attributed to `zcode`, ledger records the surface, `plugins --json` truthful

### Add After Validation (v1.10.x)

- [ ] **D1** SessionStart brief injection — once T5's config shape is proven; needs the `additionalContext` JSON wrapper decision recorded
- [ ] **D2** Stop checkpoint hook — printed `zcode` target in `hook-config.ts`, wired to zcode's `Stop`
- [ ] **D4** AGENTS.md pointer — cheap; add with the D1/D2 rollout
- [ ] **D3** substrate plugin bundle for zcode — once D1+D2 text is pinned and proven as raw config
- [ ] **D5** substrate skills for zcode — last; skills projections already have a pipeline

### Future Consideration (v2+)

- [ ] A zcode `hook-install`-style merge command (like `hook-install.ts` for claude-code) — only if operators confirm they want non-manual installs
- [ ] `PermissionRequest`/`PreToolUse` hook integration (tool-level checkpoint or steering triggers) — substrate-side trigger semantics do not exist for these (`trigger-policy.ts` has four checkpoint triggers; mapping `PreToolUse` onto them is unproven)

## Feature Prioritization Matrix

| Feature | User Value | Implementation Cost | Priority |
|---|---|---|---|
| T1 registry entry | HIGH | LOW | P1 |
| T5 MCP connector entry | HIGH | MEDIUM | P1 |
| T7 E2E verification | HIGH | MEDIUM | P1 |
| T3/T4 tokens (server + file) | HIGH | LOW | P1 |
| T2/T6 compat probe | MEDIUM | LOW | P1 |
| D1 SessionStart brief | HIGH | MEDIUM | P2 |
| D2 Stop checkpoint | MEDIUM | LOW-MEDIUM | P2 |
| D4 AGENTS.md pointer | MEDIUM | LOW | P2 |
| D3 plugin bundle | MEDIUM-HIGH | MEDIUM | P2 (after D1/D2) |
| D5 skills projection | LOW-MEDIUM | LOW-MEDIUM | P3 |

**Priority key:**
- **P1**: must have for the milestone — this is the milestone's own definition of done (PROJECT.md:65-69).
- **P2**: differentiators, add when the P1 core is proven.
- **P3**: nice to have.

## Competitor / Ecosystem Analysis: the four surfaces vs zcode

| Aspect | claude-code | cursor | hermes | omp | zcode (target) |
|---|---|---|---|---|---|
| MCP config scope | project `.mcp.json` + user `~/.claude.json` + plugin | user `~/.cursor/mcp.json` | user `~/.hermes/config.yaml` | reads Claude's workspace `.mcp.json` | user `~/.zcode/cli/config.json` (`mcp.servers`), workspace `<repo>/.zcode/config.json`, fallback `.agents/mcp.json` (`mcpServers`) |
| Projector module | `swarm-workspace.ts` jsonEntry + `agent-plugins.ts` bundle | `cursor-mcp.ts` (dedicated, idempotent) | `agent-plugins.ts` fragment | shared with Claude | new zcode projector reusing `jsonEntry()` |
| Token delivery | `${SUBSTRATE_TOKEN}` + 0600 file | same | same | same | same pattern; [VERIFY] header env expansion |
| Hooks wired | `Stop` → `session hook turn`; printed + installable | `hooks.json` appends (sessionStart brief write, stop collector), `\|\| true` | none (host engine external) | none (baseline proposed) | `SessionStart` (brief/context) + `Stop` (turn) proposed; printed-text first |
| Plugin packaging | `.claude-plugin/` bundle | none | fragment only | none | zcode plugin possible: `.mcp.json` + `hooks/hooks.json` + skills; auto-enables hook runner |
| Probe path(s) | `.claude.json` + `.claude/settings.json` | `.cursor/mcp.json` + `.cursor/hooks.json` | `.hermes/config.yaml` (no hook) | `.config/omp/config.json` + hooks.json | `~/.zcode/cli/config.json` (+ workspace/fallback per the T2 shape decision) |

**Key structural insight:** zcode is the *closest* analogue to claude-code (JSON config + hooks in the same file + a plugin system whose hooks auto-enable), so the claude-code integration (`hook-config.ts` claude-code target, `agent-plugins.ts` claudeCodeBundle, `hook-install.ts`) is the pattern to replicate, while `cursor-mcp.ts` is the pattern for the *projector's safety rules* (idempotence, refuse-on-differing, no token literals). The one thing none of the four surfaces needed that zcode does: per-scope key-shape differences (`mcp.servers` vs `mcpServers`) and a fallback file that can silently shadow the real one — hence the T2 probe-shape decision and the anti-feature against `.agents/mcp.json` as primary target.

## Sources

All repo claims were read directly from the working tree at `/root/src/repos/agent-substrate` (HIGH confidence; file:line cited inline):

- `packages/mcp-server/src/types.ts` (SURFACES), `vocabulary-lock.test.ts` (pinned list)
- `packages/cli/src/plugins.ts` (PLUGIN_SURFACES, PATHS probe, tri-state), `plugins.test.ts`
- `packages/cli/src/token.ts` (resolveBearer, tokens dir), `packages/mcp-server/src/config.ts` (tokenEnvName, tokenConfig, boot warnings)
- `packages/mcp-server/src/admission.ts` (per-surface budgets, bearer identity), `service.ts` (recall fan-out guard), `rehearsal-env.ts` (scratch tokens)
- `packages/projector/src/swarm-workspace.ts` (entry templates, projector rules), `cursor-mcp.ts`, `cursor.ts`, `agent-plugins.ts` (bundles), `muse.ts` (per-agent projection precedent)
- `packages/cli/src/session/hook.ts`, `trigger-policy.ts`, `hook-config.ts`, `hook-install.ts` (hook contract, printed host configuration)
- `docs/swarm-workspace.md` (workspace install pattern), `docs/omp-substrate-status.md` (omp gap), `docs/config-reference.md` (SUBSTRATE_TOKENS_DIR), `docs/architecture/blueprint.md:209` (bearer rule)
- `.planning/PROJECT.md` (milestone v1.10 targets, constraints, v1.9 boundary), `.planning/milestones/v1.2-ROADMAP.md` Phase 14 (workspace install criteria)
- `git log 95fc8901` (PR #224, the most recent surface-onboarding precedent)

zcode contract (HIGH — bundled official guide on this host, cross-checked against the live `~/.zcode` layout):

- `~/.zcode/cli/plugins/cache/zcode-plugins-official/zcode-guide/0.3.0/skills/diagnosing-mcp/SKILL.md` (scopes, key shapes, override order, auto-connect, server fields)
- `~/.zcode/cli/plugins/cache/zcode-plugins-official/zcode-guide/0.3.0/skills/diagnosing-hooks/SKILL.md` (seven events, config hooks disabled by default, plugin auto-enable, strict JSON stdout, template vars, async no-op)
- Live host checks: `~/.zcode/cli/config.json` present (top-level keys read only, no values), `~/.zcode/config.json` / `~/.agents/mcp.json` absent, plugin cache layout observed; `AGENTS.md` as project instructions observed first-hand this session

Marked [VERIFY] (MEDIUM; settle in the E2E proof): zcode `${VAR}` expansion inside HTTP MCP `headers`; the interplay of workspace-scope config and user-scope `hooks.enabled` that the printed configuration assumes.

---
*Feature research for: Agent Substrate v1.10 — zcode Integration*
*Researched: 2026-11-28*

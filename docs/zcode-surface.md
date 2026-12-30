# zcode surface: token, user-scope connector, and rehearsal (Branch B)

A zcode session authenticates as its own `zcode` surface and reaches
substrate tools (brief, memory, docs, planning, ledger) through the substrate
MCP server. `zcode` is in the surface registry (`SURFACES` in
`packages/mcp-server/src/types.ts`, `PLUGIN_SURFACES` in
`packages/cli/src/plugins.ts`, `SUBSTRATE_TOKEN_ZCODE=<token>` in `.env.example`).
Background on the swarm workspace projection lives in
[swarm-workspace.md](swarm-workspace.md).

## Token split

The bearer has two names at opposite ends, owned by different people. The
server side names the surface; the client side never does:

1. Set `SUBSTRATE_TOKEN_ZCODE` server-side to the zcode surface's bearer
   (value never in the repo; generate 32 random bytes, e.g.
   `openssl rand -hex 32`).
2. Provision the per-surface token file `/etc/substrate/tokens/zcode`, mode
   `0600`, token on the first line.
3. Client resolution order is env (`SUBSTRATE_TOKEN`) → per-surface file
   (`SUBSTRATE_TOKEN_FILE` first line) → tokens-dir file
   (`$SUBSTRATE_TOKENS_DIR/zcode`, default `/etc/substrate/tokens/zcode`)
   (`packages/cli/src/token.ts`, `resolveBearer("zcode")`).
4. One token value names exactly one surface: listing the same value under
   `SUBSTRATE_TOKEN_ZCODE` and any other `SUBSTRATE_TOKEN_*` variable is a
   boot refusal naming both variables, never the value.

(Steps 1–4 are the operator procedure: set the server variable, provision the
client file, know the resolution order. They are documentation, not commands
run here.)

## Connector: Branch B (user-scope literal-header merge)

**Chosen:** the installer merges a literal bearer header into the user-scope
CLI config `~/.zcode/cli/config.json` under `mcp.servers["substrate-mcp"]`
(`type: "http"`, `url: "http://127.0.0.1:7410/mcp`,
`headers: { Authorization: Bearer <literal> }`, `enabled: true`) —
strict-schema keys only, unknown keys preserved, file kept `0600`. The
`<literal>` comes from the caller-provided token (operator-supplied at
install). Projector safety holds: idempotent, an identical entry is a no-op,
a differing entry is refused with an instruction to remove it, symlinks and
non-objects are refused, `--remove` deletes only the substrate key, and the
workspace `<repo>/.zcode/config.json` never carries a secret.

**Rejected:** the plugin route (`.zcode-plugin/plugin.json` + `.mcp.json` +
`hooks.json` bundle). One-line reason: spike S1 showed config-file and plugin
MCP entries never expand `${...}` templates — non-allowlisted names pass
through literally — so a plugin-route entry cannot carry a bearer without
baking the literal token into the bundle.

The installer prints exactly this block (verbatim from the projector's `--print-desired`; `<literal>` is the operator-supplied bearer from `/etc/substrate/tokens/zcode`, never stored in the repo):

```json
{
  "mcp": {
    "servers": {
      "substrate-mcp": {
        "type": "http",
        "url": "http://127.0.0.1:7410/mcp",
        "headers": {
          "Authorization": "Bearer <literal from /etc/substrate/tokens/zcode>"
        },
        "enabled": true
      }
    }
  }
}
```

## Spike S1 record

The plugin-route hypothesis FAILED: static analysis of the 4.0.0 bundle
(`runtime/zcode.cjs` session-load expander) plus the `diagnosing-mcp` guide
shows only `*_PLUGIN_ROOT` / `*_PLUGIN_DATA` / `*_PROJECT_DIR`,
`user_config.*`, and `ZCODE_*` names expand, and everything else passes
through literally unexpanded; `plugins validate` demands the `ZCODE_*`
variable from the daemon's environment. The live headless leg was BLOCKED
(missing `provider/zcode-builtin.json` aborts agent bootstrap before any MCP
startup; no verdict claimed on the live leg), but the static evidence is
decisive against the plugin route — hence Branch B, and the plugin route is
deleted from the plan.

## Rehearsal provisioning

The rehearsal harness needs no per-surface code for zcode: `parseSurfaces`
(`scripts/rehearsal.ts`) and `assertKnownSurfaces` + `tokenEnvName`
(`packages/mcp-server/src/rehearsal-env.ts`) validate generically against
`SURFACES`, secrets are generated per named surface in a loop, and
`buildRehearsalEnv` emits one `SUBSTRATE_TOKEN_<SURFACE>` variable per
surface. Provisioning zcode is `rehearsal up --surfaces ...,zcode`, which
mints a scratch `SUBSTRATE_TOKEN_ZCODE`; the default surface set is
unchanged (zcode is opt-in). `rehearsal-env.test.ts` proves the round-trip:
scratch token → real `loadConfig` → `surfaceForToken` is `zcode`.

## Rotation

Re-run the installer: generate a fresh bearer, set it as
`SUBSTRATE_TOKEN_ZCODE` server-side, reprovision
`/etc/substrate/tokens/zcode` (`0600`, first line), re-run the user-scope
merge on operator hosts, and restart `substrate-mcp` so the new mapping
takes effect.

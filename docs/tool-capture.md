# Tool capture

Reports each tool call a harness makes to the substrate as a `tool.call` event with `payload.action` `tool.receipt`. Off by default.

## What is sent

Call id, tool name, outcome (`ok`, `error`, `cancelled`), start time, duration, a sha256 digest of the arguments, their top-level key names, a redacted one-line summary, the session id, the surface and the `owner/name` of the repository. Arguments and results themselves are never sent. A shell call that runs a mounted MCP command is reported under the name of that tool.

## Turn it on

Set `SUBSTRATE_CAPTURE_TOOLS=on` in the harness environment. `SUBSTRATE_URL` (default `http://127.0.0.1:7410`) and the bearer token of the surface are resolved as for the `substrate` CLI.

A report never blocks or fails the tool call: it times out after 1.5 s and failures are ignored.

### Omp

```sh
ln -s <repo>/packages/projector/omp/substrate-capture.ts ~/.omp/agent/extensions/substrate-capture.ts
```

Surface `omp`. At most 32 reports run at once; beyond that they are dropped and the count is logged.

### Claude Code

In `~/.claude/settings.json`:

```json
{
  "hooks": {
    "PostToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "bun <repo>/packages/projector/src/tool-capture-hook.ts --surface claude-code", "timeout": 5, "async": true }] }],
    "PostToolUseFailure": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "bun <repo>/packages/projector/src/tool-capture-hook.ts --surface claude-code", "timeout": 5, "async": true }] }]
  }
}
```

### Codex

Register the same command with `--surface codex` as a `PostToolUse` hook.

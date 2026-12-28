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

## Data plane hooks

Set `SUBSTRATE_DATAPLANE=on` in the harness environment (the server needs the same switch) to add the Continuum data plane's client hooks. Off, nothing below happens.

With them on:

- Before each tool call the harness asks the pause gate, records a steering checkpoint and asks for a warning about the call. A paused session's changing tools are denied; directives and warnings are added to the model's context. The redacted arguments (at most 4,000 characters) are sent for the warning match. Each call waits at most 2 s, and a server that does not answer blocks nothing.
- Steering checkpoints need a live steering session: set `STEERING_SESSION_ID` and `BINDING_FILE` as made by `substrate steer open`.
- With tool capture on, receipts carry the call's position (`call_seq`, `seq`), and the end of the session reports how many calls were issued and acknowledged. Recalls that carry a `recall_id` are recorded per hit.
- With tool capture on, the harness's `traceparent` is carried into what it spawns and reported back by the spawned session's receipts.
- A session that replaces another (`/new`, `/clear`, a fork) names it in `previous_session_id`.
- The end of the session is sent as `session.end`.

Positions and carriers are kept under `$XDG_STATE_HOME/substrate/dataplane` (default `~/.local/state`).

### Omp

The `substrate-capture.ts` extension above runs them.

### Claude Code

Add to `hooks` in `~/.claude/settings.json`, beside the capture hooks:

```json
{
  "PreToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "bun <repo>/packages/projector/src/dataplane-hook.ts", "timeout": 5 }] }],
  "SessionStart": [{ "hooks": [{ "type": "command", "command": "bun <repo>/packages/projector/src/dataplane-hook.ts", "timeout": 5 }] }],
  "SessionEnd": [{ "hooks": [{ "type": "command", "command": "bun <repo>/packages/projector/src/dataplane-hook.ts", "timeout": 5 }] }]
}
```

### Codex

Register `dataplane-hook.ts --surface codex` for `PreToolUse`, `SessionStart` and `Stop`. Codex has no `SessionEnd`, so the manifest is sent at each `Stop`, no `session.end` is sent and replaced sessions are not named.

### Other harnesses

Cursor, Muse, ZCode, Grok Build and Prime Agent have no data plane hooks.

# Tool capture

Reports each tool call a harness makes to the substrate as a `tool.call` event with `payload.action` `tool.receipt`. Off by default.

## What is sent

Call id, tool name, outcome (`ok`, `error`, `cancelled`), start time, duration, a sha256 digest of the arguments, their top-level key names, a redacted one-line summary, the session id, the surface and the `owner/name` of the repository. Arguments and results themselves are never sent. A shell call that runs a mounted MCP command is reported under the name of that tool.

## Turn it on

Set `SUBSTRATE_CAPTURE_TOOLS=on` in the harness environment. `SUBSTRATE_URL` (default `http://127.0.0.1:7410`) and the bearer token of the surface are resolved as for the `substrate` CLI.

A report never blocks or fails the tool call: it times out after 1.5 s and the hook exits 0.

`bun <repo>/packages/projector/src/tool-capture-hook.ts --print-config <surface>` prints the configuration below for `claude-code`, `codex`, `grok-build`, `cursor`, `muse` or `omp`, with this checkout's paths.

### What an outage keeps

A report that got no answer, a `5xx` or a `429` is kept in `$XDG_STATE_HOME/substrate/dataplane/tool-receipts-spool.jsonl` (default `~/.local/state`), already redacted, and sent again after the next report the server accepts or at the end of the session. The spool is bounded like the collectors' event spool (`SUBSTRATE_EVENT_SPOOL_MAX`, `_MAX_BYTES`, `_TTL_H`, `_MAX_ATTEMPTS`, [collectors.md](collectors.md)); `SUBSTRATE_EVENT_SPOOL` itself is not needed. A resend of a receipt the ledger already holds stores no second event, whatever `SUBSTRATE_EVENT_IDEMPOTENCY` and `SUBSTRATE_TOOL_RECEIPTS` say ([greptime-ledger.md](greptime-ledger.md)). What is dropped instead (another `4xx`, a full or expired spool, omp's full queue) is counted by surface in `tool-capture-drops.jsonl` beside it.

### What the server does

With `SUBSTRATE_TOOL_RECEIPTS=on` on the server, a receipt is filed under the surface of the token that posted it, whatever its body claims, and posting the same surface, session and call id again stores nothing new. The server also receives each MCP tool call it dispatches, as `mcp__substrate__<tool>`. It holds that receipt for 10 s and drops it when a harness reports the same call: matched by the call id in the request's `_meta`, or without one by tool name and argument digest. A call that names no `session_id` joins the chain `mcp-receipts:<surface>:<hour>`.

An audited REST call gets a receipt the same way, as `mcp__substrate__<audit name>`, matched by tool name and argument digest. Reporting requests get none: an `/events` post of kind `tool.call`, a receipt or the client's receipt counters, a worktree report, and any request a collector or capture hook marks with `x-substrate-report` or `x-substrate-replay`. Monitoring routes are not audited and get none.

The server ends the summary of its own receipts with `(server capture)`.

### Omp

```sh
ln -s <repo>/packages/projector/omp/substrate-capture.ts ~/.omp/agent/extensions/substrate-capture.ts
```

Surface `omp`. At most 32 reports run at once; beyond that they are dropped and the count is logged. Parked reports are also sent at session shutdown.

### Claude Code

In `~/.claude/settings.json`:

```json
{
  "hooks": {
    "PostToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "bun <repo>/packages/projector/src/tool-capture-hook.ts --surface claude-code", "timeout": 5, "async": true }] }],
    "PostToolUseFailure": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "bun <repo>/packages/projector/src/tool-capture-hook.ts --surface claude-code", "timeout": 5, "async": true }] }],
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "bun <repo>/packages/projector/src/tool-capture-hook.ts --surface claude-code", "timeout": 5 }] }]
  }
}
```

### Codex

Register the same command with `--surface codex` as a `PostToolUse` and a `Stop` hook (`Stop` only sends what is parked).

### Grok Build

Save as `~/.grok/hooks/substrate-capture.json`:

```json
{
  "hooks": {
    "PostToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "SUBSTRATE_CAPTURE_TOOLS=on bun <repo>/packages/projector/src/tool-capture-hook.ts --surface grok-build", "timeout": 5 }] }],
    "PostToolUseFailure": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "SUBSTRATE_CAPTURE_TOOLS=on bun <repo>/packages/projector/src/tool-capture-hook.ts --surface grok-build", "timeout": 5 }] }],
    "PermissionDenied": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "SUBSTRATE_CAPTURE_TOOLS=on bun <repo>/packages/projector/src/tool-capture-hook.ts --surface grok-build", "timeout": 5 }] }],
    "SessionEnd": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "SUBSTRATE_CAPTURE_TOOLS=on bun <repo>/packages/projector/src/tool-capture-hook.ts --surface grok-build", "timeout": 5 }] }]
  }
}
```

Grok Build also runs the hooks in `~/.claude/settings.json` and `~/.cursor/hooks.json`; a capture hook started by Grok Build reports surface `grok-build` whichever file named it, so one call makes one receipt. Grok Build cuts a tool input over 128 KiB before the hook sees it, so the digest of such a call is of the cut input.

### Cursor

```sh
SUBSTRATE_CAPTURE_TOOLS=on bun <repo>/packages/projector/src/cursor.ts
```

Writes `postToolUse` and `postToolUseFailure` entries in `~/.cursor/hooks.json` in place of the plain `cursor tool call` summary; run it again without the variable to go back. The session is Cursor's `conversation_id`. Which of these events `cursor-agent` (the CLI) fires has not been verified; where it fires none, its calls are not captured.

### Muse

```sh
SUBSTRATE_CAPTURE_TOOLS=on bun <repo>/packages/projector/src/muse.ts
```

The plugin's `PostToolUse` and `PostToolUseFailure` hooks then run this checkout's code, with the url and token file of the bundle's `substrate.json`; keep the checkout in place, and run the projector again without the variable to go back. `call_id` is Muse's `tool_use_id`; a call whose envelope carries no `duration_ms` is reported with duration 0.

### Not captured

Grok Bot reaches the substrate through the desk gateway and has no host hooks, so its own tools cannot be captured. ZCode, Hermes and Prime Agent have no capture hook.

## Coverage

```sh
SUBSTRATE_PG_URL=... bun <repo>/scripts/tool-capture-report.ts [--json]
```

One line per surface for the last day: harness receipts in `tool_call_receipts` (the server needs `SUBSTRATE_TOOL_RECEIPTS=on`), the server's own receipts in a separate column, and what the hooks on this host dropped or still hold. A surface with no harness receipt is listed as `uncovered`.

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

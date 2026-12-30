# Phase 169: Tool nudges into sessions

The Cognitive Nexus and session signals decide which tool a session should call now; hooks put it in front of the model;
follow-through is measured. A nudge never grants permission and never runs a tool.

## Requirements

- **NG-169-01** A pure ranking engine proposes at most 3 nudges `{id, tool, args, why, priority}` from: unread steering/room notices, open handoffs, live peers on the same repo (peek), missing work board, no memory recall yet, a drifting work item, Anda attention commitments, and Anda Brain entities for the session goal.
- **NG-169-02** `next_action` (MCP) and `POST /nudges` return them; `SUBSTRATE_NUDGES=off|shadow|on` (default off; shadow records and returns none).
- **NG-169-03** omp injects them before an agent turn; Claude Code gets them as `UserPromptSubmit`/`SessionStart` additional context.
- **NG-169-04** A delivered nudge followed by a call of that tool from the same surface within 10 minutes counts as followed (`substrate.nudge.total{tool,outcome}`).

```text
POST /nudges {session_id, repo} -> {ok: true, mode: "off"|"shadow"|"on", nudges: [{id, tool, why, args}]}
```

# 169-01 summary: tool nudges into sessions

Commits: `950e3d9d` (phases 168-169), `77a0ebf4` (work drift and mesh registry refactor). Base `ceb5896f`.

## Landed

- Engine and ledger: `packages/mcp-server/src/nudges/`.
- Server: `nextAction`, `nudgeSignals`, `observeToolCall` in `service.ts`; `next_action` in `mcp.ts`; `POST /nudges` in
  `server.ts` (route policy and admission declared).
- Flag: `SUBSTRATE_NUDGES` = `off` (default) | `shadow` | `on`.
- omp: `packages/projector/omp/substrate-mesh.ts`.
- Claude Code: `substrate session hook nudges`; `hook-config`/`hook-install` add `UserPromptSubmit` and `SessionStart`.
- Metric: `substrate.nudge.total{tool,outcome,mode}` (delivered, followed, expired; shadow, on).

## Gap closure (uncommitted on `77a0ebf4`)

- The Claude Code `todo` and `nudges` hooks fall back to `STEERING_SESSION_ID`.
- A peer nudge names only a session that passes the `context_peek` gate.
- `next_action` takes `steering_session_id`; the metric has a `mode` label; the unused `nudgeText` is removed.

No code gap is open. `169-VERIFICATION.md` warns that the peer gate reads the session registry once per candidate.

## Owner steps

- Deploy; set `SUBSTRATE_NUDGES` (`shadow`, then `on`).
- Signal sources behind their own flags: presence (board, peers, drift), `SUBSTRATE_CONTEXT_WINDOW` +
  `SUBSTRATE_SESSION_SHADOW` + data plane and shadow grants (peers), planning steering (notices),
  `SUBSTRATE_HANDOFF_V2` (handoffs), Anda attention and Anda Brain (commitments, entities).
- Symlink `~/.omp/agent/extensions/substrate-mesh.ts`; run `substrate session hook-install claude-code --settings PATH --write`.
- Set `STEERING_SESSION_ID` for hosts that hold a live steering session.

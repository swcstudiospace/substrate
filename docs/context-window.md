# Agent context windows

A short-lived window per `(surface, session)` in DragonflyDB: what an agent can put back in front of its
model within a token budget. It is derived, expiring data; nothing authoritative lives in it.

## Switches

| Where | Variable | Effect |
| --- | --- | --- |
| substrate server | `SUBSTRATE_CONTEXT_WINDOW=on` | enables the two tools and `POST /context/append`. Off (default): each is refused with `context-window.disabled` and Dragonfly is not written. Needs `DRAGONFLY_URL`. |
| Omp client | `SUBSTRATE_OMP_CONTEXT_WINDOW=on` | the `substrate-context.ts` extension appends each finished assistant message. |

Install the extension with
`ln -s "$PWD/packages/projector/omp/substrate-context.ts" ~/.omp/agent/extensions/substrate-context.ts`.

## Tools

- `context_append(session_id, text, kind?, id?)`: `kind` is `output` (default), `pinned`, `steering` or `recall`.
  The text is redacted, then cut to 16,000 characters (`truncated: true`). A repeated `id` in the same session
  is ignored (`duplicate: true`); without an `id`, identical kind and text count as the same chunk.
  `POST /context/append` takes the same body for clients without MCP.
- `context_window(session_id, budget_tokens?)`: default budget 4,000. Items come back pinned first, then
  steering, recall and recent output, each group oldest first. `dropped` names what did not fit
  (`budget`, or `over-budget` for an item larger than the whole budget). Recent output is kept contiguous.
  Token counts are estimated at four characters per token (`estimated: true`).

## Access

Both need an authenticated surface and act as that surface only. A window belongs to the surface and session id
together: another surface using the same session id gets its own, separate window. Guest surfaces get neither
the tools nor the route.

## Bounds and failure

| Kind | Items kept (approximate, `MAXLEN ~`) |
| --- | --- |
| pinned | 32 |
| steering | 64 |
| recall | 64 |
| output | 256 |

A window expires 24 hours after its last append. Keys are under `substrate:v1:cw:`. When Dragonfly does not
answer, an append returns `stored: false, degraded: true` and a read returns an empty window marked
`degraded: true`; neither fails the caller.

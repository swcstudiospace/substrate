# Omp substrate status

An Omp extension that publishes Agent Substrate status to the Ultrathink bar and
answers an explicit `/substrate` command. It mounts no Omp footer and no below-editor
widget. Read-only and fail-open.

## What the numbers mean

The numbers are the server's own counters since its `startedAt`. The extension
polls `GET /metrics` and `GET /healthz`, reports the change between consecutive
polls for surface `omp`, and reports the coverage of every known client.

**Omp tool calls are not counted.** Omp has no substrate MCP server
(`mcp.json` has no substrate entry), so a tool call made inside Omp never reaches
the substrate. What is counted is the traffic the substrate attributes to
surface `omp`:

- `req`: `substrate.request.total` for `omp`, summed over routes.
- `emit`: `substrate.emit.total` for `omp`, summed over kinds.
- `tool`: `substrate.tool.calls` for `omp`. Shown in `/substrate`, not on the bar.

Monitoring routes (`/healthz`, `/metrics`, `/livez`, `/slo`, `/slo/history`) are
not counted as requests. Otherwise this extension's own polls would show up as
omp requests, and usage would never reach `NOT_OBSERVED_IN_WINDOW`.

## Usage and coverage

- **IN_USE**: at least one omp read or write counted by the substrate in the
  last five minutes. **NOT_OBSERVED_IN_WINDOW**: none in that window. **UNKNOWN**:
  the source is unavailable. The bar's `usage` field carries it, and `/substrate` prints
  this definition on screen.
- The window and every time shown are this viewer's poll clock. `/metrics`
  carries no per-event timestamps, so a change is dated by the poll that saw it.
- **Known clients** are the union of the `clients` list from `GET /metrics` and the regular files named in `SUBSTRATE_TOKENS_DIR` (default `/etc/substrate/tokens`), where symlinks are followed and folders are skipped. `omp` comes first and is always included. A name that is not a plain identifier is left out. The list is resolved from each good poll. With neither source (no `clients` key and an unreadable directory) the list is unavailable: the bar gets `coverage: null` and `/substrate` says so, listing the counted surfaces.
- Each known client has one coverage status:
  - `OBSERVED`: counted, with a change in the window.
  - `NO_ACTIVITY_IN_WINDOW`: counted, with no change in the window.
  - `NOT_INSTRUMENTED`: known, with no counts. Never shown as inactive.
- A counted surface outside the known list is `UNREGISTERED_CLIENT`. It is shown and flagged, not dropped.
- When any known client is `NOT_INSTRUMENTED`, `/substrate` prints a banner
  saying the headline covers observed clients only.

## Surfaces

The status surfaces are the Ultrathink bar and the explicit `/substrate` command. The
extension never calls `setStatus` or `setWidget`: it mounts no Omp footer and no
below-editor widget, and it does not clear those slots either. An install that predates
this change may still show its old footer or widget until that install is removed.
The Ultrathink bar is a separate install. The Install section below lists both steps.

`/substrate`: runs one fresh probe, or waits up to 4 seconds for the poll
already in flight. It shows the probe state with `updated HH:MM`, the usage
definition, the omp counters with their basis, the coverage banner (or that the known clients are unavailable), one row per
known client, any unregistered surfaces, every plane's state (`up`, `down`, `off`,
`unknown`) with its breaker, cache hits and misses, ledger rows, and anchors rows.
On a failed probe the counters
and planes are labelled `last known`, and the output says to run `/substrate`
again. On an auth failure it shows no counters, and one hint line that names
where the token comes from.

## Ultrathink bar

The extension publishes its status on the Omp event bus (`pi.events`) for the Ultrathink
bar. The bar is the status surface: IN_USE, NOT_OBSERVED_IN_WINDOW, coverage and plane
counts reach it through `busStatus`. `/substrate` serves the detail.

The bar reads `substrate <usage> · clients <observed>/<known> · planes <up>/<total> up`,
then ` · <n> down`, ` · <n> off` and ` · <n> unknown` when not zero. `clients` counts
known clients, not planes.

- `substrate:status`: published after each poll and each `/substrate` run. Payload `SubstrateBusStatus`:
  `{ v: 1, state, usage, omp, coverage, planesDown, planes, updatedAt, reason }`. `planes` was added to v1, so an older
  bar still reads `planesDown`.
- `substrate:status-request`: the bar sends `{}` when it subscribes. The extension
  answers at once by emitting `substrate:status` with its current status.

Fields:

- `state`: `checking` before the first probe, or with no good snapshot yet; `ok`
  after a good probe; `error` when the last probe failed; `access-denied` on 401 or 403.
- `usage`: `IN_USE` or `NOT_OBSERVED_IN_WINDOW` when `state` is `ok`; `UNKNOWN` otherwise.
- `omp`: `{ req, emit, tool }` for surface omp, or `null`.
- `coverage`: `{ observed, known }` over the known clients, with `observed <= known`,
  or `null` when the known clients are unavailable. Unregistered surfaces are not counted.
- `planesDown`: `planes.down`, or `null`. Kept from v1 for a bar that reads no counts. It counts only planes that are
  down: a plane that is unconfigured or never probed no longer counts.
- `planes`: `{ total, up, down, off, unknown }`, or `null`. Counted from `/healthz`
  `planeRoster`, which lists all 14 planes. For a server without it, the counts come from the `planes`,
  `databend` and `anda` blocks, so `total` can be lower. `off` is not configured;
  `unknown` is configured but never observed. `null` when the server reports no plane.
- `updatedAt`: the local `HH:MM` of the last good poll (of the failed poll on
  `access-denied`), or `""`.
- `reason`: the probe reason, cut to 40 characters, or `null`.

On `error`, `omp`, `coverage` and `planes` carry the last good values, and
`usage` is `UNKNOWN`. On `access-denied` they are `null`, and no counts are sent.

To remove the publisher, delete the `publish` function, its calls in `poll` and in the
`/substrate` handler, and the `substrate:status-request` subscription. `busStatus` and the
two channel constants can go too. `/substrate` keeps working without the publisher.

## Refresh

Polls run at session start, every 30 seconds, after each agent turn, and on
`/substrate`. Each request has a 3-second timeout. Overlapping refreshes share
one poll. A failed probe keeps the last good snapshot.

A write that changes an omp counter shows on the first poll after it: at most
30 seconds, plus up to 3 seconds for the probe. The throttle is covered by a test.
The end-to-end check, a real write seen on the Ultrathink bar, is an operator step.

## Install

Two parts. Both are needed for the status to reach the Ultrathink bar automatically.

1. **The Ultrathink bar.** A separate Omp extension in the `claude-ultrathink` clone
   (`https://github.com/swcstudiospace/claude-ultrathink`). It subscribes to `substrate:status`
   and draws the substrate segment. Link it from that clone:

   `omp plugin link <clone>`

2. **This extension.** Symlink it into Omp's auto-discovered directory, as
   `substrate-skills.ts` is installed:

   `ln -s "$PWD/packages/projector/omp/substrate-status.ts" ~/.omp/agent/extensions/substrate-status.ts`

Remove the symlink to disable this extension. Without the bar, `/substrate` is the only
status surface. This extension sets no footer and no widget either way.

## Configuration and the token rule

- `SUBSTRATE_URL`: base URL. Default `http://127.0.0.1:7410`.
- `SUBSTRATE_TOKENS_DIR`: token file names added to the known clients, and the omp token file. Default `/etc/substrate/tokens`.
- `/metrics` may require the omp bearer once the server has tokens configured.
  An unauthenticated loopback GET answered 200 when checked on 2026-10-15, so the
  extension does not assume the bearer is required.
- The omp bearer is sent on both polls whenever one resolves, in this order:
  1. `SUBSTRATE_TOKEN`
  2. the file named by `SUBSTRATE_TOKEN_FILE`
  3. the file `omp` in `SUBSTRATE_TOKENS_DIR`; with that variable unset, the file
     `omp` in `/etc/substrate/tokens`, then `~/.config/substrate/omp.token`
     (hosts where omp does not run as root cannot read `/etc/substrate/tokens`)
- The bearer goes only in the `Authorization` header. It is resolved on every
  poll and never stored, logged, or put in any output string.
- Status text is plain text. Control and bidirectional-override characters in a
  surface or plane name are removed before display.

## Limits

- `STALE` is not shown. A stale state needs an event time, and `/metrics` does not
  carry one. A per-surface last-seen counter on the server would fix this; it is a
  server change, and it is pending a decision.
- The status shows counts, not records. No record body or activity feed row can
  reach it, so credential-like values in records cannot appear.
- Filters and a time-window selector are not provided. The window is fixed at
  five minutes.

## Fail-open

Nothing throws into Omp. A failed probe reaches the bar as `state` `error` or `access-denied`,
with its reason, and `/substrate` shows the same reason. The extension makes only the two
GETs above and never writes to the substrate.

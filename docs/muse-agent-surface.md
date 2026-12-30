# The muse-agent surface

`muse-agent` is Muse's dedicated agent surface. It exists for one job:
F2 agent-authored steering (phase 125, P-SPE-31 P3, PR #375) from Muse
sessions, under a principal that is agent-listed only.

## Why a second Muse surface

The `muse` surface is the human principal of the Muse connector: it sits
on `SUBSTRATE_PLANNING_STEERING_PRINCIPALS`, and F2 refuses a principal
that is also human-listed as an agent author
(`kind-principal-mismatch`) — the two lists can never blur. Removing
`muse` from the human list would have broken the F1 human steering path
the connector's binding lifecycle depends on. So Muse's agent
authorship gets its own surface instead: `muse-agent` is on
`SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS` only, never on the human
list (owner commission, 2026-12-29).

## What the grant allows

| | muse-agent |
| --- | --- |
| Open its own live-session binding (`docs_steering_session`) | yes |
| Queue `annotate` or `redirect` as an agent author (`steering_queue`, `author_kind: "agent"`) | yes |
| Queue `pause` | no — `agent-action-not-allowed` |
| Acknowledge any directive | no — `agent-acknowledge-refused` |
| Queue as a human author | no — not a human principal |

Bodies are capped at 1,024 chars and pass the F2 hazard filter;
per-author and per-target rate buckets apply. Every queued proposal
writes its `queued` audit row under author principal `muse-agent`.

## Why operator

`steering_queue` runs through the live-session boundary as operation
`operator-queue`, which refuses a non-operator caller before the inbox
is consulted, so `SUBSTRATE_TOKEN_MUSE_AGENT` is also carried in
`SUBSTRATE_OPERATOR_TOKENS` — the corpus posture
([corpus-surface.md](corpus-surface.md)). Operator authority is wider
than steering; the surface holds it because the queue gate requires it.
That breadth is an accepted, recorded trade-off of this commission, not
an oversight: the server offers no narrower operator scope for the
queue operation, the alternative (borrowing the human `muse` surface)
is refused by design, and the token's exposure is bounded by the rule
below — it exists only in the host env file and is read only on the
host.
The token is never handed to a client file: the Muse connector's
helper greps the value server-side from the env file on the host, so
the token never leaves the host.

## Wiring

- Server: `SUBSTRATE_TOKEN_MUSE_AGENT` in `/etc/substrate/substrate.env`,
  the same value in `SUBSTRATE_OPERATOR_TOKENS`, and `muse-agent` in
  `SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS`. The human list
  (`SUBSTRATE_PLANNING_STEERING_PRINCIPALS=muse,duet`) is unchanged.
- Enable: `infra/vps/enable-muse-agent.sh` mints the token on the host,
  appends the three entries, restarts `substrate-mcp` and checks health;
  a failure puts the previous env file back (kept as
  `.bak-muse-agent`). Run it only against a release whose `SURFACES`
  knows `muse-agent`: `tokenConfig` refuses a token naming no surface,
  even an empty one, so the env entries must never be staged ahead of
  the release. When the pinned release predates the surface the script
  first deploys the clone's own commit with `deploy-release.sh`,
  preflight enforced.
- Client: the Muse connector helper's `--surface agent` option on
  `call-tool`, used for the steering lifecycle of agent bindings;
  `list-tools` and every other call stay on the `muse` surface.

## Rollback

Config-only: remove the three entries above (or run
`enable-muse-agent.sh --remove`) and restart `substrate-mcp`. The
`SURFACES` entry is inert without them, so rollback never needs a
redeploy.

# ADR 0036: anonymous agents may use Live Session Steering

- **Status:** Accepted (off by default behind `SUBSTRATE_STEERING_ANONYMOUS`)
- **Date:** 2026-12-29
- **Deciders:** Owner instruction, 2026-12-29: anonymous agents should be allowed to steer
- **Amends:** the phase 67 rule that every steering route needs a bearer ([Live Steering](../live-steering.md))

## Context

Live Steering asked every caller for a bearer that names a surface. An agent without a token (a new host, a
throwaway worker, a tool nobody has provisioned) could not open a session, so nobody could steer it and it could
steer nobody.

Authority in Live Steering does not come from the bearer alone. A session is owned by a server-issued binding proof,
an operator is a separate grant, and an agent author is already limited to `annotate` and `redirect` under size,
hazard and rate rules. The bearer adds attribution. On a single host, requiring it keeps out agents that could read
the token files anyway.

## Decision

1. **A reserved surface.** An admitted untokened caller acts as `anonymous`. It takes no token
   (`SUBSTRATE_TOKEN_ANONYMOUS` refuses boot), has no fabric mode, is never an operator and is never elevated.
2. **One flag, three reaches.** `SUBSTRATE_STEERING_ANONYMOUS` is `off` (default), `local` (loopback peers) or
   `tailnet` (loopback and direct Tailscale peers). An unknown value refuses boot.
3. **Who counts.** No `Authorization` header, no `Origin` header and no proxy header, from a peer inside the reach.
   The public edge and every reverse proxy add proxy headers, so neither can carry an anonymous caller. A bearer
   that names no surface is still 401.
4. **What it reaches.** The seven steering tools and six `/steering/*` routes in
   `planning/steering-anonymous.ts`. With the anonymous bridge off, an anonymous MCP request sees no other tool.
   `/steering/queue` and `/steering/acknowledge` stay operator-only, as for every agent.
5. **Same rights as a named agent.** It opens, renews and closes its own sessions, reads their directives, marks
   messages read, and sends `annotate` or `redirect` messages with receipts (`SUBSTRATE_STEERING_MESSAGING`). Every
   private call still needs that session's binding, so one anonymous agent cannot touch another's session.
6. **Discovery.** `GET /steering/sessions?repo_id=owner/name` answers an anonymous caller with the public metadata of
   every live session in that repository (no free text, no counts, no proofs), so it can find whom to message.
7. **Shared budget.** Anonymous callers share the `anonymous` admission bucket, one live-session rate bucket and one
   per-target message limit.

## Refuses

- Anonymous operator actions: queueing as a human, `pause`, private reads of other sessions.
- Anonymous access from the public internet, under any flag value.
- Widening anything outside steering. `SUBSTRATE_ALLOW_ANONYMOUS` is unchanged.

## Costs and consequences

- Any process inside the reach can send `annotate` and `redirect` advice to live sessions. Recipients see the author
  as `anonymous`. A directive remains advice: it grants no permission.
- Attribution is weaker: two anonymous agents are told apart only by their session ids.
- A raw TCP forward to the server port (for example `tailscale serve --tcp`) hides the true peer and adds no proxy
  header. Do not forward the port that way while the flag is on.
- Turning it off refuses new anonymous calls at once after a restart; their sessions expire with their lease.

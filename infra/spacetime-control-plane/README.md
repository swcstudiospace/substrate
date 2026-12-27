# SpacetimeDB control plane (unpublished)

A SpacetimeDB TypeScript module for the control plane only: sessions, dispatches, steering commands and connector
bindings. Payloads and vectors stay on the self-hosted data plane; rows carry references and hashes. Reducers are the
command intake; every external effect is queued as a `cp_seam_request` row in the same transaction and delivered by
the `drain_seam_requests` procedure.

```sh
bun run verify   # frozen install, typecheck, reducer and access tests (also a step of `bun run verify` at the root)
```

The tests run the real reducers on SpacetimeDB's in-memory test host; nothing connects to a cloud.

## Access control

SpacetimeDB lets any client that can reach a database call its reducers, so the module checks `ctx.sender`:

- `init` records the publishing identity as the owner. On an upgrade publish `init` does not
  re-run, so the publisher calls `bootstrap_owner` in the same step: the first caller while the
  operator table is empty becomes the owner, and the reducer is inert forever after.
- Every reducer and the drain procedure require an operator. The owner grants and revokes operators with
  `grant_operator` / `revoke_operator`.
- Only the owner sets the bridge URL (`set_bridge_url`, https only) and the bridge token (`set_bridge_token`, at
  least 32 characters); the drain calls nothing else and sends nothing without the token.
- Tables are private. Operators read dispatches and steering commands through `operator_dispatches` and
  `operator_steering_commands`.

## Delivery

The drain POSTs `{ request_id, kind, payload }` with `Authorization: Bearer <token>`. It delivers at least once, so
the bridge must verify the token and de-duplicate on `request_id`. A request whose intent no longer holds (a steering
command already decided, a question already answered or its dispatch ended) is marked `failed` without being sent. A
failed delivery goes back to `pending` with exponential backoff; a claim older than five minutes is taken again; after
five attempts the row is `failed` with the last error. Kinds are fixed: `plane.publish`, `ledger.append`,
`anchor.submit`, `thread.project`, `hitl.question`.

## Publishing

FR-28 (2026-12-27) published this module over the live SF-019 database (`substrate-control-plane`,
Maincloud): the migration rehearsal on a scratch database proved the schema delta is automatic
once `cp_seam_request.ref` is appended with a default (it is declared last in the table for that
reason), the tables flip public -> private with all rows preserved, and `bootstrap_owner` seeds
the owner in the same step. Republication is the same two commands: `spacetime publish
substrate-control-plane --server maincloud --yes=all` from this directory, then `spacetime call
substrate-control-plane bootstrap_owner --server maincloud` if the operator table is empty.
One point remains open:

1. **Reachability.** A procedure on SpacetimeDB Cloud cannot reach a private-network bridge. Either the bridge gets a
   public, authenticated HTTPS endpoint, or delivery is turned around: a self-hosted operator client subscribes,
   claims seam rows and reports results, with no inbound endpoint at all. The second needs no credential in the cloud.


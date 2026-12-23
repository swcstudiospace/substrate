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

- `init` records the publishing identity as the owner.
- Every reducer and the drain procedure require an operator. The owner grants and revokes operators with
  `grant_operator` / `revoke_operator`.
- Only the owner sets the bridge URL (`set_bridge_url`, https only); the drain calls nothing else.
- Tables are private. Operators read dispatches and steering commands through `operator_dispatches` and
  `operator_steering_commands`.

## Before publishing

Publishing is the owner's step: `spacetime login`, then `spacetime publish <name> --server maincloud` from this
directory. Two points to settle first:

1. **Reachability.** A procedure on SpacetimeDB Cloud cannot reach a private-network bridge. Either the bridge gets a
   public, authenticated HTTPS endpoint, or delivery is turned around: a self-hosted operator client subscribes,
   claims seam rows and reports results, with no inbound endpoint at all. The second needs no credential in the cloud.
2. **Bridge authentication**, if the procedure keeps pushing: how a secret reaches the module on SpacetimeDB Cloud.

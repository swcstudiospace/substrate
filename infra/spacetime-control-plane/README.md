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
  re-run, so `bootstrap_owner` seeds the owner instead. It admits only the identity the publisher
  installs as the `BOOTSTRAP_OWNER` environment value at publish time (hex; surrounding whitespace, a `0x` prefix
  and case are ignored), and only while the operator table is empty. The owner cannot be revoked, so after that the
  reducer never succeeds again.
- Every reducer and the drain procedure require an operator. The owner grants and revokes operators with
  `grant_operator` / `revoke_operator`.
- Only the owner sets the bridge URL (`set_bridge_url`, https only) and the bridge token (`set_bridge_token`, at
  least 32 characters); the drain calls nothing else and sends nothing without the token.
- No table is declared `public`, so every table is private. This is SpacetimeDB's default and is unchanged from
  earlier versions of this module: `cp_session` has never been declared public, so its session ids, principals and
  surfaces are not opened to clients that are not operators. The database owner (the publishing identity) can still
  read private tables with one-off `spacetime sql` queries. Private tables are not delivered to client
  subscriptions, not even the owner's. Operators read dispatches and steering commands through
  `operator_dispatches` and `operator_steering_commands`.

## Live steering layer

`live_directive`, `session_liveness`, `session_tail` and `session_subscriber` are derived copies the server publishes;
they hold ids, hashes and redacted summaries. The owner grants the server's writer identity with `grant_live_writer`.
A client whose identity the server has bound to its session reads `my_live_directives`; operators subscribe to
`operator_session_liveness` and `operator_session_tail`. The server reads `live_steering_commands` and
`live_board_sessions` only when `SUBSTRATE_SPACETIME_CONTROL=readwrite` (ADR 0030 amendment).

## References, not words

`issue_steering` takes `payload_ref` and `payload_hash`, `ask_hitl` takes `question_ref` and `question_hash`,
`complete_dispatch` takes `outcome_ref` and `outcome_hash`, and `fail_dispatch` takes `reason_ref` and `reason_hash`. A
reference is a `scheme://` URI into the data plane and a hash is `sha256:<64 hex>`; anything else is refused. The columns
(`payload`, `hitl_question`, `outcome`) hold the pair as JSON, so publishing needs no column change.

## Durable export

`issue_steering`, `decide_steering`, `complete_dispatch`, `fail_dispatch` and `cancel_dispatch` also queue a
`steering.export` seam row. The drain never sends it: the exporter
(`packages/mcp-server/src/planes/spacetime-exporter-run.ts`) claims it with `claim_seam_export`, writes it durably
through CF-STEERING-05 (which keeps it in the `live_facts` hypertable) and calls `complete_seam_export`. The exporter
installs as `infra/vps/substrate-steering-exporter.service`. After five failed attempts the row stays `failed` until
`replay_seam_export`.

## Delivery

The drain POSTs `{ request_id, kind, payload }` with `Authorization: Bearer <token>`. It delivers at least once, so
the bridge must verify the token and de-duplicate on `request_id`. A request whose intent no longer holds (a steering
command already decided, a question already answered or its dispatch ended) is marked `failed` without being sent. A
failed delivery goes back to `pending` with exponential backoff; a claim older than five minutes is taken again; after
five attempts the row is `failed` with the last error. Kinds are fixed: `plane.publish`, `ledger.append`,
`anchor.submit`, `thread.project`, `hitl.question`.

## Before publishing

Publishing is the owner's step: `spacetime login`, then `spacetime publish <name> --server maincloud` from this
directory for a new database. Module version 0.3.0 has not been published over the live SF-019 database
(`substrate-control-plane`, Maincloud), and no SpacetimeDB host runs in this repository: `test/bootstrap.vitest.ts`
checks only the in-memory module definition (`cp_seam_request.ref` appended last with a default, the shape
SpacetimeDB documents as an automatic migration), not the host's migration. So the upgrade goes through
`scripts/publish-upgrade.sh`, never a bare `spacetime publish`:

- First publish the module version that runs live to a scratch database and give it at least one
  `cp_seam_request` row. The script refuses a scratch database whose `spacetime describe --json` differs from the
  live one's. Only unordered collections (tables, reducers, indexes and the like) are compared as sets; column and
  variant order is compared as is, because it is the row encoding.
- The live `cp_seam_request` must have the pre-ref columns (`request_id` through `updated_at`, no `ref`). Earlier
  sources here declared `ref` mid-row, and the repository does not record which one runs live, so the script reads
  the column order from the live table and from the scratch copy, and refuses any other layout before publishing
  anything.
- Install the publisher's identity (hex, as `spacetime login show` prints it) as `BOOTSTRAP_OWNER` through the
  publish args, and run the script logged in as that identity.
- `scripts/publish-upgrade.sh substrate-control-plane <scratch> -- <publish args>` publishes 0.3.0 over the scratch
  database first, checks that its seam rows are unchanged and read `ref`, and runs `bootstrap_owner` there. It
  publishes over the live database only after the scratch owner is the logged-in identity, then runs
  `bootstrap_owner` on the live database straight after its publish and checks the same. The upgrade is complete
  only when the script exits 0: a non-zero exit after the live publish means the live owner is unset or not the
  publishing identity, and every reducer refuses until it is. To recover, rerun the script with the same
  arguments: when the live `cp_seam_request` already ends in `ref`, it publishes nothing and only runs
  `bootstrap_owner` on the live database and checks its owner. If the host refuses the migration, the script stops
  before the live database is touched. It refuses `--delete-data`, which drops the live rows; do not run it by hand
  either. It needs `python3` to compare the describe outputs and refuses to start without it.
- Existing presence clients keep working. The presence mirror (`packages/mcp-server/src/spacetime-presence-run.ts`)
  runs as the estate's configured spacetime identity, the one that publishes, so once that identity is
  `BOOTSTRAP_OWNER` and has run `bootstrap_owner` its `register_session` / `close_session` calls pass the operator
  check. Its `spacetime sql` read of `cp_session` runs as that same identity, the database owner. So does the
  subscriber demo (`spacetime-presence-subscribe.ts`), which polls with `spacetime sql` and does not open a client
  subscription. A client that subscribes to `cp_session` through the SDK receives no rows, because the table is
  private.

One more point to settle first:

1. **Reachability.** A procedure on SpacetimeDB Cloud cannot reach a private-network bridge. Either the bridge gets a
   public, authenticated HTTPS endpoint, or delivery is turned around: a self-hosted operator client subscribes,
   claims seam rows and reports results, with no inbound endpoint at all. The second needs no credential in the cloud.


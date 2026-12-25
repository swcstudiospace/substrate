<!-- openwiki:v1 {"module":"infra","sourcesHash":"a58a58ddfa7f464086236c71b84a9ace00e18b254405c03ef22add4fa18b3976","sourceSha":"48a4d37242f51d3edd1c2ebfc40210019df2d4ac","sources":["infra/desktop/substrate-desktop.sh","infra/soon-testnet/programs/build.sh","infra/soon-testnet/scripts/genesis_accounts.py","infra/soon-testnet/scripts/smoke.py","infra/soon-testnet/scripts/stub_l1.py","infra/soon-testnet/setup.sh","infra/spacetime-control-plane/src/index.ts","infra/spacetime-control-plane/vitest.config.ts","infra/spacetime-live-board/src/index.ts","infra/superset/bootstrap.py","infra/superset/reader-grants.sql","infra/superset/superset_config.py"]} -->
# infra

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provisions and operates supporting infrastructure: a desktop container, a private SOON testnet, two SpacetimeDB modules, and a Superset deployment.

## Interface

- `infra/desktop/substrate-desktop.sh` exposes `up` and `status`; other arguments print usage and exit 2. `up` creates or starts `substrate-desktop`, waits for `1280 800`, and prints its ID and geometry. `status` prints labelled container fields, or an empty-field line when absent.
- `infra/soon-testnet/programs/build.sh` downloads pinned L1 block-info sources, verifies them, builds `l1_block_info.so` offline in Docker, and verifies the output hash. `infra/soon-testnet/setup.sh` creates keys, starts L1 via Compose, installs stubs, creates genesis when missing, then starts the testnet.
- `infra/soon-testnet/scripts/genesis_accounts.py` takes `<​l1-rpc-url> <​l1-info-pda> <​out.yml>`; `infra/soon-testnet/scripts/stub_l1.py` takes an L1 URL and sequencer identity file; `infra/soon-testnet/scripts/smoke.py` takes an RPC URL and optional recipient.
- `infra/spacetime-control-plane/src/index.ts` exports reducers for operators, sessions, dispatches, steering, connector bindings and seam enqueueing, views `operatorDispatches` and `operatorSteeringCommands`, and the `drainSeamRequests` procedure. `infra/spacetime-control-plane/vitest.config.ts` collects only `test/**/*.vitest.ts` with the SpacetimeDB test plugin.
- `infra/spacetime-live-board/src/index.ts` exports `setWriter`, `ping`, `presencePublish`, `presenceClear`, `huddleOpen`, `huddlePost`, `huddleClose` and scheduled `sweepExpired`.
- `infra/superset/bootstrap.py` runs as `main()` to import assets, set the warehouse URI, assign roles and configure embedded dashboards. `infra/superset/reader-grants.sql` creates `superset_reader` and grants `SELECT` on eleven warehouse views. `infra/superset/superset_config.py` defines Superset, guest-token, feature, Celery, row-limit and Talisman settings.

## Contracts

- `infra/desktop/substrate-desktop.sh` requires root. `up` requires at least 10737418240 free bytes on `/`, rejects non-local `DOCKER_HOST`, contexts other than `default` or `desktop-linux`, and any probed endpoint not starting `unix:​//`; probe failure, timeout or empty result exits 1. It requires the image locally, refuses to adopt an existing container without label `org.swcstudio.substrate.role=desktop`, and exits if display geometry is not `1280 800` within the wait. It creates the env file only if absent, with mode 600, and runs `docker run -d --pull never --restart unless-stopped` publishing `127.0.0.1:6081:3000`.
- SOON scripts use `set -euo pipefail` where shell-based. `infra/soon-testnet/setup.sh` preserves existing keys and `data/rollup.json`, but exits if a ledger exists without `rollup.json`, and requires parsed genesis hash and shred version. `infra/soon-testnet/scripts/genesis_accounts.py` packs a 145-byte big-endian L1 block record. `infra/soon-testnet/scripts/smoke.py` exits 1 on airdrop error, transaction error, or no status within 45 seconds. `infra/soon-testnet/scripts/stub_l1.py` exits via `SystemExit` if `anvil_setCode` returns an error.
- In `infra/spacetime-control-plane/src/index.ts`, every reducer and `drainSeamRequests` calls `requireOperator`; `grantOperator`, `revokeOperator`, `setBridgeUrl` and `setBridgeToken` additionally require the owner. Dispatch transitions are restricted by `mustTransition`; illegal transitions, unknown rows, closed sessions, surface mismatch, empty HITL question, empty outcome or reason, invalid steering decisions and unknown seam kinds throw `SenderError`. Seam delivery claims pending or stale dispatched rows, marks superseded or exhausted rows `failed`, retries failures as `pending`, and caps claims at 100.
- In `infra/spacetime-live-board/src/index.ts`, write reducers require the single writer identity; `setWriter` requires the owner and rejects the owner as writer. Strings are capped at 4000 characters, lists at 50 entries, TTL at 86400 seconds. `sweepExpired` rejects non-database senders and deletes expired presence plus messages and huddles past retention.
- `infra/superset/bootstrap.py` exits if a named permission is unknown, overwrites each role's permissions with exactly the computed list, requires each dataset row to exist, and deletes all embedded dashboards when `SUPERSET_EMBED_ORIGIN` is empty. `infra/superset/superset_config.py` reads secrets from environment variables without defaults and sets `ROW_LIMIT` and `SQL_MAX_ROW` to 1000.

## Connections

- `infra/desktop/substrate-desktop.sh` depends on `docker`, `df`, `openssl`, `mktemp`, `timeout` and `xdotool` inside the container. SOON files depend on Docker, pinned Agave, Python and Solana images, a pinned GitHub commit, `curl`, `sha256sum`, Compose, qemu and JSON-RPC endpoints. The Spacetime modules depend on the `spacetimedb` server SDK; the control plane also `fetch`es an owner-configured HTTPS bridge URL. Superset files depend on the Superset app, database session, `roles.json`, asset YAML, `SUPERSET_WAREHOUSE_URI` and warehouse SQL grants.

## Review notes

- Check changes to gates, label and endpoint checks, transition tables, seam retry and supersession logic, writer and owner checks, caps and sweep conditions, pinned hashes or images, role permission lists, granted views, and environment-variable handling. Verify failure paths still exit or throw rather than continuing with partial state.

<!-- openwiki:generated -->

## Files

- `infra/desktop/substrate-desktop.sh`
- `infra/soon-testnet/programs/build.sh`
- `infra/soon-testnet/scripts/genesis_accounts.py`
- `infra/soon-testnet/scripts/smoke.py`
- `infra/soon-testnet/scripts/stub_l1.py`
- `infra/soon-testnet/setup.sh`
- `infra/spacetime-control-plane/src/index.ts`
- `infra/spacetime-control-plane/vitest.config.ts`
- `infra/spacetime-live-board/src/index.ts`
- `infra/superset/bootstrap.py`
- `infra/superset/reader-grants.sql`
- `infra/superset/superset_config.py`

<!-- openwiki:v1 {"module":"infra","sourcesHash":"336771f86f316ff0a487d9c41d6413523dda102ac6ef43ab032bd5c6c349ea92","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["infra/desktop/substrate-desktop.sh","infra/soon-testnet/programs/build.sh","infra/soon-testnet/programs/fetch-memo.sh","infra/soon-testnet/scripts/genesis_accounts.py","infra/soon-testnet/scripts/smoke.py","infra/soon-testnet/scripts/stub_l1.py","infra/soon-testnet/setup.sh","infra/spacetime-live-board/src/index.ts","infra/superset/bootstrap.py","infra/superset/reader-grants.sql","infra/superset/superset_config.py"]} -->
# infra

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides operator-run infrastructure for a desktop container, a private SOON testnet, a SpacetimeDB live board, and a Superset deployment.

## Interface

- `infra/desktop/substrate-desktop.sh` exposes `up` and `status` subcommands; unknown or missing arguments print usage to stderr and exit `2`. Internal functions are `require_root`, `exists`, `inspect`, `geometry`, `ensure_env_file`, `require_local_docker`, `cmd_up`, and `cmd_status`. No caller is shown in the given source.
- `infra/soon-testnet/setup.sh` orchestrates genesis creation and calls `infra/soon-testnet/programs/build.sh`, `infra/soon-testnet/programs/fetch-memo.sh`, `infra/soon-testnet/scripts/stub_l1.py`, and `infra/soon-testnet/scripts/genesis_accounts.py` via Docker helpers `agave`, `in_data`, and `py`.
- `infra/soon-testnet/scripts/genesis_accounts.py` exports constants `L1_BLOCK_INFO_PROGRAM`, `NO_SIG_TX_PAYER`, `SYSTEM_PROGRAM`, plus `l1_block`, `pack_l1_block_info`, and `main`. `infra/soon-testnet/scripts/smoke.py` defines `random_address`, `base58`, `call`, and `main`. `infra/soon-testnet/scripts/stub_l1.py` defines `bytecode` and `main`.
- `infra/spacetime-live-board/src/index.ts` default-exports a SpacetimeDB schema containing `board_owner`, `board_writer`, `agent_presence`, `huddle`, `huddle_message`, and `sweep_timer`. It exports reducers `init`, `setWriter`, `ping`, `presencePublish`, `presenceClear`, `huddleOpen`, `huddlePost`, `huddleClose`, and scheduled `sweepExpired`.
- `infra/superset/bootstrap.py` defines `VIEWER`, `SERVICE`, `grant`, and `main`; it is run as a script. `infra/superset/superset_config.py` defines Superset and Celery settings. `infra/superset/reader-grants.sql` creates role `superset_reader` and grants on named views.

## Contracts

- `infra/desktop/substrate-desktop.sh` requires `EUID` `0`. `cmd_up` requires at least `10737418240` free bytes on `/`, rejects non-`unix:​//` `DOCKER_HOST`, disallowed `DOCKER_CONTEXT`, empty, failed, timed-out, or non-`unix:​//` probed endpoints, and rejects a missing local image. An existing `substrate-desktop` container without label `org.swcstudio.substrate.role=desktop` is refused. `up` waits up to `GEOMETRY_WAIT_S` for `xdotool getdisplaygeometry` to return `1280 800`, bounding each probe by remaining time. `ensure_env_file` returns if the env file exists; otherwise it writes a 32-character generated password through a temporary file, applies mode `600`, and renames it into place. `cmd_status` emits fixed `key=[redacted] lines, with `geometry=unknown` unless running output matches two integers.
- `infra/soon-testnet/programs/build.sh` downloads seven Rust modules at pinned commit `021fde97513129be0295b9105f2766d4d634bc1b`, verifies `l1-block-info.sha256`, builds in a digest-pinned image with `--network none` for the build step, and verifies `l1_block_info.so.part` against `PROGRAM_SHA256` before renaming. `infra/soon-testnet/programs/fetch-memo.sh` exits `0` when `memo.sha256` already verifies; otherwise it downloads, verifies `memo.so.part`, chmods `644`, and renames.
- `infra/soon-testnet/scripts/genesis_accounts.py` packs L1 block fields into 145 big-endian bytes and writes two primordial accounts to YAML. `infra/soon-testnet/scripts/smoke.py` exits nonzero on missing non-executable Memo account, airdrop error, airdrop transaction error, or no landed airdrop within 45 seconds. `infra/soon-testnet/scripts/stub_l1.py` raises `SystemExit` if `anvil_setCode` returns an error.
- `infra/soon-testnet/setup.sh` requires executable `/usr/bin/qemu-x86_64`, reuses existing key files, copies `identity` and `faucet` keys into `data/store/keypair`, and exits if `data/store/ledger` exists without `data/rollup.json`. Genesis creation fails if genesis hash or shred version cannot be parsed.
- `infra/spacetime-live-board/src/index.ts` caps strings at `4000`, lists at `50` capped strings, and TTL at `86400` seconds via `after`. `requireWriter` throws `SenderError('not the board writer')` unless `board_writer` contains the sender. `setWriter` requires the owner, rejects writer equal to sender, deletes prior writer rows, and inserts the new identity. `sweepExpired` requires sender equal to `ctx.databaseIdentity` and deletes expired presence rows and entries older than `RETAIN_MICROS`. `huddlePost` inserts without checking for a matching `huddle` row; `huddleClose` updates only if the row exists.
- `infra/superset/bootstrap.py` raises `SystemExit` when Superset lacks a named permission or view. It assigns each role exactly `VIEWER`, plus `SERVICE` for `substrate_service`, plus `datasource_access` for datasets listed in `roles.json`. With no embed origin it deletes all `EmbeddedDashboard` rows; with one it upserts that origin for every dashboard. `infra/superset/reader-grants.sql` grants only `SELECT` on eleven `substrate_warehouse.wh_v_*` views to `superset_reader`.

## Connections

- `infra/desktop/substrate-desktop.sh` depends on `docker`, `df`, `timeout`, `openssl`, `mktemp`, and the local `linuxserver/webtop:ubuntu-xfce` image.
- SOON scripts depend on Docker, `curl`, GitHub raw content, Solana devnet JSON-RPC, an L1 Ethereum JSON-RPC endpoint, Anvil `anvil_setCode`, `sha256sum`, and Python standard library modules.
- `infra/spacetime-live-board/src/index.ts` depends on `spacetimedb` and `spacetimedb/server`.
- `infra/superset/bootstrap.py` depends on Superset application, database, security manager, dashboard DAOs, and environment variables `SUPERSET_WAREHOUSE_URI` and optionally `SUPERSET_EMBED_ORIGIN`. `infra/superset/superset_config.py` reads `SUPERSET_SECRET_KEY`, `SUPERSET_GUEST_TOKEN_SECRET`, and optionally `SUPERSET_REDIS_URL`, `SUPERSET_EMBED_ORIGIN`, and `SUPERSET_COOKIE_SECURE` from the environment.

## Review notes

- Check that pinned commits, image digests, `PROGRAM_SHA256`, and hash files are updated together, and that `.part` files are verified before rename.
- Check desktop changes against the locality probe, root check, label check, geometry deadline, and generated env-file mode; the script contains test seams `SUBSTRATE_DESKTOP_ENV_FILE`, `SUBSTRATE_DESKTOP_GEOMETRY_WAIT_S`, `SUBSTRATE_DESKTOP_PROBE_TIMEOUT_S`, and `SUBSTRATE_DESKTOP_PROBE_KILL_AFTER_S`.
- Check SpacetimeDB changes for writer-only access on every reducer, owner exclusion in `setWriter`, shared `rowKey` derivation, and the scheduled-only guard in `sweepExpired`.
- Check Superset changes for exact role permission replacement, unknown-permission failure, dataset lookups by warehouse id and table name, and embedded-dashboard deletion when the origin is empty.

<!-- openwiki:generated -->

## Files

- `infra/desktop/substrate-desktop.sh`
- `infra/soon-testnet/programs/build.sh`
- `infra/soon-testnet/programs/fetch-memo.sh`
- `infra/soon-testnet/scripts/genesis_accounts.py`
- `infra/soon-testnet/scripts/smoke.py`
- `infra/soon-testnet/scripts/stub_l1.py`
- `infra/soon-testnet/setup.sh`
- `infra/spacetime-live-board/src/index.ts`
- `infra/superset/bootstrap.py`
- `infra/superset/reader-grants.sql`
- `infra/superset/superset_config.py`

<!-- openwiki:v1 {"module":"infra","sourcesHash":"ebcfe7f2cd89ce95f64dc6f796f386e86b5409b0697b9bf6665e9604069b8d45","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["infra/desktop/substrate-desktop.sh","infra/soon-testnet/programs/build.sh","infra/soon-testnet/scripts/genesis_accounts.py","infra/soon-testnet/scripts/smoke.py","infra/soon-testnet/scripts/stub_l1.py","infra/soon-testnet/setup.sh","infra/spacetime-live-board/src/index.ts","infra/superset/bootstrap.py","infra/superset/reader-grants.sql","infra/superset/superset_config.py"]} -->
# infra

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provisions and configures operator infrastructure for a desktop container, a private SOON testnet, a SpacetimeDB presence board, and a Superset deployment.

## Interface

- `infra/desktop/substrate-desktop.sh` exposes `up` and `status` subcommands; any other or missing argument prints usage to stderr and exits 2.
- `infra/soon-testnet/setup.sh` takes no arguments and invokes `infra/soon-testnet/programs/build.sh`, `infra/soon-testnet/scripts/stub_l1.py`, and `infra/soon-testnet/scripts/genesis_accounts.py` during setup.
- `infra/soon-testnet/scripts/genesis_accounts.py` takes `<​l1-rpc-url> <​l1-info-pda> <​out.yml>`; `infra/soon-testnet/scripts/stub_l1.py` takes `<​l1-rpc-url> <​sequencer-identity.json>`; `infra/soon-testnet/scripts/smoke.py` takes `<​rpc-url> [recipient-pubkey]` and exits with its docstring if the URL is missing.
- `infra/spacetime-live-board/src/index.ts` default-exports a SpacetimeDB schema and reducers `init`, `setWriter`, `ping`, `presencePublish`, `presenceClear`, `huddleOpen`, `huddlePost`, `huddleClose`, and `sweepExpired`.
- `infra/superset/bootstrap.py` runs `main()` via `sys.exit(main())` under `__main__`; `infra/superset/superset_config.py` defines module-level Superset settings; `infra/superset/reader-grants.sql` is SQL with no caller shown in the given sources.

## Contracts

- `infra/desktop/substrate-desktop.sh` requires root, at least `10737418240` free bytes on `/`, a provably local `unix:​//` Docker endpoint, and a locally present image; each failure calls `die`, exiting 1. An existing container without label `org.swcstudio.substrate.role=desktop` is refused. `up` waits until `xdotool getdisplaygeometry` returns exactly `1280 800`, bounded by `GEOMETRY_WAIT_S`.
- `infra/soon-testnet/programs/build.sh` verifies downloaded sources with `sha256sum --check --strict` and the built `l1_block_info.so.part` against `PROGRAM_SHA256` before renaming it into place.
- `infra/soon-testnet/scripts/genesis_accounts.py` packs L1 block data into a fixed 145-byte big-endian layout and writes two primordial accounts with fixed balances; `infra/soon-testnet/scripts/smoke.py` exits 1 if the airdrop returns an error, the transaction errors, or no status appears within 45 seconds.
- In `infra/spacetime-live-board/src/index.ts`, write reducers call `requireWriter`, which throws `SenderError` unless `ctx.sender` is in `board_writer`. `setWriter` requires the `board_owner` sender, rejects the owner as writer, and deletes prior writer rows. Strings are capped at 4000 characters, lists at 50 entries, and requested TTLs at 86400 seconds via `after`. `sweepExpired` rejects any sender other than `ctx.databaseIdentity`.
- `infra/superset/bootstrap.py` raises `SystemExit` when `find_permission_view_menu` returns `None`, and assigns `role.permissions = wanted`, replacing the role's existing permission list. `infra/superset/reader-grants.sql` grants only `SELECT` on eleven named `substrate_warehouse.wh_v_*` views to role `superset_reader`.
- `infra/superset/superset_config.py` reads `SUPERSET_SECRET_KEY` and `SUPERSET_GUEST_TOKEN_SECRET` with `os.environ[...]` and no default.

## Connections

- `infra/desktop/substrate-desktop.sh` depends on `docker`, `df`, `openssl`, `mktemp`, `xdotool` inside the container, and env file `/etc/substrate/substrate-desktop.env` unless `SUBSTRATE_DESKTOP_ENV_FILE` overrides it.
- The SOON files depend on Docker, `curl` access to `raw.githubusercontent.com/soonlabs/kona-soon`, `solana-genesis`/`solana-keygen` in the pinned Agave image, `qemu-x86_64` at `/usr/bin/qemu-x86_64`, and JSON-RPC endpoints reached with `urllib.request`.
- `infra/spacetime-live-board/src/index.ts` depends on `spacetimedb` and `spacetimedb/server`.
- `infra/superset/bootstrap.py` depends on `superset.app.create_app`, environment variable `SUPERSET_WAREHOUSE_URI`, `assets` beside the script, and `roles.json`; `infra/superset/superset_config.py` optionally imports `celery.schedules.crontab` only when `SUPERSET_REDIS_URL` is non-empty.

## Review notes

- Check that pinned values stay synchronized: `COMMIT`, image digests, `PROGRAM_SHA256`, and `l1-block-info.sha256` in the SOON files, plus the 145-byte field order in `pack_l1_block_info` against the program layout it mirrors.
- For `infra/desktop/substrate-desktop.sh`, check any change to the publish address `127.0.0.1:6081:3000`, volume `substrate-desktop-config:/config`, restart policy, label check, or the locality probe before the first Docker call.
- For `infra/spacetime-live-board/src/index.ts`, check that new reducers enforce `requireWriter` or the owner/schedule checks, reuse `rowKey` for key agreement, and apply `cap`/`capList`.
- For the Superset files, check that new permissions go through `grant`, that `roles.json` dataset names match tables in the warehouse, and that `infra/superset/reader-grants.sql` view names match those datasets.

<!-- openwiki:generated -->

## Files

- `infra/desktop/substrate-desktop.sh`
- `infra/soon-testnet/programs/build.sh`
- `infra/soon-testnet/scripts/genesis_accounts.py`
- `infra/soon-testnet/scripts/smoke.py`
- `infra/soon-testnet/scripts/stub_l1.py`
- `infra/soon-testnet/setup.sh`
- `infra/spacetime-live-board/src/index.ts`
- `infra/superset/bootstrap.py`
- `infra/superset/reader-grants.sql`
- `infra/superset/superset_config.py`

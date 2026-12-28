<!-- openwiki:v1 {"module":"infra","sourcesHash":"ebcfe7f2cd89ce95f64dc6f796f386e86b5409b0697b9bf6665e9604069b8d45","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["infra/desktop/substrate-desktop.sh","infra/soon-testnet/programs/build.sh","infra/soon-testnet/scripts/genesis_accounts.py","infra/soon-testnet/scripts/smoke.py","infra/soon-testnet/scripts/stub_l1.py","infra/soon-testnet/setup.sh","infra/spacetime-live-board/src/index.ts","infra/superset/bootstrap.py","infra/superset/reader-grants.sql","infra/superset/superset_config.py"]} -->
# infra

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides operator-run provisioning and configuration for a desktop container, a private SOON testnet, a SpacetimeDB presence board, and a Superset deployment.

## Interface

- `infra/desktop/substrate-desktop.sh` exposes `up` and `status`; any other argument prints usage to stderr and exits 2. `up` prints an `up id=... geometry=1280x800` line, while `status` prints `key=[redacted] container-state lines.
- `infra/soon-testnet/programs/build.sh` takes no arguments and produces `l1_block_info.so` beside itself. `infra/soon-testnet/setup.sh` also takes no arguments and drives key generation, genesis creation, and `docker compose up`.
- `infra/soon-testnet/scripts/genesis_accounts.py` is run as `genesis_accounts.py <​l1-rpc-url> <​l1-info-pda> <​out.yml>`; `infra/soon-testnet/scripts/smoke.py` as `smoke.py <​rpc-url> [recipient-pubkey]`; `infra/soon-testnet/scripts/stub_l1.py` as `stub_l1.py <​l1-rpc-url> <​sequencer-identity.json>`.
- `infra/spacetime-live-board/src/index.ts` default-exports the SpacetimeDB schema and exports reducers `setWriter`, `ping`, `presencePublish`, `presenceClear`, `huddleOpen`, `huddlePost`, `huddleClose`, and scheduled `sweepExpired`, plus an `init` hook.
- `infra/superset/bootstrap.py` runs `main()` under `__main__`; `infra/superset/superset_config.py` is configuration consumed at Superset import; `infra/superset/reader-grants.sql` is standalone DDL defining role `superset_reader` and its grants.

## Contracts

- `infra/desktop/substrate-desktop.sh` requires root, at least `10737418240` free bytes on `/`, a proven local `unix:​//` Docker endpoint, and a locally present image, dying on stderr otherwise. It rejects a pre-existing container without label `org.swcstudio.substrate.role=desktop`, generates a 32-character password only when the env file is absent, and waits up to `GEOMETRY_WAIT_S` seconds for geometry exactly `1280 800`.
- `infra/soon-testnet/programs/build.sh` pins a source commit, builder image digest, and expected program SHA-256, verifies downloaded sources with `sha256sum --check --strict`, fetches dependencies before an offline `--network none` build, and verifies the resulting `.so` before renaming it into place.
- `infra/soon-testnet/setup.sh` exits if `/usr/bin/qemu-x86_64` is missing, if a key cannot be created, if a ledger exists without `rollup.json`, or if genesis output lacks a hash or shred version. Existing keys and genesis are reused.
- `infra/soon-testnet/scripts/genesis_accounts.py` packs L1 block fields into a fixed big-endian byte layout and writes two primordial accounts with fixed balances and owners. `infra/soon-testnet/scripts/smoke.py` exits 1 on airdrop error, a landed transaction with `err` set, or no status within 45 seconds. `infra/soon-testnet/scripts/stub_l1.py` raises `SystemExit` if `anvil_setCode` returns an error for either installed address.
- `infra/spacetime-live-board/src/index.ts` truncates strings to `TEXT_MAX` 4000, lists to `LIST_MAX` 50, and TTLs to at most `TTL_MAX_S` 86400 seconds via `after`. Non-writer senders get `SenderError('not the board writer')`; `setWriter` is owner-only, rejects the owner as writer, and replaces all prior writer rows. `sweepExpired` rejects senders other than the database identity and deletes expired presence plus messages and huddles past 24-hour retention.
- `infra/superset/bootstrap.py` raises `SystemExit` for an unknown permission or view, replaces each role's permissions with exactly the computed list, and deletes all embedded-dashboard rows when `SUPERSET_EMBED_ORIGIN` is empty. `infra/superset/superset_config.py` reads `SUPERSET_SECRET_KEY` and `SUPERSET_GUEST_TOKEN_SECRET` with no default, disables registration, sets `PUBLIC_ROLE_LIKE = None`, and caps rows at 1000. `infra/superset/reader-grants.sql` grants only `SELECT` on eleven named views.

## Connections

- Shell entry points depend on `docker`, `docker compose`, `df`, `openssl`, `curl`, `sha256sum`, and container images pinned by digest in `infra/soon-testnet/setup.sh` and `infra/soon-testnet/programs/build.sh`.
- The Python scripts use only the standard library (`urllib.request`, `json`, `base64`) against L1/L2 JSON-RPC endpoints. `infra/superset/bootstrap.py` imports Superset internals including `create_app`, DAOs, and SQLAlchemy models, and reads `roles.json` and `assets` beside itself.
- `infra/spacetime-live-board/src/index.ts` depends on `spacetimedb` and `spacetimedb/server`; `infra/superset/superset_config.py` imports `celery.schedules.crontab` only when `SUPERSET_REDIS_URL` is set.

## Review notes

- Check that changed pins in `infra/soon-testnet/programs/build.sh` update commit, image digest, source checksums, and `PROGRAM_SHA256` together, and that the two-stage network isolation is preserved.
- Check desktop changes against the label, publish address `127.0.0.1:6081:3000`, volume, and env-file seams, and confirm `status` field names stay stable for parsers.
- Check any new table or reducer in `infra/spacetime-live-board/src/index.ts` for `requireWriter`, capping via `cap`/`capList`/`rowKey`, and sweep coverage; check TTL or retention changes against `RETAIN_MICROS` and the 30-second sweep interval.
- Keep `infra/superset/reader-grants.sql`, the dataset names expected by `infra/superset/bootstrap.py`, and `VIEWER`/`SERVICE` permission lists in sync, and verify behaviour with `SUPERSET_EMBED_ORIGIN` both set and unset.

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

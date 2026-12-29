<!-- openwiki:v1 {"module":"infra","sourcesHash":"481a3bc267702fd21a6c702ba8f049647994c54e1cf8071cc63f2ed95888c51b","sourceSha":"2e168771ed03f36187a080ff64730a5858cc56e0","sources":["infra/desktop/substrate-desktop.sh","infra/soon-testnet/programs/build.sh","infra/soon-testnet/programs/fetch-memo.sh","infra/soon-testnet/scripts/genesis_accounts.py","infra/soon-testnet/scripts/smoke.py","infra/soon-testnet/scripts/stub_l1.py","infra/soon-testnet/setup.sh","infra/spacetime-live-board/src/index.ts","infra/spacetime-live-board/vitest.config.ts","infra/superset/bootstrap.py","infra/superset/reader-grants.sql","infra/superset/superset_config.py"]} -->
# infra

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides operator-run infrastructure for a desktop container, a SOON testnet, a SpacetimeDB live board, and a Superset deployment.

## Interface

- `infra/desktop/substrate-desktop.sh` exposes `up` and `status`; any other argument prints usage to stderr and exits 2. `up` prints `up id=<​id> geometry=1280x800`; `status` prints `key=[redacted] lines for existence, running state, restart policy, ports, geometry, image, label role, privilege, mounts, Docker-socket mounting, and id.
- `infra/soon-testnet/setup.sh` calls `infra/soon-testnet/programs/build.sh`, `infra/soon-testnet/programs/fetch-memo.sh`, `infra/soon-testnet/scripts/stub_l1.py`, and `infra/soon-testnet/scripts/genesis_accounts.py`. `infra/soon-testnet/scripts/smoke.py` is invoked as `smoke.py <​rpc-url> [recipient-pubkey]`.
- `infra/spacetime-live-board/src/index.ts` exports `init`, `setWriter`, `ping`, `presencePublish`, `presenceClear`, `huddleOpen`, `huddleHold`, `huddlePost`, `huddleClose`, and `sweepExpired`, plus the default schema containing `board_owner`, `board_writer`, `agent_presence`, `huddle`, `huddle_message`, and `sweep_timer`.
- `infra/superset/bootstrap.py` runs `main()` as `__main__`; `infra/superset/superset_config.py` is a settings module; `infra/superset/reader-grants.sql` creates role `superset_reader` and grants `SELECT` on 11 named warehouse views to it.

## Contracts

- `infra/desktop/substrate-desktop.sh` requires EUID 0, at least `10737418240` free bytes on `/`, a local `unix:​//` Docker endpoint proven by a bounded `docker context inspect` probe, and a locally present `linuxserver/webtop:ubuntu-xfce` image; it creates `substrate-desktop` with `--pull never`, loopback-only `127.0.0.1:6081:3000`, one named volume, and role label `org.swcstudio.substrate.role=desktop`, then waits up to the configured timeout for geometry exactly `1280 800`. An existing container without that label value is rejected.
- `infra/soon-testnet/programs/build.sh` pins a commit, image digest, and program SHA-256, verifies downloaded sources against `l1-block-info.sha256`, fetches dependencies and builds offline in separate containers, and replaces `l1_block_info.so` only after its hash check passes. `infra/soon-testnet/programs/fetch-memo.sh` exits 0 when `memo.sha256` already verifies and otherwise replaces each `.so` only after its sliced account data hash-checks.
- `infra/soon-testnet/setup.sh` exits 1 when `/usr/bin/qemu-x86_64` is missing, when a key still cannot be created, or when a ledger exists without `rollup.json`; genesis creation is skipped when `rollup.json` already exists.
- `infra/spacetime-live-board/src/index.ts` caps strings at 4000 characters, lists at 50 capped entries, and requested TTLs at 86400 seconds. Write reducers call `requireWriter`; `setWriter` requires the recorded owner and rejects the owner as writer; `sweepExpired` requires the database identity as sender.
- `infra/superset/bootstrap.py` raises `SystemExit` for a permission Superset does not define and assigns each role exactly `role.permissions = wanted`; with no embed origin it deletes all `EmbeddedDashboard` rows. `infra/superset/superset_config.py` reads `SUPERSET_SECRET_KEY` and `SUPERSET_GUEST_TOKEN_SECRET` from the environment with no default and sets `ROW_LIMIT` and `SQL_MAX_ROW` to 1000.

## Connections

- `infra/desktop/substrate-desktop.sh` depends on Docker, `df`, `openssl`, `mktemp`, `timeout`, and `xdotool` inside the container.
- `infra/soon-testnet/setup.sh` depends on Docker Compose services addressed as `l1`, pinned Agave and Python images, `qemu-x86_64`, and files under its own `data`, `programs`, and `scripts` directories; `infra/soon-testnet/scripts/genesis_accounts.py` calls an Ethereum JSON-RPC `eth_getBlockByNumber`, and `infra/soon-testnet/scripts/stub_l1.py` calls `anvil_setCode`.
- `infra/spacetime-live-board/vitest.config.ts` depends on Vitest and SpacetimeDB's `spacetimedbModuleTestPlugin`, collecting only `test/**/*.vitest.ts`.
- `infra/superset/bootstrap.py` depends on the Superset app, database session, security manager, dashboard DAOs, an assets directory beside it, and the `SUPERSET_WAREHOUSE_URI` environment variable.

## Review notes

- Check changes to pinned commits, image digests, and SHA-256 values in the SOON programs together with their checked hash files.
- Check the desktop locality probe, disk gate, label refusal, env-file permissions, and geometry deadline whenever `infra/desktop/substrate-desktop.sh` changes.
- Check writer/owner checks, key construction, caps, TTL clamping, and sweep retention together in `infra/spacetime-live-board/src/index.ts`.
- Keep `infra/superset/reader-grants.sql`, the roles file read by `infra/superset/bootstrap.py`, and the warehouse URI handling consistent; the contents of those referenced role and asset files were not shown here.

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
- `infra/spacetime-live-board/vitest.config.ts`
- `infra/superset/bootstrap.py`
- `infra/superset/reader-grants.sql`
- `infra/superset/superset_config.py`

<!-- openwiki:v1 {"module":"infra","sourcesHash":"50ba9e1b37daf7fcc033f6246c9170b83ff048f6cd051a871c056305069dce2f","sourceSha":"6503ecdd88a991ddaba7df0c434dcaee0e32dcd9","sources":["infra/desktop/substrate-desktop.sh","infra/soon-testnet/programs/build.sh","infra/soon-testnet/programs/fetch-memo.sh","infra/soon-testnet/scripts/genesis_accounts.py","infra/soon-testnet/scripts/smoke.py","infra/soon-testnet/scripts/stub_l1.py","infra/soon-testnet/setup.sh","infra/spacetime-live-board/src/index.ts","infra/spacetime-live-board/vitest.config.ts","infra/superset/bootstrap.py","infra/superset/reader-grants.sql","infra/superset/superset_config.py"]} -->
# infra

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provisions isolated desktop and testnet environments, maintains a short-lived presence board, and configures a read-only analytics front end.

## Interface

- `infra/desktop/substrate-desktop.sh` exposes `up` and `status` subcommands; any other argument prints usage to stderr and exits 2. No caller is shown in the given source.
- `infra/soon-testnet/setup.sh` is a shell entry point that calls `infra/soon-testnet/programs/build.sh`, `infra/soon-testnet/programs/fetch-memo.sh`, `infra/soon-testnet/scripts/stub_l1.py`, and `infra/soon-testnet/scripts/genesis_accounts.py`.
- `infra/soon-testnet/programs/build.sh` downloads pinned Rust sources, verifies them, builds `l1_block_info.so`, and verifies its SHA-256. `infra/soon-testnet/programs/fetch-memo.sh` writes `memo.so` and `memo4.so` after hash verification, exiting early when `memo.sha256` already passes.
- `infra/soon-testnet/scripts/genesis_accounts.py` exports `l1_block`, `pack_l1_block_info`, and `main`; `infra/soon-testnet/scripts/smoke.py` defines `random_address`, `base58`, `call`, and `main`; `infra/soon-testnet/scripts/stub_l1.py` defines `bytecode` and `main`.
- `infra/spacetime-live-board/src/index.ts` exports a default SpacetimeDB schema and reducers `init`, `setWriter`, `ping`, `presencePublish`, `presenceClear`, `huddleOpen`, `huddleHold`, `huddlePost`, `huddleClose`, and `sweepExpired`.
- `infra/superset/bootstrap.py` defines `grant`, `prune`, and `main`, invoked through its `__main__` guard. `infra/superset/superset_config.py` assigns module-level Superset settings. `infra/superset/reader-grants.sql` contains role and grant statements with no programmatic caller shown.

## Contracts

- `infra/desktop/substrate-desktop.sh` requires root, at least `10737418240` free bytes on `/`, a proven local `unix:​//` Docker endpoint, and a locally present image; it refuses a pre-existing container without label `org.swcstudio.substrate.role=desktop`. `up` waits up to `GEOMETRY_WAIT_S` seconds for geometry exactly `1280 800`, creating the environment file only if absent with a 32-character generated password and mode `600`. `status` emits `key=[redacted] lines, including `exists=false` fields when the container is absent.
- `infra/soon-testnet/programs/build.sh` verifies downloaded sources and the built program against in-script hashes, fetches dependencies before an offline `--network none` build, and replaces outputs only via `.part` files after checks pass. `infra/soon-testnet/programs/fetch-memo.sh` strips 0 bytes for `memo.so` and 45 bytes for the second account before hash verification.
- `infra/soon-testnet/scripts/genesis_accounts.py` packs L1 block fields big-endian into 145 bytes and writes two primordial accounts. `infra/soon-testnet/scripts/smoke.py` exits non-zero when the Memo account is missing or non-executable, when airdrop returns an error or transaction error, or when the airdrop is unseen after 45 seconds. `infra/soon-testnet/scripts/stub_l1.py` raises `SystemExit` on an `anvil_setCode` error response.
- `infra/soon-testnet/setup.sh` reuses existing keys and an existing `rollup.json`, and exits if `data/store/ledger` exists without `rollup.json` or if genesis output lacks a hash or shred version.
- `infra/spacetime-live-board/src/index.ts` caps strings at 4000 characters, lists at 50 entries, and TTL at 86400 seconds. Write reducers require the sender to exist in `board_writer`; `setWriter` requires the owner, rejects the owner as writer, and replaces prior writer rows. `huddleHold` only changes rows whose normalized state is `active`; `sweepExpired` requires the database identity and deletes expired presence and rows past 24-hour retention.
- `infra/superset/bootstrap.py` raises `SystemExit` for an undefined permission in `grant`, skips databases whose URI environment variable is empty, prunes their datasets, dependent charts, and empty dashboard structure from a scratch asset copy, then assigns each role exactly the computed permission list. It deletes embedded-dashboard rows unless the slug is in `EMBEDDABLE` and `SUPERSET_EMBED_ORIGIN` is set. `infra/superset/reader-grants.sql` grants `SELECT` on eleven named warehouse views to role `superset_reader`.

## Connections

- `infra/desktop/substrate-desktop.sh` depends on Docker, `df`, `openssl`, `timeout`, and `xdotool` inside the container, publishing `127.0.0.1:6081:3000` and mounting volume `substrate-desktop-config` at `/config`.
- `infra/soon-testnet/setup.sh` depends on pinned Agave and Python images, QEMU at `/usr/bin/qemu-x86_64`, Docker Compose services including `l1`, and the internal network `soon-testnet_internal`.
- `infra/soon-testnet/programs/build.sh` fetches from `raw.githubusercontent.com` at a pinned commit and builds in a pinned Solana image. `infra/soon-testnet/programs/fetch-memo.sh` queries `api.devnet.solana.com`. The Python scripts use JSON-RPC over HTTP.
- `infra/spacetime-live-board/src/index.ts` depends on `spacetimedb` and `spacetimedb/server`; `infra/spacetime-live-board/vitest.config.ts` uses Vitest with the SpacetimeDB module-test plugin and includes only `test/**/*.vitest.ts`.
- `infra/superset/bootstrap.py` depends on Superset's app, security manager, database models, YAML assets, and `roles.json`. `infra/superset/superset_config.py` reads secrets and origins from the environment, uses SQLite at `/app/superset_home/superset.db`, and configures Celery only when `SUPERSET_REDIS_URL` is non-empty.

## Review notes

- Check pinned image digests, commit, and SHA-256 values together in the SOON files, and confirm any new primordial account, program ID, or memo offset is reflected in both generation and smoke checks.
- Check changes to desktop label, publish binding, environment-file path, disk threshold, locality probe timeouts, and geometry polling for refusal before any Docker mutation.
- Check SpacetimeDB reducer authorization, row-key construction, cap/TTL arithmetic, state normalization, and iterator collection before deletion in `sweepExpired`.
- Check Superset role changes against `infra/superset/reader-grants.sql`, undefined-permission behaviour across versions, skipped-database pruning, embedded slug membership, CSP `frame-ancestors`, cookie security, and row limits.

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

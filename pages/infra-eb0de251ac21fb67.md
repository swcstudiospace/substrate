<!-- openwiki:v1 {"module":"infra","sourcesHash":"85d87c59b2afa451b74dc57108f106be7cdcf74f678ef943ef5455b4003eef08","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["infra/desktop/substrate-desktop.sh","infra/soon-testnet/programs/build.sh","infra/soon-testnet/programs/fetch-memo.sh","infra/soon-testnet/scripts/genesis_accounts.py","infra/soon-testnet/scripts/smoke.py","infra/soon-testnet/scripts/stub_l1.py","infra/soon-testnet/setup.sh","infra/spacetime-live-board/src/index.ts","infra/spacetime-live-board/vitest.config.ts","infra/superset/bootstrap.py","infra/superset/reader-grants.sql","infra/superset/superset_config.py"]} -->
# infra

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

Infrastructure provisions and configures auxiliary services — a desktop container, a SOON testnet, a SpacetimeDB live board, and a Superset warehouse twin — through operator-run scripts and service configuration.

## Interface

- `infra/desktop/substrate-desktop.sh` exposes `up` and `status` (other arguments print usage and exit 2). `up` creates or starts the `substrate-desktop` container and waits for `1280 800` geometry; `status` prints `key=[redacted] lines describing existence, running state, restart policy, ports, geometry, image, label, privilege, mounts, Docker-socket mounting, and ID. Operators may override test seams `SUBSTRATE_DESKTOP_ENV_FILE`, `SUBSTRATE_DESKTOP_GEOMETRY_WAIT_S`, `SUBSTRATE_DESKTOP_PROBE_TIMEOUT_S`, and `SUBSTRATE_DESKTOP_PROBE_KILL_AFTER_S`.
- `infra/soon-testnet/setup.sh` takes no arguments and orchestrates key generation, L1 startup, genesis creation, and `docker compose up -d --wait`. It invokes `infra/soon-testnet/programs/build.sh`, `infra/soon-testnet/programs/fetch-memo.sh`, `infra/soon-testnet/scripts/stub_l1.py`, and `infra/soon-testnet/scripts/genesis_accounts.py`.
- `infra/soon-testnet/scripts/genesis_accounts.py` takes `<​l1-rpc-url> <​l1-info-pda> <​out.yml>`; `infra/soon-testnet/scripts/smoke.py` takes `<​rpc-url> [recipient-pubkey]`; `infra/soon-testnet/scripts/stub_l1.py` takes `<​l1-rpc-url> <​sequencer-identity.json>`.
- `infra/spacetime-live-board/src/index.ts` exports the default schema and reducers `init`, `setWriter`, `ping`, `presencePublish`, `presenceClear`, `huddleOpen`, `huddleHold`, `huddlePost`, `huddleClose`, and scheduled `sweepExpired`. `infra/spacetime-live-board/vitest.config.ts` registers SpacetimeDB's Vitest plugin and includes only `test/**/*.vitest.ts`.
- `infra/superset/bootstrap.py` runs as a script to import assets, configure the warehouse database, and assign roles; `infra/superset/superset_config.py` supplies Superset settings from environment variables; `infra/superset/reader-grants.sql` is operator-run SQL creating the `superset_reader` role and granting `SELECT` on eleven named views.

## Contracts

- `infra/desktop/substrate-desktop.sh` requires root, at least `10737418240` free bytes on `/`, a local image (it never pulls), and a proven `unix:​//` Docker endpoint; non-local `DOCKER_HOST`, context, or probed endpoint, failed probes, and missing images abort before creation. An existing container lacking label `org.swcstudio.substrate.role=desktop` is refused. The env file is created once with `umask 077`, mode `600`, and a generated 32-character password. `up` dies if geometry is not `1280 800` within the wait window.
- `infra/soon-testnet/programs/build.sh` pins a commit, build-image digest, and program SHA-256, verifies downloaded sources and the built `.so`, and builds offline after a separate fetch step. `infra/soon-testnet/programs/fetch-memo.sh` exits early when `memo.sha256` already verifies and otherwise verifies the downloaded program before replacing `memo.so`. `infra/soon-testnet/setup.sh` preserves existing keys and ledger, and aborts if a ledger exists without `rollup.json`.
- `infra/soon-testnet/scripts/genesis_accounts.py` packs L1 block data into a fixed big-endian byte layout and writes two primordial accounts. `infra/soon-testnet/scripts/smoke.py` exits non-zero when the Memo program is missing, an airdrop errors, lands with an error, or is unseen within 45 seconds. `infra/soon-testnet/scripts/stub_l1.py` raises `SystemExit` on an `anvil_setCode` error.
- `infra/spacetime-live-board/src/index.ts` caps strings at 4000 characters, lists at 50 entries, and TTL at 86400 seconds. Write reducers require the single registered writer identity; `setWriter` requires the owner and rejects making the owner the writer; `sweepExpired` requires the database identity. `huddleHold` only moves `active` huddles to `held`; `huddleClose` sets `landed`; the sweep deletes expired presence and data older than 24 hours past posting or deadline, and normalizes legacy `open`/`closed` states.
- `infra/superset/bootstrap.py` raises `SystemExit` for an unknown Superset permission and replaces each role's permissions with exactly the computed list. With no `SUPERSET_EMBED_ORIGIN`, it deletes all embedded-dashboard rows. `infra/superset/superset_config.py` disables registration, sets no public role, limits rows to 1000, and restricts framing through CSP `frame-ancestors`.

## Connections

- `infra/desktop/substrate-desktop.sh` depends on Docker, `df`, `openssl`, `mktemp`, and `xdotool` inside the container.
- SOON scripts depend on Docker Compose, pinned Agave and Python images, `curl`, GitHub raw content, Solana devnet RPC, an L1 JSON-RPC endpoint, and Anvil's `anvil_setCode`.
- `infra/spacetime-live-board/src/index.ts` depends on `spacetimedb` and `spacetimedb/server`.
- Superset files depend on Superset's app, security manager, DAOs and models, optionally Celery/Redis when `SUPERSET_REDIS_URL` is set, and the warehouse named by `SUPERSET_WAREHOUSE_URI`.

## Review notes

- Check desktop changes against the locality gate ordering, label refusal, loopback-only publish `127.0.0.1:6081:3000`, credential-file permissions, and bounded probe/geometry timeouts.
- Check SOON changes for updated pins and hashes together, genesis-account byte layout and balances, and any relaxation of `--network none`, `--cap-drop ALL`, or `no-new-privileges`.
- Check live-board changes for writer/owner authorization, key derivation agreement across publish/clear/hold/close, caps, TTL and retention arithmetic, and state transitions.
- Check Superset changes for alignment among `roles.json` datasets, `infra/superset/reader-grants.sql` views, and `VIEWER`/`SERVICE` permissions, plus secret handling, CSP origins, and Redis-conditional Celery configuration.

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

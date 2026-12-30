<!-- openwiki:v1 {"module":"infra","sourcesHash":"919b07a0f1ca4533b5f401b342e2023cbc411cefeecf6a900cdbc3e590572aec","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["infra/desktop/substrate-desktop.sh","infra/soon-testnet/programs/build.sh","infra/soon-testnet/programs/fetch-memo.sh","infra/soon-testnet/scripts/genesis_accounts.py","infra/soon-testnet/scripts/smoke.py","infra/soon-testnet/scripts/stub_l1.py","infra/soon-testnet/setup.sh","infra/spacetime-live-board/src/index.ts","infra/spacetime-live-board/vitest.config.ts","infra/superset/bootstrap.py","infra/superset/reader-grants.sql","infra/superset/superset_config.py"]} -->
# infra

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides operator-run infrastructure for a local desktop container, a SOON testnet genesis, a SpacetimeDB live board, and a Superset reporting instance.

## Interface

- `infra/desktop/substrate-desktop.sh` accepts `up` or `status` (other input prints usage and exits 2), using constants `NAME`, `IMAGE`, `VOLUME`, `PUBLISH`, and environment seams `SUBSTRATE_DESKTOP_ENV_FILE`, `SUBSTRATE_DESKTOP_GEOMETRY_WAIT_S`, `SUBSTRATE_DESKTOP_PROBE_TIMEOUT_S`, and `SUBSTRATE_DESKTOP_PROBE_KILL_AFTER_S`.
- `infra/soon-testnet/setup.sh` orchestrates `infra/soon-testnet/programs/build.sh`, `infra/soon-testnet/programs/fetch-memo.sh`, `infra/soon-testnet/scripts/stub_l1.py`, and `infra/soon-testnet/scripts/genesis_accounts.py`. `infra/soon-testnet/scripts/genesis_accounts.py` takes `<​l1-rpc-url> <​l1-info-pda> <​out.yml>`, `infra/soon-testnet/scripts/stub_l1.py` takes `<​l1-rpc-url> <​sequencer-identity.json>`, and `infra/soon-testnet/scripts/smoke.py` takes `<​rpc-url> [recipient-pubkey]`.
- `infra/spacetime-live-board/src/index.ts` exports the default schema and reducers `init`, `setWriter`, `ping`, `presencePublish`, `presenceClear`, `huddleOpen`, `huddleHold`, `huddlePost`, `huddleClose`, and `sweepExpired`. `infra/spacetime-live-board/vitest.config.ts` collects only `test/**/*.vitest.ts`.
- `infra/superset/bootstrap.py` exposes `grant`, `prune`, `main`, and mappings `DATABASES`, `EMBEDDABLE`, and `TELEMETRY_ROLE`; it runs as `__main__`. `infra/superset/superset_config.py` supplies module-level Superset settings. `infra/superset/reader-grants.sql` contains role and `GRANT SELECT` statements for an operator to execute.

## Contracts

- `infra/desktop/substrate-desktop.sh` requires root, at least `10737418240` free bytes on `/`, a proven local `unix:​//` Docker endpoint, and a locally present image; it rejects non-local `DOCKER_HOST`, context, or endpoint before Docker work, rejects an existing same-named container without its role label, generates a 32-character password file with `0600` permissions only if absent, and waits for geometry exactly `1280 800`. `status` always emits `key=[redacted] lines, including a single-line absent-container record.
- `infra/soon-testnet/programs/build.sh` verifies downloaded sources and the built program against pinned hashes, fetches dependencies before an offline build, and only replaces outputs after successful verification. `infra/soon-testnet/programs/fetch-memo.sh` similarly verifies fetched account data against `memo.sha256` and is a no-op when verification already passes. `infra/soon-testnet/setup.sh` aborts without QEMU, when a ledger exists without `rollup.json`, or when genesis output lacks a hash or shred version.
- `infra/spacetime-live-board/src/index.ts` gates all write reducers with `requireWriter`, allows only the recorded owner to run `setWriter` and never as writer, caps strings at `4000`, lists at `50`, and TTL at `86400` seconds, maps legacy states `open` to `active` and `closed` to `landed`, lets `huddleHold` change only `active` rows, and lets `sweepExpired` run only for the database identity.
- `infra/superset/bootstrap.py` removes skipped databases and dependent datasets, charts, and empty dashboard rows from a scratch asset copy; `grant` exits if Superset does not define a required permission, assigns each role exactly the computed permission list, and upserts embedded dashboards only for slugs in `EMBEDDABLE` when an origin is set, otherwise deleting embedding records. `infra/superset/superset_config.py` reads `SUPERSET_SECRET_KEY` and `SUPERSET_GUEST_TOKEN_SECRET` directly from the environment and sets row limits of `1000`.

## Connections

- `infra/desktop/substrate-desktop.sh` depends on Docker, `df`, `timeout`, `openssl`, and `xdotool` inside container `substrate-desktop`.
- SOON files depend on Docker, `curl`, `sha256sum`, Solana JSON-RPC endpoints, an L1 JSON-RPC URL, and Python standard-library modules in `infra/soon-testnet/scripts/genesis_accounts.py`, `infra/soon-testnet/scripts/stub_l1.py`, and `infra/soon-testnet/scripts/smoke.py`.
- `infra/spacetime-live-board/src/index.ts` depends on `spacetimedb` and `spacetimedb/server`; its test config depends on `vitest` and SpacetimeDB test utilities.
- `infra/superset/bootstrap.py` depends on `yaml`, Superset application, database, security, dashboard, and example-loading APIs. `infra/superset/superset_config.py` optionally imports Celery scheduling when `SUPERSET_REDIS_URL` is set.

## Review notes

- Check changes to Docker locality probing, label checks, publish address, environment-file handling, pinned image/source/program hashes, genesis account packing, and reducer authorization.
- Check that cap, TTL, retention, state-mapping, and sweep changes apply consistently to inserts, updates, and deletes in `infra/spacetime-live-board/src/index.ts`.
- Check that `DATABASES`, `EMBEDDABLE`, `TELEMETRY_ROLE`, role permission lists in `infra/superset/bootstrap.py`, and view names in `infra/superset/reader-grants.sql` remain aligned, and that new environment variables in `infra/superset/superset_config.py` have intentional absence behaviour.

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

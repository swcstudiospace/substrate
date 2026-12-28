<!-- openwiki:v1 {"module":"infra/vps/embed-standby (1/2)","sourcesHash":"8fdfa26848e3f88877e8f5014651d1b43cb96fe430da6b65a4d5c5f8e023619d","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["infra/vps/embed-standby/bridge_lifecycle.py","infra/vps/embed-standby/bridge_store.py","infra/vps/embed-standby/install-bridge-macos.sh","infra/vps/embed-standby/parity.py","infra/vps/embed-standby/standby.py","infra/vps/embed-standby/swap-drill.sh"]} -->
# infra/vps/embed-standby (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides a cold standby embedding server compatible with the primary TEI endpoints, plus an optional durable bridge that forwards dispatches over a greeted WebSocket, persists them to JetStream, and records lifecycle events to Substrate.

## Interface

`infra/vps/embed-standby/standby.py` exports `StandbyHandler` (`do_GET`/`do_POST`), `load_model`, `normalize`, `embed_texts`, and `validate_inputs`; `main()` serves it via `ThreadingHTTPServer`. Routes include `/health`, `/info`, `/v1/models`, `/v1/embeddings`, `/embed`, `/bridge/health`, `/bridge/v1` (WebSocket), `/bridge/dispatch`, `/bridge/driver/pending`, `/bridge/driver/events/<​id>`, `/bridge/driver/claim`, and `/bridge/driver/invoke`. Internally `_bridge_dispatch` and `_bridge_invoke` send contract invokes over the live bridge connection.

`infra/vps/embed-standby/bridge_lifecycle.py` exports `Lifecycle` (`pending`, `accepted`, `claimed`, `finished`, `abandoned`, `flush`, `drain`, `restore`), `event_for`, `SubstrateEmitter`, and `from_env(secret, env)`. `standby.py` calls `pending` before sending, `accepted` on an accepted `invoke.result`, `claimed` from the driver-claim route, `finished` on a terminal stage, and `abandoned` when a dispatch is not accepted.

`infra/vps/embed-standby/bridge_store.py` exports `NatsClient.request`, `DispatchStore` (`put`, `drop`, `load`, `note`), `parse_url`, `is_loopback`, `subject_for`, `STREAM`, `MAX_AGE_S`, and `MAX_BYTES`. `Lifecycle` calls `DispatchStore`; `standby.py` imports `bridge_lifecycle` only when bridge environment variables are set.

`infra/vps/embed-standby/parity.py` exports `post_embeddings`, `cosine`, and `main` as a CLI comparing primary and standby embeddings. `infra/vps/embed-standby/install-bridge-macos.sh` takes `[standby.py-path] [port]` and installs a launchd plist. `infra/vps/embed-standby/swap-drill.sh` accepts `--apply`, `--env-file=`, `--service=`, and `--report=`.

## Contracts

`validate_inputs` accepts a string or list of strings and returns an error for an empty string, empty list, non-string item, or more than `MAX_TEXTS_PER_CALL` (4096) texts. `embed_texts` L2-normalizes each vector; `normalize` returns a zero vector unchanged.

`_send_dispatch` returns 400 for a missing/blank or over-65536-byte prompt, an unknown tier, or `wonder` without a reason; 503 when there is no live bridge or a bridge write fails; and 504 on invoke timeout. Terminal statuses are `COMPLETED`, `FAILED`, and `CANCELLED`; a completed dispatch with no content-bearing event or a truncated reply is reported as an error.

WebSocket frames are capped at `WS_MAX_FRAME_BYTES` (1048576) for both single frames and reassembled fragments. `_bridge_hello_ok` returns false when `BRIDGE_KILL_SWITCH=1`, when no bearer token is loaded, or when the presented `link.hello` auth does not match; HTTP routes return 401 when a bearer token is configured and the `Authorization` header does not match.

`Lifecycle.pending` queues the store write and waits via `flush` (default `_STORE_WAIT_S`, 5.0s) but discards neither on timeout nor on store failure; failed store writes are retained in `_owed` and retried by the store thread. The event queue is bounded at 1000; when full, `_record_event` logs the unsent event via `_unsent` instead of blocking. `SubstrateEmitter` retries up to 3 times, stops without retrying on HTTP status below 500, and raises `ValueError` for a non-https/non-loopback-http URL or a non-ASCII, non-printable, or space-containing token; redirects are refused by `_RefuseRedirects`.

`DispatchStore._open` returns `None` unless the blob is at least 49 bytes, has version `\x01`, and its HMAC tag matches over subject, nonce, and ciphertext. `load` ignores records whose stored time exceeds `sealed_at` by more than 60s, whose `at` is older than `MAX_AGE_S`, or beyond `_LOAD_LIMIT` (10000) messages; local notes suppress records noted `done`, `ended`, or `refused`, and a `claimed` note forces `claimed=True` with `arguments` removed.

## Connections

`standby.py` depends on the Python standard library (`http.server`, `threading`, `socket`) and, at model load, `fastembed.TextEmbedding`. `bridge_lifecycle.py` depends on `bridge_store` for `DispatchStore`, `NatsClient`, `is_loopback`, and `MAX_AGE_S`, and posts Substrate events with `urllib.request`. `bridge_store.py` speaks the NATS protocol over a raw TCP socket and calls JetStream `$JS.API.*` subjects. Configuration comes from environment variables including `LINK_TOKEN_FILE`/`BEARER_TOKEN_FILE`/`BEARER_TOKEN`, `BRIDGE_NATS_URL_FILE`, `BRIDGE_CLAIMS_FILE`, `BRIDGE_SUBSTRATE_URL`, and `BRIDGE_SUBSTRATE_TOKEN_FILE`. `parity.py` and `swap-drill.sh` call the primary (`127.0.0.1:8080`) and standby (`127.0.0.1:18080`) HTTP endpoints; `install-bridge-macos.sh` writes a launchd plist and optionally echoes a Tailscale serve command.

## Review notes

Check token handling: bearer and substrate tokens must not be logged, and `_load_bearer_token`'s fallback on an unreadable token file changes authentication behaviour. Check that `_clean` and `_clean_bridge_value` bounds (character substitution, 64/200-char caps, byte limits, depth 32) stay consistent between event summaries and bridge messages. Check the poisoned-lock discipline in `_try_send_frame` and `_handle_bridge_ws`: a timed-out writer must not have its lock released or its poison entry discarded by another thread. Check `DispatchStore` notes-file mode (0600), the claim that only `load()` rewrites it, and that `_notes` pruning does not drop a still-live suppression. Check replay expiry in `_replay_dispatch` against `MAX_AGE_S` and that replays pass `correlation_id` and the idempotency key from record fields, not stored arguments. Check that duplicate-suppressed or already-finished dispatches are never re-offered as driver handoffs.

<!-- openwiki:generated -->

## Files

- `infra/vps/embed-standby/bridge_lifecycle.py`
- `infra/vps/embed-standby/bridge_store.py`
- `infra/vps/embed-standby/install-bridge-macos.sh`
- `infra/vps/embed-standby/parity.py`
- `infra/vps/embed-standby/standby.py`
- `infra/vps/embed-standby/swap-drill.sh`

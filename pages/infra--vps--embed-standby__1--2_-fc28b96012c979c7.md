<!-- openwiki:v1 {"module":"infra/vps/embed-standby (1/2)","sourcesHash":"f1fd57791c3641813312d7d307fc4314f439919cbb8af58476fb00bbe4155823","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["infra/vps/embed-standby/bridge_lifecycle.py","infra/vps/embed-standby/bridge_store.py","infra/vps/embed-standby/install-bridge-macos.sh","infra/vps/embed-standby/parity.py","infra/vps/embed-standby/standby.py","infra/vps/embed-standby/swap-drill.sh"]} -->
# infra/vps/embed-standby (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides a loopback embedding standby compatible with TEI and OpenAI clients, plus a Muse bridge whose dispatches can persist and replay across restarts.

## Interface

- `infra/vps/embed-standby/standby.py` exports `StandbyHandler` and `ThreadingHTTPServer`; `main()` parses `--host`, `--port`, `--model`, and `--bridge-only`, loads the model unless bridge-only, and serves. HTTP routes are `GET /health`, `/info`, `/v1/models`, `/bridge/health`, `/bridge/driver/pending`, `/bridge/driver/events/<​id>`, the WebSocket `GET /bridge/v1`, and `POST /v1/embeddings`, `/embed`, `/bridge/dispatch`, `/bridge/driver/claim`, `/bridge/driver/invoke`. Helpers include `load_model()`, `embed_texts()`, `normalize()`, `validate_inputs()`, `_bridge_dispatch()`, and `_bridge_invoke()`.
- `infra/vps/embed-standby/bridge_lifecycle.py` exports `Lifecycle`, `SubstrateEmitter`, `event_for()`, and `from_env()`; `standby.py` calls `from_env()` via `_lifecycle_from_env()`, then `Lifecycle.restore()`, `pending()`, `accepted()`, `claimed()`, `finished()`, `abandoned()`, and `flush()`. `event_for()` builds the event dict passed to the emitter callable.
- `infra/vps/embed-standby/bridge_store.py` exports `NatsClient`, `DispatchStore`, `NatsError`, `is_loopback()`, `parse_url()`, `subject_for()`, and constants `STREAM`, `SUBJECT_PREFIX`, `MAX_AGE_S`, `MAX_BYTES`; `bridge_lifecycle.from_env()` constructs `NatsClient` and `DispatchStore`, and `Lifecycle` calls `store.put()`, `drop()`, `load()`, and `note()`.
- `infra/vps/embed-standby/parity.py` is a CLI (`main()`, `post_embeddings()`, `cosine()`) comparing two embedding endpoints over `FIXTURES`. `infra/vps/embed-standby/swap-drill.sh` and `infra/vps/embed-standby/install-bridge-macos.sh` are operator-run shell scripts; the latter writes a launchd plist running `standby.py --bridge-only`.

## Contracts

- `validate_inputs()` accepts a string or list of strings, rejecting empty input, any empty string, non-strings, and more than `MAX_TEXTS_PER_CALL` (4096). `_send_dispatch()` rejects a missing or oversized prompt (>65536 UTF-8 bytes), tiers outside `ember|haiku|spark|wonder`, and `wonder` without a reason.
- `Lifecycle.pending()` enqueues the store write then waits via `flush()` (default 5 s) and returns regardless of outcome. The step queue is unbounded; the event queue is bounded at 1000, and `queue.Full` in `_record_event()` drops the event after `_unsent()` logs it. `_write()` records broker failures in `_owed`, retried by `_run()`/`_settle()`.
- `SubstrateEmitter.__init__` raises `ValueError` unless the URL is `https:​//` or `http:​//` to a loopback host (per `is_loopback()`), and unless the token is non-empty ASCII printable without spaces; `_RefuseRedirects` makes redirects surface as `HTTPError`, and `_send_event()` retries only 5xx/`OSError`/`HTTPException` up to 3 attempts.
- `parse_url()` raises `ValueError` unless the scheme is `nats` and the host is loopback. `DispatchStore.__init__` raises `ValueError` on an empty secret or unwritable notes file. `_open()` returns `None` for blobs under 49 bytes, wrong version byte, or mismatched HMAC tag; `load()` skips records with `stored_at - sealed_at > 60` s, records at or past `MAX_AGE_S`, and examines at most 10000 messages. In `load()`, entries whose digests appear in the `done`/`ended`/`refused` notes are dropped, and `claimed` notes strip `arguments`.
- `standby.py` caps WebSocket frames and reassembled messages at `WS_MAX_FRAME_BYTES`, buffers at most 1000 events and 1048576 bytes per dispatch, and caps `_BRIDGE_EVENT_BUFFERS`, `_BRIDGE_UNCLAIMED_EVENTS`, and `_DRIVER_HANDOFFS`.

## Connections

- `standby.py` depends on the standard library plus `fastembed.TextEmbedding` in `load_model()`; `EMBEDDER` is a process global set once in `main()`. `bridge_lifecycle.py` imports `DispatchStore`, `NatsClient`, `MAX_AGE_S`, and `is_loopback` from `bridge_store.py`, and posts events with `urllib.request` to `<​url>/events`.
- `bridge_store.py` speaks the NATS protocol over one TCP socket per `NatsClient.request()`, using JetStream API subjects under `$JS.API.` and stream `SESSION_DISPATCH`.
- Configuration comes from environment variables and token files read in `_load_bearer_token()`, `_lifecycle_from_env()`, and `from_env()`, including `LINK_TOKEN_FILE`, `BEARER_TOKEN_FILE`, `BEARER_TOKEN`, `BRIDGE_NATS_URL_FILE`, `BRIDGE_CLAIMS_FILE`, `BRIDGE_SUBSTRATE_URL`, `BRIDGE_SUBSTRATE_TOKEN_FILE`, `BRIDGE_EVENT_TIMEOUT_S`, `BRIDGE_DISPATCH_TIMEOUT_S`, `BRIDGE_SEND_TIMEOUT_S`, `BRIDGE_KILL_SWITCH`, and `BRIDGE_STRIP_PREFIX`.
- `parity.py` and `swap-drill.sh` call the primary and standby `/v1/embeddings` and `/info` endpoints; `swap-drill.sh` optionally rewrites `TEI_URL` in an env file and runs `systemctl restart`.

## Review notes

- Check changes to `_BRIDGE_STATE_LOCK` handling, `_BRIDGE_LIVE` generation, and the poisoned-lock set in `_try_send_frame()`/`_poison_bridge_connection()`, since send, hello-ack, and disconnect paths share them.
- Check any change to record fields in `_pending()`/`_accepted()` against `DispatchStore._seal()`/`_open()` and `load()`, including the fixed subject length and the `at`/`sealed_at` checks.
- Check changes to `_clean()` and `event_for()` against what `SubstrateEmitter.__call__` transmits, and changes to `_clean_bridge_value()` bounds against `BRIDGE_EVENT_MAX_BYTES`.
- Check that `parity.py` still enforces `DIM = 384` and `TOLERANCE = 0.999`, and that `swap-drill.sh` keeps its dry-run default unless `--apply` is passed.

<!-- openwiki:generated -->

## Files

- `infra/vps/embed-standby/bridge_lifecycle.py`
- `infra/vps/embed-standby/bridge_store.py`
- `infra/vps/embed-standby/install-bridge-macos.sh`
- `infra/vps/embed-standby/parity.py`
- `infra/vps/embed-standby/standby.py`
- `infra/vps/embed-standby/swap-drill.sh`

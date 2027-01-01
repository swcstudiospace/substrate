# Embed standby (fastembed ONNX, staging only, kept cold)

A cold standby for the primary TEI instance (`127.0.0.1:8080`,
`BAAI/bge-small-en-v1.5`, 384-dim, `max_client_batch_size=32`). It runs the
same model via fastembed ONNX behind an OpenAI-compatible HTTP surface, so
either direction of a swap needs only a `TEI_URL` flip plus an MCP restart.
The runbook is `docs/runbooks/embedding-standby.md`.

## Interface

| Route | Method | Input | Output |
|---|---|---|---|
| `/health` | GET | — | `200`, empty body (mirrors TEI; the MCP client checks status only) |
| `/info` | GET | — | TEI-shaped JSON: `model_id`, `served_model_name`, `max_client_batch_size=32`, `max_batch_requests=8`, `max_concurrent_requests=512` |
| `/v1/embeddings` | POST | OpenAI shape: `{"input": string \| string[], "model": ...}` | OpenAI shape: `{"object":"list","data":[{"object":"embedding","embedding":[384 floats],"index":n}],"model":...}` |
| `/embed` | POST | Native TEI shape: `{"inputs":[str,...],"normalize":true,"truncate":true}` | `[[384 floats], ...]` |
| `/v1/models` | GET | — | `{"object":"list","data":[...]}` (TEI 404s this; documented divergence so OpenAI clients that probe it do not fail a swap) |

Accepted inputs:

- `input` / `inputs`: a single string (OpenAI only) or an array of strings.
  Empty array, empty string, or >4096 texts → `400` with TEI's message
  (`` `inputs` cannot be empty ``) — the primary rejects the same way,
  verified live; parity treats a both-reject as equal.
- Vectors are L2-normalized (TEI `normalize: true`; the MCP client always
  sends it). Dimension is always 384.
| `/bridge/v1` | GET (WS upgrade) | first frame `link.hello`, token in `auth` | `101` on bare upgrade — no credential at upgrade (Option A); good hello → `link.hello.ack`; bad hello → close `1008`. `--bridge-only` skips model load |

When `BEARER_TOKEN_FILE` is set (Mac/VPS deploys), every non-bridge route also requires `Authorization: Bearer <token>` from that file; the same token validates `link.hello`. Unset = open (loopback dev only).

- Other paths → `404 {"error": "not found"}`.

## Run

```sh
# install (network required once; the ONNX model downloads on first start)
uv venv .venv && uv pip install --python .venv/bin/python fastembed

# staging: loopback only, port 18080
.venv/bin/python infra/vps/embed-standby/standby.py --host 127.0.0.1 --port 18080

# check
curl -s -X POST http://127.0.0.1:18080/v1/embeddings \
  -H 'Content-Type: application/json' \
  -d '{"input":["hello world"],"model":"BAAI/bge-small-en-v1.5"}'
curl -s http://127.0.0.1:18080/info
```

The production unit (`substrate-embed-standby.service`, in this directory)
runs it from `/opt/agent-substrate/current`. Standby stays **cold** in
production: start it only for a drill or a real failover, then stop it.
Staging is the exception — there it may stay up. See the runbook for the
warm-cost option.

## Bridge topology v2 (robust cross-machine)

Muse's Omega Prime space bridge is **outbound-only**: it dials KanbanOS listeners; nothing listens on `muse.hedgehog-mooneye.ts.net` (verified: connection refused on :443). KanbanOS runs the stable endpoint on each machine:

| Machine | OS | Listener | Endpoint Muse dials |
|---|---|---|---|
| VPS (dev) | Linux | systemd user unit `substrate-embed-bridge` `:3458` | `wss://vps.hedgehog-mooneye.ts.net:443/bridge/v1` (Serve `--set-path=/bridge`) |
| Mac mini (prod) | macOS | launchd standby `:18081` (TEI+bridge) or `install-bridge-macos.sh` bridge-only `:18082` | `wss://oves-mac-mini.hedgehog-mooneye.ts.net:443/bridge/v1` (Serve) |
| XPS 15 (prod) | Windows | `install-bridge-windows.ps1` scheduled task `:3458` | `wss://ove-xps-15.hedgehog-mooneye.ts.net:443/bridge/v1` (Serve, `-ConfigureServe`) |

Token contract (all machines): file named by `LINK_TOKEN_FILE` containing the 43-char pairing token, whitespace-stripped before compare, owner-only perms (`chmod 600` Unix; user profile dir on Windows). Legacy `BEARER_TOKEN_FILE` still honored as fallback. Health: `GET /bridge/health` (bearer-gated) → `{status, live_bridge, uptime_s, version}`.

Dev vs prod: VPS is the development endpoint; desktop installs are production. Rotate the token by replacing the file contents on every machine + restarting listeners (values never logged). Dispatch semantics (queue claim/advance via `link.sync`) are tracked in kanbanos SPE-53033.

### Dispatch over the bridge

`POST /bridge/dispatch` (bearer-gated) sends an `invoke` to the live bridge, waits for its `invoke.result`, then collects the dispatch's `event` frames until the first terminal `job.stage`. What the caller gets:

| Outcome | HTTP | Body |
|---|---|---|
| Completed with a reply, or still running at `BRIDGE_EVENT_TIMEOUT_S` | `200` | `ok: true`; `terminal_status` is `COMPLETED`, or `null` while running |
| Job failed or was cancelled, or completed with an empty or cut reply | `200` | `ok: false`, `terminal_status`, and `error`: `job failed`, `job cancelled`, `empty reply` or `reply truncated` |
| Handed to a KanbanOS session (`tool_surface: "kanbanos"`) | `202` | `ok: true`, `fulfilment_async: true` |
| Refused by the bridge (`outcome: "refused"`, or a status that is not a success) | the bridge's status if it is 400-599, else `502` | `ok: false`, `error`, `detail` |
| Unusable `invoke.result` (missing or malformed `dispatch_id`, oversize body) | `502` | `error: "invalid invoke result"` |
| No live bridge, or it was lost before accepting | `503` | `error` |
| No `invoke.result` within `BRIDGE_DISPATCH_TIMEOUT_S` | `504` | `error: "invoke timeout"` |

- An empty reply is one where no event outside `job.stage` carries any text, and no `job.stage` has a non-blank `text`.
- Limits: 64 KiB for one text, about 200 KiB for one event, and 1000 events or 1 MiB for one dispatch. Events over a limit are left out and `events_truncated` is `true`; that makes `ok` false only when a `message` event was left out or no reply remains. A terminal stage always counts.
- Control characters other than tab, newline and carriage return are removed. A `dispatch_id` must be printable, not blank, and at most 200 characters.
- Only the connection that accepted a dispatch can add events to it. If that connection is lost, the live connection takes over, so a bridge that reconnects can flush its events. If it reconnects before the loss is noticed, its events are held until the old connection closes or times out (120 s by default).

### Durable dispatch queue and records

Both are off unless set, and need `bridge_lifecycle.py` and `bridge_store.py` next to `standby.py` (stdlib only).

| Variable | Effect |
|---|---|
| `BRIDGE_NATS_URL_FILE` | File holding `nats://<token>@127.0.0.1:<port>` (loopback only; mode 600). Each dispatch is written to the `SESSION_DISPATCH` JetStream stream before it is sent, and removed when it ends or the caller is told it was not accepted. |
| `BRIDGE_CLAIMS_FILE` | Where the queue notes, off the broker, which dispatches were claimed, finished or refused (hashed ids and idempotency keys, 24 hours). Default: the `BRIDGE_NATS_URL_FILE` path plus `.claims`; set it when that directory is read-only. The bridge refuses to start if it cannot write it. |
| `BRIDGE_SUBSTRATE_URL`, `BRIDGE_SUBSTRATE_TOKEN_FILE` | Each step (accepted, claimed, completed, failed, cancelled) is recorded with `POST /events`: surface `substrate`, `payload.runtime` `session-provider`, ids, tier and tool surface only, never a prompt. The file holds the `substrate` surface token. The Databend events sync loads them (kind, session `dispatch:<id>` and a summary naming tier and tool surface); with `SUBSTRATE_EVENT_OUTBOX=on` Substrate also announces each on JetStream as `fabric.ledger.event.<kind>` (id, kind and time). |

After a restart, accepted dispatches reattach when Muse reconnects, unclaimed kanbanos handoffs are offered again, and dispatches not yet recorded as accepted are sent again with the same `idempotency_key`, which Muse deduplicates. When Muse answers that such a dispatch is a duplicate, no handoff is offered: a driver may already have had it. A restart in the moment between Muse accepting a kanbanos dispatch and that being stored therefore leaves it queued on Muse, unclaimed. The caller that sent it is gone by then, so a reply arriving after a restart is not delivered; the outcome is still recorded.

The stream keeps one record per dispatch, at most 24 hours, and drops the prompt once Muse accepts (or a driver claims a kanbanos handoff). Records are sealed with keys derived from the bridge token (encrypted and authenticated), so the broker token alone can neither read a queued prompt nor add a dispatch the bridge would send. The queue therefore needs `LINK_TOKEN_FILE` or `BEARER_TOKEN_FILE`, and rotating that token discards what is queued. A record the broker stored more than 60 seconds after it was sealed is discarded, so a copy published again later is not replayed; a copy put back sooner cannot undo a claim, an end or a refusal, because the note in `BRIDGE_CLAIMS_FILE` wins over the stream. Loopback NATS and `http://` Substrate are unencrypted and trust whoever holds the port on this host. An unsent dispatch is given up after 24 hours. An event Substrate does not get (queue full, refused, attempts exhausted) is written whole to the bridge log, ids and labels only. A broker or Substrate that does not answer never refuses a dispatch: a store write the broker did not take is repeated while the bridge runs; events wait in a bounded queue and are dropped, with a log line, when it is full. Sealing does not make the broker trusted: anyone who can write to it can remove queued records.

## Parity and swap drill

```sh
python3 infra/vps/embed-standby/parity.py          # cosine >= 0.999, report to docs/embedding-standby-parity.md
infra/vps/embed-standby/swap-drill.sh              # timed flip both directions, appends to the parity report
```

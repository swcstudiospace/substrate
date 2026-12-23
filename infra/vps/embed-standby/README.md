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

## Parity and swap drill

```sh
python3 infra/vps/embed-standby/parity.py          # cosine >= 0.999, report to docs/embedding-standby-parity.md
infra/vps/embed-standby/swap-drill.sh              # timed flip both directions, appends to the parity report
```

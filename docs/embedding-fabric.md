# Embedding fabric (phase 64)

Substrate embeds text with the owner's TEI (Hugging Face text-embeddings-inference) service. This page covers the client, the cache and the fabric row. The rest of the server embeds through one door, `EmbeddingService` in `packages/mcp-server/src/embed.ts`, and never through the client directly. The data-plane view of the same service is in [data-planes](data-planes.md#embeddings-tei-phase-64).

TEI is private: the Railway service has no public address, so the host reaches it through a forwarder, the way it reaches the other Railway planes ([railway-tailscale](railway-tailscale.md)). The URL as seen from the host, the model the service runs, its vector dimension and its batch limit are **not recorded in this repository**; the operator supplies the URL and the client reads the rest from `GET /info`.

## Flags

| Variable | Default | Meaning |
|---|---|---|
| `TEI_URL` | unset | Base URL. Unset, the service is unconfigured: every call answers `not-configured` and nothing is sent. |
| `TEI_API_KEY` | unset | Sent as a bearer credential in the Authorization header when set. Never logged, never in a status row, never in a reason. |
| `SUBSTRATE_TEI_MODEL` | learned | The model `GET /info` must name. |
| `SUBSTRATE_TEI_DIM` | learned | The length every vector must have. |
| `SUBSTRATE_TEI_TIMEOUT_MS` | 10000 | Timeout of each request (100 to 120000). |
| `SUBSTRATE_TEI_BATCH` | 32 | Most texts per `/embed` request (1 to 512). The server's `max_client_batch_size` can only lower it. |
| `SUBSTRATE_TEI_TAILNET_URL` | unset | Base URL of the tailnet embedding plane (the fastembed standby on the operator's tailnet). Unset with the key, the plane is not enrolled. `http` is permitted only to an IPv4 literal in 100.64.0.0/10; `https` is accepted on any host. The endpoint is operator-supplied and never recorded in this repository. |
| `SUBSTRATE_TEI_TAILNET_API_KEY` | unset | Sent as a bearer token to the tailnet endpoint when set. Never logged, never in a status row, never in a reason. Exactly one of the URL and the key set is a refusal, not a half-enrolment. |
| `SUBSTRATE_TEI_TAILNET_MODEL` | verdict chain | The model the tailnet `/info` must name. Unset, the local pin (`SUBSTRATE_TEI_MODEL`) applies, else the discovery pin `BAAI/bge-small-en-v1.5`. |
| `SUBSTRATE_TEI_TAILNET_DIM` | verdict chain | The length every tailnet vector must have. Unset, the local pin (`SUBSTRATE_TEI_DIM`) applies, else the discovery pin 384. |
| `SUBSTRATE_EMBED_CACHE` | off | `on` caches vectors in Dragonfly. |
| `SUBSTRATE_EMBED_CACHE_TTL_S` | 604800 | Seconds a cached vector lives (60 to 2592000). |

The reference table, with the unset behaviour of each, is in [config-reference](config-reference.md).

## The client

`createTeiClient(config, deps)` in `packages/mcp-server/src/planes/tei.ts` has `embed(texts)`, `info()`, `health()` and `probe()`. Every call settles to a value and never rejects. `embed` answers `{ ok: true, vectors: Float32Array[], model, dim }` or `{ ok: false, reason }`.

| Reason | When |
|---|---|
| `not-configured` | `TEI_URL` is unset. Nothing is sent. |
| `breaker-open` | The `tei` plane's circuit breaker is open. No request is made. |
| `timeout` | A request outlived `SUBSTRATE_TEI_TIMEOUT_MS`. It is not retried: a wedged server would only cost another timeout. |
| `unavailable` | A transport error, 429 or 5xx that outlasted its retries, or a 401, 403 or 404. |
| `bad-response` | A 400, or a body that is not one non-empty vector of numbers that are finite as 32-bit floats per input (`1e100` is finite as a double and Infinity as a float, so it is refused). |
| `model-mismatch` | `GET /info` names a model other than the pinned one. |
| `dim-mismatch` | A vector's length differs from the pinned dimension, or vectors in one answer differ. |
| `input-refused` | 413 or 422 (a permanent refusal of that input), or more than 4096 texts in one call (counted before duplicates are removed). |

- **Batching.** The input is split to `min(SUBSTRATE_TEI_BATCH, max_client_batch_size)`; the limit is learned from `/info` once. Batches go one after another and the vectors come back in input order. If any batch fails the call fails; no partial answer is returned.
- **Retries.** 429, 5xx and transport errors are retried up to four attempts with exponential backoff (250 ms, doubling, capped at 4 s) and equal jitter; a `Retry-After` in seconds raises the wait to at most the cap. Each attempt goes through the breaker, so the breaker opens mid-call and the rest of the call answers `breaker-open`.
- **Model and dimension.** Vectors of two models are not comparable, so none are returned for the wrong one. `/info` is read on the first call and again every ten minutes; the length is checked on every answer. A pin left unset is learned from the first good answer and held for the life of the process. A failed recheck of a model that was verified keeps that verdict and asks again on the next call; a failed first check is the call's answer. A refusal is different: once `/info` has named a model other than the expected one, every call answers `model-mismatch` until a later `/info` names the expected model again, and a failed `/info` read in between does not lift it (it fails closed). Each call reads `/info` while a refusal stands. The `timeoutMs` override of a call applies to every request made for it, the `/info` of the model check included.
- **Long text.** A text over 32 768 UTF-16 units is cut there, never inside a surrogate pair. The request also sets `truncate: true`, so the server's own token limit applies.
- **Empty input** is an empty success with no request.

## The cache

`SUBSTRATE_EMBED_CACHE=on` puts `EmbeddingService` in front of the client. The key is `substrate:v1:emb:<sha256 of model + "\n" + text>` and the value is `{ dim, b64 }`, the Float32 bytes in base64. Every write carries `SUBSTRATE_EMBED_CACHE_TTL_S`. The input limit (4096 texts) is checked on the original count before any text is hashed, deduplicated or looked up, so a call answers `input-refused` the same way with the cache on or off. A call reads all its keys in one `MGET`, embeds only the misses in one batch (a text repeated within the call is embedded once) and writes them; it stops writing at the first refused write. A cache that is off, down or returning a corrupt value costs a miss, never a failure. A hit whose dimension is not the current one is ignored, and so is one whose bytes hold NaN or an infinity: the class shape check decodes the vector, so such a value is a miss counted as a cache error and is never written. A call reads nothing until the model and the dimension are both known, pinned or learned from an earlier answer, because the key needs the model and a hit is compared with the dimension; so with a pin unset, the first call after a start is all misses. It still writes.

Dragonfly stays cache-only. Production's instance is a loopback redis with a 256 MB `volatile-lru` limit, so an entry holds nothing but the vector: about 2 KB at 384 dimensions, which is roughly 100 000 entries in 200 MB. No redis command was added; `cache-conformance.test.ts` still closes the set.

## The tailnet plane (SB-2)

A second embedding plane can be enrolled beside the local TEI: the operator's fastembed standby (EmbedStandby) served from another machine on the tailnet, named by `SUBSTRATE_TEI_TAILNET_URL` with its bearer token in `SUBSTRATE_TEI_TAILNET_API_KEY`. Both must be set to enrol; unset, the local plane serves alone, marked in the boot log only when a half-set or refused config is found. The standby serves plain http, so an `http` URL is permitted only to an IPv4 literal in 100.64.0.0/10 — the tailnet range, where the WireGuard tunnel is the transport security; an http URL naming a DNS name or an address outside the range is refused. `https` is accepted on any host. A loopback URL on port 8080 (the local endpoint's port) is refused as an overlap. A refused tailnet config never refuses boot: it is logged once, by reason, and the local plane serves alone. The endpoint is operator-supplied and never recorded in this repository, like the local one.

Selection is per request, by the router in `packages/mcp-server/src/embed-router.ts`; the service and its cache sit in front of it as before. Local is preferred (its round trip is milliseconds; the tailnet leg is hundreds of milliseconds). Each plane carries health state learned from probes and embed outcomes: a plane that fails with a plane-level reason (`timeout`, `unavailable`, `breaker-open`, `not-configured`, `model-mismatch`, `dim-mismatch`) is marked down, stays out of rotation for 30 s, and the peer serves; request-level refusals (`input-refused`, `bad-response`) return at once, because another plane would refuse the same input. If every candidate fails, the answer is the first attempted plane's failure. The tailnet client is not on the shared `tei` breaker — one plane's outage must not open the other's — so the router's health state is its isolation.

Every answer the service gives names its provenance in `plane`: the serving plane (`local` or `tailnet`), `cache` when every vector came from the `emb` cache, or `mixed` when the cache and a plane shared the answer. A cached vector's origin plane is not recorded (the key names the model, never the plane), so cache answers are named for what they are.

The dimension verdict is single-store: the standby serves, by design, the same model and width as the local TEI (`BAAI/bge-small-en-v1.5`, 384). The tailnet client's pins resolve through the chain — `SUBSTRATE_TEI_TAILNET_MODEL` / `SUBSTRATE_TEI_TAILNET_DIM`, then the local pins (`SUBSTRATE_TEI_MODEL` / `SUBSTRATE_TEI_DIM`), then the discovery pins — and the client's pin machinery refuses a plane that names another model or width (`model-mismatch` / `dim-mismatch`), which the router treats as that plane going down. Vectors of two models are never mixed into the store. The verdict is provisional until an authorized `/info` read against the live standby confirms it.

The https remote profile (`SUBSTRATE_TEI_REMOTE*`, TEI-Mac W1) is unchanged: when its gate routes, it owns the door and the tailnet plane does not enrol beside it. The fabric row below still reports one plane's view — the preferred healthy one's, through the router's snapshot; per-plane standing is the service's `planes()` snapshot, which the health surface (SB-9) reads.

## Embedding economics (SB-9)

The router keeps per-plane accounting now, and the health surface
shows both planes' numbers. For every plane the router tracks —
per process, since boot, never persisted: attempts, served,
failures by reason, fall-overs served (calls served after an
earlier candidate failed inside the same request; once a plane is
marked down the router routes around it directly, which the
counters show as the down plane's attempts stopping), and a
bounded ring of the last 128 successful latencies giving p50/p95,
plus the interactive-class p95 (calls of at most 4 texts) that the
spillover rule reads. `fabric_status`'s snapshot carries the block
as `embedding: { planes, economics }` beside the single-plane
`tei` row; `packages/mcp-server/src/embed-economics.ts` turns the
snapshots into economics rows and a D6-style panel
(`renderPlaneEconomicsPanel`) that never fabricates — a plane
that is not configured renders as not configured, and a plane
with no serves yet renders its share as an em dash.

The cost model is declared in that module, because the planes'
prices are not both money. Local is the shared VPS TEI container,
already running for LightRAG and ingest: marginal cost ~0, the
real cost contention on a shared plane. Tailnet is the operator's
Mac mini: electricity plus contention with the operator's own
desktop use — a borrowed, personal machine, marked scarce and
spent deliberately.

The selection policy was tuned against SB-9's measurement window
(2026-12-07; the record is in the phase folder,
`measurement-window.md`). Live on this host, the local plane's
single-text p50 is 31.4 ms (p95 76.8 ms) and per-text compute is
~23–37 ms roughly constant, so a 32-text batch occupies it for
~0.71 s at p50; the tailnet leg is a fixed ~285 ms round trip
(263–295 ms, SB-2's discovery) before compute, and the Mac's
per-text compute is unmeasured while the plane is not configured.
So: interactive calls stay local-first — 77 ms against a 285 ms
floor is not a tuning question — and bulk batches (≥ 32 texts)
spill to the tailnet plane first only when the local plane is
measurably contended (interactive p95 above 150 ms, ~2× the
window's unloaded 76.8 ms) and the tailnet plane is eligible. The
spill's worst case is bounded (+~285 ms on a ~713 ms job if Mac
compute merely matches this host); its purpose is keeping the
shared local plane responsive, not a proven speed win. With no
interactive samples yet, nothing spills; without the wiring's
`spillover` option, SB-2's policy stands exactly.

The breaker question SB-2 deferred is decided: a dedicated
`tei-tailnet` breaker is NOT warranted. The first plane-level
failure already removes the tailnet plane from rotation — stricter
than a threshold breaker's trip point — and while any plane stays
eligible a down plane is attempted zero times (the window suite
pins it: after a dual outage, ten local serves inside the tailnet
plane's down window attempt it not once). Attempts resume only
under the all-down probe rule or after the 30 s window. A registry
breaker would duplicate that state machine inside the fabric's
closed plane vocabulary; the router's health state remains the
isolation, now surfaced with its numbers.

## The fabric row

`fabric_status` reports `tei` as the eighth resource, between `hindsight` and `tailscale-proxy`. It is `unconfigured` without `TEI_URL`. Configured, it shows the endpoint class of `TEI_URL`, the breaker state, and a `detail` of `model`, `modelSource`, `dimension` and `latencyMs`. `model` is the pin, else the model a first embed learned, else the model `GET /info` last named, and `modelSource` says which of `pinned`, `learned`, `observed` or `none` it is (`none` only while `model` is null). An observed model is only what TEI reported: it never keys the cache and never counts as a pin. `dimension` is the pin, else the length of the last good vector. `latencyMs` is the round trip of the last successful request. The row is `ok` only when `GET /health` answered, `GET /info` answered and named the pinned model, and the breaker is closed. The probe asks `/health` first and then `/info`, one try each, one after the other inside one deadline of one second. Side by side, a half-open breaker (which admits one request) would refuse the second, so a TEI that had just recovered would still read as down; in sequence the first probe after recovery reports it available. The probe is shared by fabric calls within a two-second window; `/healthz` never makes it.

`fabric_compliance` adds the check `tei-endpoint-private`: FAIL when `TEI_URL` is neither loopback nor a host and port in `SUBSTRATE_DB_PROXY_ALLOW`, NOT_APPLICABLE when it is unset. Under `SUBSTRATE_DB_ENDPOINT_POLICY=enforce` such a URL refuses boot instead, naming `TEI_URL` and never the URL. The text sent to TEI is document content, which is why the endpoint must stay private.

The breaker is the plane `tei`. It is not one of the six planes in `/healthz` and has no SLO; its calls are recorded as `substrate.plane.duration{plane=tei}`.

## Turning it on

1. Make TEI reachable from the host through a forwarder and list its `host:port` in `SUBSTRATE_DB_PROXY_ALLOW` (or bind the forwarder on loopback).
2. Set `TEI_URL`, and `TEI_API_KEY` if the service is guarded. Restart `substrate-mcp`.
3. Call `fabric_status`. The `tei` row should be `ok`. With only `TEI_URL` set its `detail.model` already shows the model `GET /info` named, with `detail.modelSource: "observed"`, so there is something to copy before anything has embedded. Copy that model into `SUBSTRATE_TEI_MODEL`, and the dimension (`detail.dimension`, filled by the first embed) into `SUBSTRATE_TEI_DIM`, so a later change of model is refused instead of learned.
4. Set `SUBSTRATE_EMBED_CACHE=on` only when Dragonfly is the loopback redis. Watch `bun scripts/cache-stats.ts` for the `emb` class.

Rollback: unset `TEI_URL` (nothing is sent), or set `SUBSTRATE_EMBED_CACHE=off` to stop reading and writing the cache. Cached vectors expire by TTL; nothing needs deleting.

## Consumers

One component embeds through `EmbeddingService`: the near-duplicate route `POST /corpus/neardup`, which `substrate corpus plan --neardup` calls ([corpus.md](corpus.md#near-duplicates-advisory)). It sends excerpts of documents (at most 4,000 characters each, at most 1,000 per request) and nothing else, only to the TEI service this page configures, and maps a failure of the service to `503 corpus.embeddings-unavailable` with the client's closed reason in `detail`. With `TEI_URL` unset it answers `not-configured` and sends nothing. The signal is advisory: no document is dropped, skipped or changed because of it.

## Not done here

LightRAG's own embedding binding is not touched.

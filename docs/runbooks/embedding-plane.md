# Embedding plane — TEI measurement transcript (substrate-prod-tei)

Measured 2026-12-05 on the host (operator-verified). No committed compose
exists for `substrate-prod-*`; `scripts/substrate-install.sh` generates the
compose for fresh installs, and `infra/vps/substrate-prod-tei.service` pins
the prod container's limits in the repo so a daemon restart that recreates
the container cannot fall back to the old cap. No live docker commands were
run to produce the repo files — the live raise was applied by the operator.

## Before / after

| Measure | Before | After |
| --- | --- | --- |
| Memory limit (bytes) | 268435456 | 671088640 |
| Memory-swap limit (bytes) | 268435456 | 1342177280 |
| RestartCount | 1557 | 0 |
| OOMKilled | true | false |
| Container state | Restarting (137) | running, healthz OK |
| Probe dimension | — | 384 |

In words: mem 268435456→671088640, swap 268435456→1342177280,
RestartCount 1557→0. Before, TEI sat at 256MiB MemorySwap equal,
RestartCount 1557, OOMKilled(true), Restarting (137). After the live raise
the container reports mem=671088640, swap=1342177280, RestartCount reset 0,
probe dim 384, healthz OK.

## How the limits were chosen

- 8-parallel peak: 494784512B = 472MiB.
- Rule: 24h soak max + 30% (measured max × 1.3), ceiling 640MiB.
- 494784512 × 1.3 = 643,039,465.6, capped at the 640MiB ceiling
  (671088640 bytes); memory-swap is 2× memory (1342177280 bytes).
- The 256MiB cap was below the measured 472MiB peak, hence the OOM loop.

## Probe latency and load footprint

- Probe latency p50 260ms, p95 500ms @ batch32
  (`POST /v1/embeddings`, batch of 32, first vector 384-dim; `GET /health`
  200 — see `packages/host/src/telemetry/tei-probe.ts`).
- Load footprint (upstream TEI `cpu-latest` 1.9.4 `/info`):
  max_client_batch_size=32, max_batch_requests=8,
  max_concurrent_requests=512.

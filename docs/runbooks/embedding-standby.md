# Embedding standby runbook (TEI ↔ FastEmbed)

Primary: TEI `127.0.0.1:8080`, `BAAI/bge-small-en-v1.5`, 384-dim,
`max_client_batch_size=32`, sized live at **640 MiB memory / 1280 MiB swap**
(measured peak 494,784,512 B at 8-parallel batch-32; max + 30% rule ceiling
640 MiB; soak pending — see `infra/vps/embed-standby/parity.py` and
`docs/embedding-standby-parity.md` for the parity numbers).

Standby: `infra/vps/embed-standby/standby.py` (fastembed ONNX, same model,
same 384 dims default port `18080`, staging bind `127.0.0.1`). It serves both
API shapes — OpenAI `/v1/embeddings` (LightRAG) and native TEI
`/embed` + `/info` + `/health` (substrate-mcp) — so a swap is one env flip.

Graph: ut-3b4dd33125-d8843859, issue SPE-43987 (n3, model/standby compare).
This standby is NEW infrastructure kept cold in production (staging only,
experiment).

## Cold requirement

In production the standby stays **cold**: no process, no model resident,
no port held. It is started only for a drill or a real failover, and stopped
afterwards (`systemctl stop substrate-embed-standby`). Staging is the
exception and may keep it up. The warm-cost option — leaving it resident —
buys a faster first embed after a flip (no ONNX load latency) at the cost of
roughly a few hundred MiB resident (embedding model + runtime) plus the
first-start model download if the cache is cold; keep it cold unless a
measured flip-time SLO argues otherwise.

## Swap TO standby (failover)

1. Start the standby: `systemctl start substrate-embed-standby`
   (sandbox: `.venv/bin/python infra/vps/embed-standby/standby.py --host 127.0.0.1 --port 18080`).
2. Probe it:
   `curl -s -X POST http://127.0.0.1:18080/v1/embeddings -H 'Content-Type: application/json' -d '{"input":["failover probe"],"model":"BAAI/bge-small-en-v1.5"}'` — expect 384 floats.
   `curl -s http://127.0.0.1:18080/info` — expect `model_id: BAAI/bge-small-en-v1.5`.
3. Flip: set the MCP-env var `TEI_URL` to the standby URL in the MCP env file;
   also set the LightRAG binding host var to the standby's `/v1` URL (values not
   committed here — the operator supplies them).
4. Restart: `systemctl restart substrate-mcp` (and LightRAG's env change,
   if it reads the binding host live, its restart too).
5. Recall spot-check: run `infra/vps/embed-standby/swap-drill.sh --apply`
   (probe suite + timed phases) or a manual embed sample through the MCP
   client plus a hybrid recall query whose neighbours you recognise.

## Swap BACK to primary (recovery)

1. Confirm the primary: `curl -s http://127.0.0.1:8080/info` and a sample
   embed returns 384 dims.
2. Flip the MCP-env var `TEI_URL` back to the primary's URL (and the
   LightRAG binding host var back to the primary's `/v1` URL).
3. `systemctl restart substrate-mcp`; run the drill probe suite.
4. Stop the standby once traffic is back on the primary:
   `systemctl stop substrate-embed-standby` (production cold rule).

## Timing

| primary-probe | 0s |
| standby-probe | 0s |
| forward-flip-to-standby (dry-run) | 0s |
| forward-standby-embed | 0s |
| backward-flip-to-primary (dry-run) | 0s |
| backward-primary-embed | 0s |
| recall-spot-check | 0s |
| **total** | **0s** |

(Filled from the drill run logged in `docs/embedding-standby-parity.md`,
`## Swap drill`. A live `--apply` on the host adds one MCP restart per
direction; that restart is the dominant cost — measure it separately with
`time systemctl restart substrate-mcp`.)

## Parity gate

Before any swap, `parity.py` must pass: cosine ≥ 0.999 on all 15 fixtures
against the live primary. Current result: `docs/embedding-standby-parity.md`.
A FAIL means fix or re-run; never swap on a failed parity.

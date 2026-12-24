# Runbook — Mac Mini models cutover (Qwen primary, bridge fallback)

> **Retired (ADR 0029).** The operator removed the LightRAG service; this repository ships no LightRAG unit, probe or bridge. Kept as a record: do not run the steps below. Docs are served by the document index ([docs-search-ingest.md](../docs-search-ingest.md#document-index)); remove leftovers with `infra/vps/remove-lightrag.sh --dry-run`.

| | |
| --- | --- |
| Scope | Point LightRAG graph/hybrid at the Mac Qwen 4B endpoint and enroll the Mac embed model in the Substrate tailnet plane. The Muse-CLI bridge stays running as the metered fallback. |
| Status | Staged. Every step below is OPERATOR-RUN on the VPS or Mac host session. Nothing here runs itself. |
| Untouched | Model weights, LightRAG storage, the bridge code, collectors. |

Background: the production LightRAG container carries its full `LLM_BINDING*`
/ `EMBEDDING_BINDING*` environment only in its own container config (see the
staged unit header), and the bridge bounds Muse-CLI spend with a persisted
circuit breaker. This cutover changes configuration and container env only —
no repository code change.

The Mac shape is the locked native shape (Phase 46 D-01): Qwen is served by
the native Ollama install on the Mac, embeds by the launchd
`com.substrate.embed-remote` agent. No model containers are provisioned on
the Mac; the only container on this path is the VPS LightRAG container
itself.

The Mac tailnet address below is written `<mac-tail-ip>`: the
operator-confirmed tailnet IPv4 literal (it is internal addressing, so it
lives in host commands and the server environment, never in this repo).
`100.64.0.0/10` literals are the only `http` form the tailnet guards accept.

References: [embedding-fabric](../embedding-fabric.md) (TEI + tailnet
plane), [embedding-standby](embedding-standby.md) (swap drill),
[lightrag-storage-topology](lightrag-storage-topology.md) (server-side
settings), [bridge-budget](../bridge-budget.md) (spend guard).

## 0. Preconditions (all on a host session, not in CI)

- VPS shows the Mac at its confirmed tailnet address and key SSH works:
  `tailscale status` lists the confirmed node; then
  `ssh -o BatchMode=yes ove@<mac-tail-ip> true` exits 0.
- Mac healthcheck prints HEALTHY: `scripts/mac-mini-healthcheck.sh` (on the
  Mac) verifies the embed endpoint serves the pinned model id from `/info`
  and the native Ollama `/api/tags` lists `qwen3-4b-extract-gpu`. Record the
  actual ports and model ids. HEALTHY is observation only — it is not the
  completion proof; that is the canary in §2.
- Daily reboot + agent installed per `mac-mini-README.md`, next 03:00 window
  acknowledged. Do not cut over within 2 h before the reboot.

## 1. Enroll the Mac embed model (additive, low risk)

Only after the embed parity bar passes on the *current* endpoint (cosine
parity re-measured in this run, never a carried-forward number) and the
operator approves this run:

1. In the server environment (never in the repo), set the tailnet plane to
   the confirmed Mac endpoint:
   `SUBSTRATE_TEI_TAILNET_URL=http://<mac-tail-ip>:<embed-port>`
   plus `SUBSTRATE_TEI_TAILNET_API_KEY`, `SUBSTRATE_TEI_TAILNET_MODEL` and
   `SUBSTRATE_TEI_TAILNET_DIM` matching the healthcheck `/info` output.
2. Restart `substrate-mcp`; confirm `GET /healthz` is 200 and the embed
   plane reports the tailnet model.
3. Run the standby parity drill
   (`infra/vps/embed-standby/swap-drill.sh` default dry-run first, then
   `--apply`) and confirm cosine parity before sending production reads.

## 2. Rebind the LightRAG LLM path (operator-gated recreate)

The Mac Ollama endpoint is already the configured LLM route in the
production binding (confirmed by the Phase 46 probe: `LLM_MODEL` is
`qwen3-4b-extract-gpu` and the binding host is set). Rebind work is
env-only; the proof is the canary below — tags/health listing the model
never counts as readiness (Phase 46 D-03).

1. Snapshot first: save the LightRAG container's full configuration
   (the pre-change inspect of `substrate-prod-lightrag`) to a root-owned
   backup on the VPS. The binding values live only here.
2. If a rebind is needed, recreate the container with the identical
   environment except `LLM_BINDING_HOST` (and scheme/port) pointing at the
   Mac Qwen OpenAI-compatible endpoint and `LLM_MODEL` set to the recorded
   Qwen id. Keep every other entry byte-identical, including `EMBEDDING_*`,
   storage and database keys.
3. Start, then `GET /health` on the LightRAG service and run the canary:
   one tiny `/v1/chat/completions` request (streamed preferred) against
   the Mac Ollama endpoint. **Assertion: the returned `model` identity
   equals the configured id (`qwen3-4b-extract-gpu`).** Anything else —
   timeout, error, different returned id — leaves the route UNCLAIMED.
4. Leave `lightrag-llm-bridge` installed and running: on any Qwen-side
   failure the previous binding is restored from the step-1 snapshot
   (rollback is one recreate, no new decisions).

## 3. Prove the cutover

- `bun run probe:lightrag` green against the instance.
- Fixed-set eval: retrieval hit rate, p50/p95 latency and paid-token delta
  recorded before/after (bridge registry in
  `/var/lib/substrate/lightrag-llm-bridge/queue.jsonl` shows fallback use —
  it must stay flat except during drills).
- One supervised 03:00 reboot: both canaries green post-boot, recovery
  report timestamped. Only then is the cutover accepted.

## Canary observations (Phase 46 run 2026-12-10)

From the 46-02 C2a run (see `46-02-CANARY-EVIDENCE.md` for the full
record):

- Root-cause category: **queue backlog** — the native Ollama serve log
  showed an actively generating slot (~26.6 tok/s in the tail) while the
  canary received nothing.
- Canary shape that was tried: streamed `/v1/chat/completions`,
  `max_tokens: 8`, 170 s deadline, twice (bare configured id, then the
  `:latest` tag listed by `/api/tags`). Both attempts timed out with
  zero chunks; no returned model identity was obtained.
- Verdict: **UNCLAIMED.** The bridge fallback posture stands; do not
  treat tags/health 200 as readiness. The listed model tag carries the
  `:latest` suffix while the configured id is bare — confirm which form
  the binding sends before the next canary attempt (C2b decision).

Run 2 (C2b approvals, same day):

- Embed route is live, not down: the launchd standby serves on its
  loopback service port and a tailnet-bind port (bearer-gated;
  `/info` names `BAAI/bge-small-en-v1.5`, dim 384 with the host-env
  bearer). The earlier `:8080` DOWN was a wrong-port probe. Parity
  re-measured vs VPS TEI: **PASS, min cosine 0.999998** (bar ≥ 0.999).
  Enrollment (C2c) still needs its own per-run approval.
- Backlog runner identified: the LightRAG-bound Ollama GPU runner
  itself under production extraction load (no separate runner to
  pause; ~86% of recent POSTs timing out at ~4 min). Single streamed
  canary retry: 0 chunks in 170 s — still **UNCLAIMED**. Do not
  restart native Ollama/`llama-server` as a fallback; the bridge
  carries the load meanwhile.

## Rollback

- Embed: unset the `SUBSTRATE_TEI_TAILNET_*` entries, restart
  `substrate-mcp`; local TEI serves alone.
- LightRAG: recreate the container from the step-1 snapshot; restart.
- Mac automation: `sudo launchctl bootout system/org.substrate.mac-reboot`
  disables the daily reboot; native Ollama and the launchd embed agent are
  untouched by this rollback.

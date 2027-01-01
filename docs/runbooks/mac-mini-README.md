# Mac Mini model host — embed + Qwen for LightRAG and Substrate

> **Retired (ADR 0029).** The operator removed the LightRAG service; this repository ships no LightRAG unit, probe or bridge. Kept as a record: do not run the steps below. Docs are served by the document index ([docs-search-ingest.md](../docs-search-ingest.md#document-index)); remove leftovers with `infra/vps/remove-lightrag.sh --dry-run`.

Tracked as the Mac half of the Qwen-primary cutover (Phase 46 LLM route;
VPS wiring is in `mac-mini-models.md` in this directory). Confirmed
2026-12-10: key-based `ove` SSH from the VPS to the operator-confirmed
tailnet node (address held by the operator, not recorded here), daily
reboot 03:00 local with auto-login approved, Qwen 4B primary with the
Muse-CLI bridge as metered fallback.

## Live shape (probed 2026-12-10, Phase 46)

The probed reality is the **native** shape, and the native shape is kept
(Phase 46 D-01 — no model containers are provisioned on the Mac):

- **Qwen** is served by a native Ollama install under the operator's home
  (`~/ollama-dist`), with the GPU `llama-server` runner loaded. The
  OpenAI-compatible and native APIs answer on the Ollama port; the model
  tags include `qwen3-4b-extract-gpu`. The VPS LightRAG container is
  already bound to this endpoint with `LLM_MODEL=qwen3-4b-extract-gpu`.
- **Embed** is served by the launchd agent `com.substrate.embed-remote`
  (a python standby serving `BAAI/bge-small-en-v1.5`, 384-dim). Health
  must be re-proven, not assumed: the agent recorded repeated exit-126
  failures before a later start succeeded, and the endpoint is bound to
  loopback on the Mac, so VPS reachability is part of the Phase 46
  parity/enrollment work, not a given.
- No `substrate-*` model containers exist on the Mac and none are wanted
  (D-01). The earlier staged container layout for this host is retired;
  see the disposition record in Phase 46 plan 46-01 evidence.

Tags/health answers alone never prove the Qwen route works: Phase 46
requires a completion canary that returns the configured model id (see
`mac-mini-models.md`).

## Prior art (read before running anything)

- `.planning/STATE.md` (2026-12-06 run record): the Mac already served a
  **fastembed** standby (`BAAI/bge-small-en-v1.5`, 384-dim) over **tailnet
  TLS + bearer**, managed by **launchd**, parity 0.999999 vs the VPS TEI,
  bearer gate 200/401. A later probe the same day found the Mac
  UNREACHABLE (sleeping host, ping 100% loss) despite an awake claim.
  That parity number is prior art only; Phase 46 re-measures it on the
  current endpoint before any enrollment claim.
- 2026-12-10 live discovery: Remote Login on; BatchMode key SSH as `ove`
  from the VPS host session works.

## Scope

The Mac Mini hosts two models backing LightRAG graph/hybrid retrieval
and Substrate embeddings, replacing metered Muse-subscription usage on
the moved paths:

- embed model — Substrate `TEI` / LightRAG `EMBEDDING_*` binding.
- Qwen 4B — LightRAG `LLM_*` binding (OpenAI-compatible endpoint),
  primary; the Muse-CLI bridge stays as the metered fallback.

## First run (on the Mac — observation only; nothing is provisioned)

```sh
chmod +x mac-mini-healthcheck.sh
./mac-mini-healthcheck.sh   # prints HEALTHY only when both native endpoints answer with the pinned identity
```

The healthcheck observes; it never starts, stops, recreates or pulls
anything. Native Ollama is operator-installed and kept as-is (D-01);
the embed agent is the operator's launchd service. If the healthcheck
reports DEGRADED, follow the Phase 46 investigation sequence in
`mac-mini-models.md` (logs/queue first, then canary) — do not improvise
a second serving shape for the same model.

## Daily reboot + supervision

- `mac-mini-reboot.plist` (root LaunchDaemon): reboot daily 03:00 local.
  Native Ollama and the launchd embed agent are the services that must
  recover post-boot; the agent below verifies, and Phase 46's post-reboot
  bar (both endpoints answering after the reboot, D-08) is the acceptance
  check.
- `mac-mini-models.plist` (user LaunchAgent): runs
  `mac-mini-healthcheck.sh` every 600 s, appends JSONL to
  `~/Library/Logs/substrate-mac-models.log`. Observation only — it never
  restarts anything.
- Install: script to `/usr/local/substrate/`, plists as commented in
  each file (`infra/vps/` holds the plists, `scripts/` the shell).
  Unload either plist to disable that half:
  `sudo launchctl bootout system/org.substrate.mac-reboot`,
  `launchctl bootout gui/$(id -u)/com.substrate.mac-models`.

## Files

- `scripts/mac-mini-healthcheck.sh` — native-shape keep-alive probe for
  the agent (embed `/info` identity + Ollama tags listing).
- `infra/vps/mac-mini-models.plist` — 10-minute healthcheck agent.
- `infra/vps/mac-mini-reboot.plist` — daily 03:00 reboot daemon.

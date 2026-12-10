# Phase 46 Plan 46-02 — Canary / embed-route evidence (Tasks 1–4, C2a scope only)

Scope of this file: Task 1 (checkpoint C2a approval record) and Tasks 2–4
(read-only log/queue inspection, timed health+identity probes, streamed
canary). Tasks 5–8 (C2b parity/remediation checkpoint, parity drill, C2c
enrollment, bridge-flatness) are NOT approved for this run and have not run.
Addressing, keys and env values never appear here — outcomes, counts,
model ids and timings only.

## Checkpoint C2a — approval record (criterion 6)

- **APPROVED for this run:** read-only SSH inspection of Mac
  Ollama/llama-server logs and the pending queue; timed health probes of
  the Mac endpoints; tiny streamed `/v1/chat/completions` canary requests.
- **By whom:** operator, via HITL "investigate-first" in the parent
  session (2026-12-10).
- **When recorded:** 2026-12-10, before any live command in this run.
- **Explicitly not approved:** C2b (parity drill execution beyond read-only
  probes in C2a scope; any embed-agent remediation or restart), C2c
  enrollment (env writes, `substrate-mcp` restart), and every 46-03
  checkpoint (archive run, live `probe:lightrag` bar, `PARITY_GATE` live
  run, cutover, removal, storage).

## Run record (2026-12-10, ~12:12–12:30 UTC)

Mac peer resolved programmatically from the tailnet peer list (1 macOS
peer, online); the address was never printed or recorded. All SSH was
BatchMode read-only inspection; no Mac process was started, killed, or
edited, and no VPS env was changed.

## Task 2 — Mac log/queue inspection (read-only)

Findings (sanitized categories/counts; no log content with secrets copied):

- Ollama endpoint listener present on the Mac Ollama port. Its bind scope
  is the tailnet interface (plus a loopback alias of the same listener);
  Mac-loopback HTTP to that port is refused (connection reset by peer,
  ~0.3 s) while tailnet-address probes from the VPS answer. This is a
  bind-scope fact, not an outage.
- `GET /api/ps` (loaded/running models) returned an empty body from both
  the VPS and Mac-local attempts — no runner reported loaded at probe
  time.
- Native Ollama serve log (`~/logs/ollama-serve.log`, ~7.8 MB, modified
  seconds before inspection): last-400-line keyword counts —
  `prompt` 224, `request` 2, and 0 for error/fail/crash/queue/timeout/
  gpu/inference/llama-server. Tail lines show an active generation slot
  completing tokens (`n_gen = 100…181`, ~26.6 tok/s) — i.e. at inspection
  time the runner was busy serving other work, not idle-dead.
- No `llama-server`/`ollama` process was visible under those exact names
  in the process table snapshot (the runner runs under a different
  command name); Docker backend processes exist on the Mac but no model
  containers were inspected or touched (out of C2a scope and D-01).
- Launchd embed agent `com.substrate.embed-remote`: present, PID alive,
  last exit status 32256 (wait-status encoding = exit code 126). Its
  runner script is invoked by absolute home path. Its log
  (`~/embed-remote/server.log`, ~3.0 MB, modified ~147 s before
  inspection) tail shows live HTTP handling with **401** responses to
  unauthenticated `/health` and `/info` probes (the bearer gate working),
  and 393 `no such` keyword hits in the last 400 lines (file/path-style
  errors in older or repeated lines — category only).
- Embed listener is up on its service port (loopback bind on the Mac).

**Root cause classification (single category, D-03): queue backlog.**
Supporting lines: the serve log was modified seconds before inspection
with a generation slot actively producing tokens at ~26.6 tok/s and
`prompt` activity throughout the tail, while a queue-depth/pending-state
probe returned no loaded model and the canary received zero streamed
chunks in 170 s (Task 4). Cold load would show a load-then-answer pattern
and an idle-then-loading runner; endpoint-down is refuted by 200s on
`/api/tags` + `/api/version`; deadlocked runner is not supported (active
token generation in the tail). GPU contention by an identified foreign
process was not separately proven — the observable mechanism is requests
waiting behind in-flight generation (backlog). The exact queued request
count is not exposed by the probed log lines; no queue entry was mutated.

## Task 3 — Timed endpoint health + embed identity

Timed probes from the VPS (tailnet address, never recorded) and Mac-local
loopback where bind scope required it:

| Probe | Result | Latency |
|---|---|---|
| Ollama `GET /api/tags` (VPS→Mac) | 200; 11 models listed | 1057 ms first, 1008 ms pre-canary |
| Ollama model identity in tags | `qwen3-4b-extract-gpu:latest` present; bare `qwen3-4b-extract-gpu` **absent** (no default-tag alias) | — |
| Ollama `GET /api/version` (VPS→Mac) | 200, version `0.40.21` | 518 ms |
| Ollama loopback from Mac | refused (000) — tailnet-bind scope, see Task 2 | ~0.3 s |
| Embed `:8080` `GET /health` + `/info` (VPS→Mac) | DOWN — connection refused, identity absent | ~255 ms |
| Embed service port `GET /health` + `/info` (Mac loopback) | 401 bearer-gated (endpoint up, authentication required) — identity **not** proven without credentials; no credential was used or recorded in this C2a run | 672 ms / 2 ms |

Verdicts:

- **Embed: DOWN on the probed `:8080` route, identity absent** (recorded
  honestly; the live launchd service answers 401 on its own port, which
  is not an identity proof). Parity (Task 6) remains blocked behind C2b.
- **Ollama tags/health: context only.** Tags listing a model never count
  as canary readiness (D-03), and here the exact configured id is not
  even the listed tag form (see Task 4 retry).

## Task 4 — Streamed canary with returned-model-identity assertion

Shape: `POST /v1/chat/completions`, `stream: true`, prompt
"Reply with: ok", `max_tokens: 8`, deadline 170 s per attempt, against the
Mac Ollama OpenAI-compatible endpoint from the VPS.

| Attempt | Requested model | Elapsed | First chunk | Chunks | Returned model | finish_reason | Error |
|---|---|---|---|---|---|---|---|
| 1 | `qwen3-4b-extract-gpu` | 170355 ms | none | 0 | none | none | TimeoutError |
| 2 (single allowed retry, different tag from `/api/tags`) | `qwen3-4b-extract-gpu:latest` | 170356 ms | none | 0 | none | none | TimeoutError |

**Verdict: FAIL — LLM route UNCLAIMED.** No completion payload was
returned on either attempt, so there is no returned model identity to
assert. Tags/health 200 alone is UNCLAIMED by rule (D-03). Per fail-closed
posture: no retry loop beyond the single allowed retry, no binding
change, no readiness claim; LightRAG stays on its current binding and the
Muse-CLI bridge fallback (D-05) remains the posture. The native Ollama/
runner was left untouched (killing/restarting it is not in this plan).

Two facts for the C2b/46-03 decision, recorded without acting on them:

1. The listed tag is `qwen3-4b-extract-gpu:latest`, not the bare
   configured id — a binding that sends the bare id may be part of the
   stall (Ollama normally resolves bare→`:latest`, but that resolution
   did not produce a streamed first chunk within 170 s here).
2. Both attempts sat behind the active generation backlog observed in
   Task 2 (queue backlog classification).

## Stop state — C2b question for operator HITL (criterion 6)

Tasks 5–8 have **not** run. Before any parity drill, embed remediation,
or enrollment, the operator must decide at checkpoint C2b:

> **C2b:** The Mac embed endpoint on the probed route is DOWN (identity
> absent; the launchd service itself answers 401 bearer-gated on its own
> port), and the Qwen canary timed out twice at 170 s behind an active
> generation backlog (root cause: queue backlog), so the LLM route is
> UNCLAIMED. Do you approve (a) embed-agent remediation on the Mac
> (fix-and-restart the launchd agent / route to its live port with
> credentials from host env) and/or a runner-isolation step for the
> backlog (operator decision; killing/restarting native Ollama is not in
> 46-02), followed by the parity drill — or (b) defer embed enrollment
> entirely (loopback embeddings keep serving; 46-03 proceeds without
> embed cutover), accepting the LLM route stays UNCLAIMED on the bridge
> fallback?

No parity number was taken in this run; the 2026-12-06 cosine value is
prior art only and is not carried forward as evidence.

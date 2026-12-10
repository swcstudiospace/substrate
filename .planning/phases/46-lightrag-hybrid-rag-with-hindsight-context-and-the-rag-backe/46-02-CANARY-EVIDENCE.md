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

## Run 2 — C2b / LLM-backlog / DELETE approvals (criterion 6, 2026-12-10)

Recorded verbatim from the operator HITL approvals for this run only,
before any live command in Run 2:

- C2b APPROVED: embed-agent remediation on Mac (fix-and-restart launchd
  agent with absolute paths, or route to its live bearer port using
  host-env credentials — values never in repo/evidence) followed by
  parity drill vs VPS TEI (PASS bar per plan, >=0.999 cosine or plan
  threshold).
- LLM backlog APPROVED: identify backlog runner read-only; wait for
  drain OR pause THAT runner only (named first in evidence); then ONE
  streamed canary retry. NO Ollama/llama-server restart, NO kill of
  unnamed processes, NO new generation jobs.
- DELETE APPROVED: `rm scripts/mac-mini-setup.sh` (untracked, D-01
  rejected). Execute it, verify absence, record hash/size from 46-01
  evidence (7898 B). This is the ONLY approved deletion.
- NOT approved: C2c (SUBSTRATE_TEI_TAILNET_* writes, substrate-mcp
  restart, swap-drill --apply, production-reads flip), LightRAG
  recreate/rebind, all 46-03 checkpoints (archive, live probe bar
  needing recreate, PARITY_GATE live, cutover, removal, storage).

Branch at Run 2 start: `feat/wave-d-toolkit` @ `e81835d5` (HEAD moved
under parallel sessions; worked on current HEAD, no branch switch).

### Step 0 — DELETE executed

- Pre-delete verification: `scripts/mac-mini-setup.sh` present,
  7898 bytes (matches 46-01 evidence), sha256
  `3ebf268a96443c55b80558c08d0f24c3321bf861870d432d29a6804b4cafee60`,
  untracked in git status.
- Executed: `rm scripts/mac-mini-setup.sh` (the only approved deletion).
- Post-delete verification: file absent (`ls` → No such file;
  no longer in git status).

### Step 1 — Read-only identification (embed agent + backlog runner)

**Embed agent (actual port/config, read-only):**

- launchd `com.substrate.embed-remote`: state running, program
  `~/embed-remote/run.sh` by absolute path, last exit 126 is the stale
  pre-venv wait status (log shows earlier `No such file or directory`
  on the venv python, then a successful start: model loaded,
  serving).
- Two live `standby.py` processes, both `--model BAAI/bge-small-en-v1.5`:
  loopback-bind on service port 18081 (the launchd child's listener)
  and tailnet-bind on port 8082 (parented to init, started earlier
  boot-independently — not the launchd child).
- Bearer gate: `BEARER_TOKEN_FILE` env name (path under
  `~/embed-remote/`, value never read into evidence; loaded in-process
  on the Mac only). Unauthenticated `/health` + `/info` → 401 on both
  ports (gate working, expected).
- Authorized identity (bearer used in-process on the Mac, never
  echoed): loopback `:18081` `/health` 200, `/info` 200 naming
  `BAAI/bge-small-en-v1.5`, dim 384 per startup log
  (`ready … model=BAAI/bge-small-en-v1.5 dim=384`).
- VPS-side: the same bearer is present in VPS host env as
  `SUBSTRATE_TEI_REMOTE_API_KEY` (name only; gate `on`, model
  `BAAI/bge-small-en-v1.5`, dim 384). Against the Mac tailnet-bind
  embed: `/health` 200, `/info` 200 naming `BAAI/bge-small-en-v1.5`.
  The probed `:8080` route from Run 1 is simply not this service's
  port — DOWN-on-8080 was a wrong-port artifact, not an outage.

**Backlog runner (process tree, log source, queue trend):**

- Native Ollama serve (parent init) → GPU `llama-server` child: the
  single runner serving all `/v1/chat/completions` traffic on the Mac
  Ollama port. No separate foreign/backlog process exists.
- Two samples ~2 min apart (14:04 UTC, 14:06 UTC): log size growing
  (9,177,585 → 9,208,514 B), runner actively processing new tasks
  (prompt lengths ~2k tokens, slot 0 busy), Mac load average 18.19 —
  the runner is saturated, not drained and not deadlocked (tasks keep
  starting/completing).
- Recent POST outcomes (last 100): 86 × HTTP 500 at ~3m50s–4m0s
  durations (caller-side timeouts surfacing as 500s), 14 × 200.
- Caller shape: LightRAG on the VPS is bound to this runner
  (`LLM_BINDING=openai`, `LLM_MODEL=qwen3-4b-extract-gpu` confirmed
  by env name/value class from container inspect; embedding binding
  loopback). The Muse-CLI bridge registry tail shows a steady
  `drained` stream — fallback is actively processing work the Mac
  route cannot absorb. No `launch.py`/`collect` markers in the serve
  log; the backlog traffic class matches production LightRAG
  extraction load through the bound route.

**Runner verdict: AMBIGUOUS/non-separable for pause.** The "backlog
runner" is the LightRAG-bound Ollama runner itself under production
load; there is no distinct unnamed runner to pause without pausing
the production LLM route. Per the HITL constraint (pause THAT runner
only, named first; if identity is ambiguous STOP the pause path and
record UNCLAIMED-blocked), **no pause was applied**, no process was
signalled, Ollama/`llama-server` was not restarted. The canary retry
below ran against the live (undrained) runner as the single approved
probe.

### Step 2 — Embed remediation + parity drill (C2b)

**Remediation: none required — route path taken, zero Mac mutations.**
The launchd agent is alive and identity-correct on its live ports;
the fix was addressing, not repair: route to the tailnet-bind embed
port with the host-env bearer (`SUBSTRATE_TEI_REMOTE_API_KEY`, VPS
host env by name). No Mac file was edited, no `.bak` snapshot was
needed, no agent restart occurred. Rollback: nothing to roll back on
the Mac; the VPS-side route test used env values in-process only and
wrote nothing. (Had the agent been down, the approved fix-and-restart
with absolute paths was *not* needed because `run.sh` already invokes
the venv python by absolute home path and the service is up.)

**Parity drill vs VPS TEI (fresh, this run):** primary = VPS TEI
loopback (host-env `TEI_URL`; embeddings smoke 200, dim 384);
standby = Mac tailnet embed (host-env `SUBSTRATE_TEI_REMOTE_URL` +
bearer). 15-string fixture, cosine comparison, dim must be 384,
pass bar ≥ 0.999 with no behavior mismatch:

- **Verdict: PASS.** Comparable fixtures 14/15 (empty fixture
  both-reject, compatible). **Minimum cosine 0.999998** (≥ 0.999 bar).
  Behavior mismatches: 0. Report:
  `docs/embedding-standby-parity.md` (endpoint URLs recorded by env
  name/class only, never literals).
- The 2026-12-06 value (0.999999) is not carried forward; this run's
  0.999998 is the evidence. Parity PASS unlocks C2c *eligibility* —
  C2c itself was NOT approved in this run and was NOT executed (no
  `SUBSTRATE_TEI_TAILNET_*` writes, no `substrate-mcp` restart, no
  swap-drill `--apply`, no production-reads flip).

### Step 3 — Single streamed canary retry (LLM backlog approval)

Shape: `POST /v1/chat/completions`, `stream: true`, prompt
"Reply with: ok", `max_tokens: 8`, model `qwen3-4b-extract-gpu`,
170 s deadline, against the Mac Ollama endpoint from the VPS.
Exactly one attempt (no retry loop, no restart fallback, no new
generation jobs beyond the canary itself).

| Attempt | Elapsed | First chunk | Chunks | Returned model | Error |
|---|---|---|---|---|---|
| Run 2 (single) | 170430 ms | none | 0 | none | TimeoutError |

**Verdict: FAIL — LLM route UNCLAIMED (Run 2).** Zero chunks in
170 s behind the saturated runner; no completion payload, so no
returned-model identity to assert. Tags/health remain context only
(D-03). Posture unchanged: LightRAG stays on its current binding,
Muse-CLI bridge fallback (D-05) stands, runner left untouched.

### Step 4 — Bridge flatness (Task 8, D-05)

Bridge registry `/var/lib/substrate/lightrag-llm-bridge/queue.jsonl`
(read-only): 12,899 lines at check time; tail entries are
`drained` events ~30–40 s apart — fallback traffic is actively
flowing for production LightRAG extraction that the Mac route cannot
absorb. This is **non-flat outside drills**, recorded honestly: it
corroborates the queue-backlog classification (the bridge is
carrying the load the Mac runner times out on). No bridge/bypass
code was modified.

### Run 2 stop state

- Step 0 DELETE: done, absence verified.
- Step 1 identification: embed actual port/config proven (talinet-bind
  port class 8082 + loopback 18081, bearer-gated, identity correct);
  backlog runner = the LightRAG-bound Ollama GPU runner itself —
  pause path honestly blocked as non-separable, nothing paused.
- Step 2 embed: no remediation needed (route path); parity PASS
  (min cosine 0.999998 ≥ 0.999, 0 mismatches). C2c NOT executed —
  ready to request, pending operator HITL for that run.
- Step 3 canary: FAIL/UNCLAIMED, 0 chunks, 170430 ms, no returned
  model. LLM route stays unclaimed; bridge fallback posture stands.
- Zero C2c actions, zero 46-03 actions, zero Mac mutations, zero
  secret literals in this file.

## Run 3 — C2c enrollment + off-peak LLM canary (criterion 6, 2026-12-10)

Recorded verbatim from the operator HITL approvals for this run only,
before any live command in Run 3:

- C2c APPROVED: set `SUBSTRATE_TEI_TAILNET_URL` / `SUBSTRATE_TEI_TAILNET_API_KEY` /
  `SUBSTRATE_TEI_TAILNET_MODEL` / `SUBSTRATE_TEI_TAILNET_DIM` in the
  server environment (values from host env only, never in
  repo/evidence/report), restart `substrate-mcp`, confirm
  `GET /healthz` 200 + embed plane reports tailnet model + swap-drill
  DRY-RUN only. Rollback if unhealthy: restore snapshot env, restart,
  loopback TEI serves alone.
- LLM off-peak APPROVED: read-only drain sampling on Mac (log growth,
  load, slot/process state), wait bounded (30 min window) for genuine
  drain/off-peak, then ONE streamed canary retry. NO Ollama/
  `llama-server` restart, NO kills/signals, NO new generation load,
  NO second retry.
- NOT approved: swap-drill `--apply`, production endpoint flip beyond
  additive plane config, LightRAG recreate/rebind, all 46-03
  checkpoints (archive, `PARITY_GATE` live, cutover, removal, storage).

Branch at Run 3 start: `feat/wave-d-toolkit` @ `674f3461` (HEAD moved
under parallel sessions; worked on current HEAD, no branch switch).
Service manager detected: systemd unit `substrate-mcp`, env file
`/etc/substrate/substrate.env` (mode 0600, no `SUBSTRATE_TEI_TAILNET_*`
keys present at start). Baseline `GET /healthz` = 200 before enrollment.

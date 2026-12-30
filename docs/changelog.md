# Changelog

Shipped changes, newest first. Each entry names the switch or command an operator uses. Commit hashes give the detail.

## 2026-12-30

### Warehouse charts keep their access across syncs

- `databend-sync.ts` no longer recreates the warehouse views on each run, which removed `superset_reader`'s `SELECT` and failed the Databend charts. It creates a missing view and applies definition changes with `ALTER VIEW`.
- After deploying, run `infra/superset/reader-grants.sql` once as the warehouse admin to restore the lost grants.

### Agents are told about the data plane, and search says what they may call

- With `SUBSTRATE_DATAPLANE` on, the MCP server sends `instructions` to every non-guest surface: what the data plane is for, and the calls for claiming files (CF-SWARM-20), handing off work, checking a deploy, filing test evidence and review findings.
- Each `dataplane_describe` search match carries `you_can` (create, actions, queries for the caller's role); features the caller can neither drive nor read rank lower, and features agents drive are found by what you would say you want to do.
- With `SUBSTRATE_NUDGES=on`, peers on your files are answered with a CF-SWARM-20 claim nudge. The presence nudges no longer suggest a `presence_publish` call that would erase your board.

### Data plane fixes

- Ledger, plane, corpus and substrate sweeps handle a bounded batch per run and continue where they stopped, so one large backlog no longer holds a sweep slot past 60 s.
- CF-MEMORY-05 no longer loops forever on a recall path with a cycle. A query refused on business grounds answers `dataplane.refused` or `dataplane.forbidden`, not `dataplane.unavailable`.
- CF-CORPUS-02 and CF-CORPUS-10 read document text from the planning roots and corpus mirrors when no repository registry is set. Set `SUBSTRATE_CORPUS_MIRROR_DIR` on the server if the watcher's mirrors are elsewhere.
- Collector and skills-sync reports are sent when something changed, or as a heartbeat, instead of on every pass.
- `bun packages/mcp-server/src/dataplane/callability-run.ts` calls every feature on scratch databases and fails on any internal error.

### The Delta runner resident starts turns that Delta accepts

- `delta thread create --start` refuses a thread the resident records, so no turn could start. A turn is now a subthread of a per-turn parent, started by a message from it. Probe a host with `delta-resident-run.ts --probe <owner>/<name>` (`docs/delta-rooms.md`).
- `SUBSTRATE_DELTA_RUNNER_MODEL` is ignored: a turn runs on the Delta account's default agent and model.

### Agents can search the data plane instead of listing it

- `dataplane_describe` takes `search` (and `limit`): a few plain words answer the best matching features with their actions and queries, where listing all of them costs tens of thousands of characters. With `SUBSTRATE_DATAPLANE` on, the brief of every non-guest surface names the search in one `data-plane:` line.

### The Delta runner resident no longer names an organization on its `--start` create

- The closing sequence proved against the real Delta 0.33.0 CLI that `thread create --start` refuses `--organization` at parse level ("'--start' cannot be used with '--organization'"), while the plain anchor create requires it. The resident's start create no longer passes it — the started thread inherits the anchor's organization. The test fake now models both parse-level refusals, so both create shapes are guarded by tests.

## 2026-12-29

### The Delta runner resident starts its turns in the same organization

- The resident's `thread create --start` passes `--organization` too, resolved exactly as the anchor's is: `SUBSTRATE_DELTA_ORG` when set, else the runner account's current organization. The anchor fix below covered only the first of the resident's two creates.

### The Delta runner resident creates its anchor thread in an organization

- Delta refuses `thread create --visibility` without `--organization`, so every resident turn would have failed. It now passes `SUBSTRATE_DELTA_ORG` when `delta-runner.env` sets it, and the runner account's current organization otherwise.

### The Anda Brain can require a token, and the SOON witness takes memos

- `ANDA_BRAIN_TOKEN`: a Brain with `ED25519_PUBKEYS` refused every call, and `/healthz` still showed it ready. The client now sends the token and shows the Brain unreachable when it is refused.
- The SOON testnet genesis also loads `Memo4`, which the v4 Solana CLI sends memos to. Regenerate an existing genesis (`infra/soon-testnet/README.md`).

### v1.23 verification gaps closed

- Claude Code, Codex, Cursor, Muse and Grok Build hosts can report tool receipts; each host is installed by its owner. A report that gets no answer, a 5xx or a 429 parks the redacted receipt and replays it after the next accepted one. `packages/projector/src/tool-capture-hook.ts --print-config <surface>` prints a host's hook config; `bun scripts/tool-capture-report.ts` lists captured, dropped, spooled and uncovered surfaces.
- With `SUBSTRATE_TOOL_RECEIPTS=on`, MCP-over-HTTP replies and audited REST calls also get a server receipt, dropped when the harness reports the same call. A receipt is stored once, under the writer token's surface, and counted in `substrate.receipts.{captured,duplicate,refused,dropped}`.
- With `SUBSTRATE_CONTEXT_WINDOW=on`, receipts and recall feed the agent context window.
- Data plane on: migration 82 keeps the live-state facts (`infra/vps/substrate-steering-exporter.service`), a failed SpacetimeDB mirror write shows as stale in `/healthz`, and `scripts/databend-sync.ts` also syncs receipts.
- `scripts/catalogue-waves.ts` writes the Plane payloads for the delivery waves; sending them needs owner approval.
- The unused loop clock and `SUBSTRATE_LOOP_CLOCK` are removed.

### Zero-knowledge proofs of hourly ledger roots on Solana devnet

- `SUBSTRATE_ZK_PROOF=on` (default off), with `SUBSTRATE_ZK_PROGRAM_ID` and `SUBSTRATE_ZK_PROVER`: `substrate-zk.timer` proves each anchored hour's root with SP1 and verifies it on devnet; `checkpoint_verify` reports `zk`. Setup: `docs/dataplane/ledger-proofs.md` (ADR 0034).
- This replaces the EXPchain leg: set `SUBSTRATE_EVM_ANCHOR=off`. `tools/expander-ledger-proof` is removed.

### SOON testnet as an operator-run witness

- `SUBSTRATE_SOON_ANCHOR=on` (default off) with `SUBSTRATE_SOON_GENESIS`: the anchor job mirrors each devnet memo to the private SOON testnet and `checkpoint_verify` reports `soon`. It never changes `status`.
- An existing SOON chain needs one genesis regeneration to load the Memo program (`infra/soon-testnet/README.md`).

### Anda Brain is wired beside the Nexus

- `SUBSTRATE_ANDA_BRAIN=shadow|enforce` with `ANDA_BRAIN_URL` mirrors Nexus observations into the Brain; `enforce` also serves its probe hits in recall. Off by default. `/healthz` shows `anda.brain`.
- `SUBSTRATE_ANDA_SLEEP=on` now runs Brain maintenance and records real settlement counts; without a Brain it registers no job, instead of recording a refusal every time.
- `ANDA_BRAIN_URL` no longer stands in for `ANDA_NEXUS_URL`: a host that set only `ANDA_BRAIN_URL` for the Nexus must rename it.
- Formation is no longer withheld because the Nexus has no settlement. See `docs/anda-brain.md` §3.6.
- The `memory forget` job now erases each entry's copy in the Brain (receipt layer `anda-brain`); it stays incomplete when the Brain is still forming or cannot verify that what it formed is gone.

### The Delta runner is a room and huddle resident

- New surface `delta` and a resident service (`substrate-delta-waker.service`): a room or huddle notice from a surface in `SUBSTRATE_DELTA_RUNNER_WAKE_FROM` starts one Delta agent turn on a sandboxed, unprivileged runner, and the answer is posted back. Off until `SUBSTRATE_DELTA_RUNNER=on`; set up with `infra/vps/enable-delta-runner.sh` (`docs/delta-rooms.md`).
- `substrate-delta-app.service` keeps root's Delta app online for rooms and huddles and replaces the root runner `delta-runner-substrate.service`.

### LightRAG returns as a knowledge graph beside the docs index (ADR 0035)

- `SUBSTRATE_DOCS_GRAPH=on` (default off): `docs_search` with `graph: true` returns `graph_context` (entities and relations), and a relational or causal `memory_search` carries `related` lines. No language model is called to read.
- `SUBSTRATE_DOCS_GRAPH_FEED=on` (default off): `packages/mcp-server/src/docs-graph-feed-run.ts` (`substrate-doc-graph-feed.timer`) sends changed pages to LightRAG. Run it once with `--seed` first; set `LIGHTRAG_EXTRACT_PROBE_URL` and `_MODEL`.
- `infra/vps/substrate-prod-lightrag.service` is shipped again and reads `/etc/substrate/lightrag.env`. `infra/vps/remove-lightrag.sh` is deleted.

### Data plane sweeps no longer stall the server

- Sweeps are spread over their period and at most three run at once. Before, about 300 started together every ten minutes and the server stopped answering for about 30 seconds. A sweep that hangs frees its slot after 60 seconds.
- Fixed the corpus yield-audit query, and the receipt archive sweep no longer reads `tool_call_receipts` while `SUBSTRATE_TOOL_RECEIPTS` is off.
- The audit-head sweep (CF-LEDGER-07) no longer walks the whole audit chain on the server's event loop: it commits the head from the writer's checkpoint and verifies the chain at most once a day on a worker thread, excusing the reviewed known breaks. Before, `/livez` could take 20 seconds.
- The dashboard drift sweep (CF-LAKEHOUSE-11) no longer fails when the `superset_reader` role cannot be read: dashboard drift is still recorded and the role is listed as unreadable.

## 2026-12-28

### Continuum data plane: 200 more features (phase 166)

- `dataplane_describe|get|act|query` now also serve loops, planning, corpus, recall, sessions, skills, collectors, planes, insights, identity, governance and operations. They are off until `SUBSTRATE_DATAPLANE=on`; a `SUBSTRATE_DATAPLANE_SURFACES` list must name them.
- With it on, the index also runs migrations 79 to 81, and `brief` with `since_trace_id` returns what changed since that brief.
- Holds and gates, each `off` (default), `shadow` or `enforce`: `SUBSTRATE_LOOP_RETRY_HOLD`, `SUBSTRATE_LOOP_BUDGET_HOLD`, `SUBSTRATE_PLANNING_WRITE_GATE`, `SUBSTRATE_PLANNING_LANDING_GATE`.
- Deploys: `SUBSTRATE_DEPLOY_FREEZE=report|enforce` checks for a deploy freeze before the swap. With the data plane on, `deploy-release.sh`, the release gate, off-box backup and runtime doctor report to it.
- Unit failures can raise an alert: install `substrate-alert@.service` and the `40-on-failure.conf` drop-ins in `infra/vps/`.
- New commands: `substrate session prune` and `substrate lessons cite <lesson id> --phase P`.

### Redpanda is deployed again

- The owner reversed the retirement. `infra/vps/substrate-prod-redpanda.service` runs a loopback broker for recall telemetry only (`SUBSTRATE_REDPANDA=shadow`); setup and rollback are in `infra/vps/README.md`. The plane roster has 13 planes.

### EVM anchoring can wait for its RPC

- `SUBSTRATE_EVM_ANCHOR=auto` waits for the RPC and pins the genesis on first contact.

### Fixes

- `POST /corpus/ingest` works for scoped operators.
- The document index skips linked worktrees.
- Events are parked, not dropped, when the chain tip cannot be read.
- The divergence sweep no longer queries missing tables.
- The SpacetimeDB presence mirror skips closed sessions.
- Audit custody accepts a reviewed list of known breaks (`bun scripts/audit-custody.ts breaks`), and the audit log takes a single-writer lock (`docs/mcp-audit.md`).

### SLO ratio objectives are judged over a rolling window

- `emit.success`, `lease.steal_rate` and `quarantine.rate` (and `admission.limited_rate`) on `GET /slo` count the last 24 hours, not every event since the checkpoint began, so an old outage stops breaching once it ages out. Each row's `detail` names the window. `SUBSTRATE_SLO_WINDOW_S` sets it; `0` restores the cumulative totals. Latency objectives are unchanged.

### Continuum data plane: the 200 catalogued features (owner request, phase 165)

- A feature engine serves the catalogue through `dataplane_describe|get|act|query`. It is off until `SUBSTRATE_DATAPLANE=on`; `SUBSTRATE_DATAPLANE_SURFACES` narrows it, and `SUBSTRATE_DATAPLANE_RUNNERS` names the surfaces allowed to report CI, window and scanner results.
- With it on, the index runs migrations 75 to 78; recall, rooms, steering delivery and dispatch apply the feature checks.
- Client switches: `SWARM_DATAPLANE_REMOTE` / `SWARM_DATAPLANE_TRIGGERS`, `ULTRATHINK_DATAPLANE`, `REALM_SUBSTRATE_DATAPLANE`, and `SUBSTRATE_CAPTURE_TOOLS` in harness hooks.
- Not live yet: the SNARK program and EVM registry deploys and the SpacetimeDB publish wait for the operator.

### All 12 data planes up (owner request)

- `/healthz.planeRoster` probes ClickHouse, Superset and Iceberg when read, so they show `up` or `down` instead of `unknown`.
- A TEI standby that cannot be reached no longer shows TEI as `down` while another member answers.
- LightRAG runs again for plane health only. Documents are still served by the Postgres document index (`SUBSTRATE_DOCS_BACKEND=index`).
- ClickHouse now runs as a loopback container on `127.0.0.1:28123` (`infra/vps/substrate-prod-clickhouse.service`, `SUBSTRATE_CLICKHOUSE=shadow`). Nothing treats it as the record.
- Superset runs again (compose in `/data/continuum/superset`), and Iceberg is live on the host's Polaris catalog and S3 store (`SUBSTRATE_ICEBERG=enforce`). Qdrant and Redpanda stay retired.

### claude-mem bridge service finds the user's tokens

- `claude-mem-service.ts install` names `~/.config/substrate/tokens` in the env file when it exists and no token is named, so a fresh install can write without a hand edit.

### claude-mem bridge: withhold what cannot be judged; name the owner to install

- An observation type that is not plain ASCII after folding, or longer than 500 characters, is withheld along with its session's summary.
- `claude-mem-service.ts install` now requires `--owner <name>`. `plan` still lists everything found.

### claude-mem: keep it distilling, and run the bridge as a service

- `bun packages/collectors/src/claude-mem-profile.ts apply | check` points claude-mem at an Ollama server you name (`SUBSTRATE_CLAUDE_MEM_LLM_URL`, `SUBSTRATE_CLAUDE_MEM_LLM_MODEL`) and fails a check when sessions are recorded but no note is written.
- `bun packages/collectors/src/claude-mem-service.ts plan | install [--enable]` runs the collector as a systemd user service, mapping projects from the folders' GitHub origins.
- Collector fixes: a `sensitive` observation type written with look-alike or invisible characters is now withheld; the instruction check also runs on a folded form of the text; summaries are withheld by the table they came from; the same repository spelled two ways in the project map is refused; database errors are redacted.

### Docs replies always carry `degraded` (Phase 145, breaking for typed consumers; NOT DELIVERED pending live proof, F-140)

> Status (feature-trace GAP-D02, 2026-12-30): the change described below is in this repository's code, but it is **not delivered** to production — delivery waits on the live proof (F-140). The present tense below describes the code, not a shipped release.

- `SearchReply.degraded` (`docs_search`) and `RagLightragResult.degraded` (`docs_lightrag_query`, MCP and REST) are now a required `boolean` — `false` on a healthy answer that previously omitted the field — instead of the old `degraded?: true`. External TypeScript consumers typed against `degraded?: true` who tested `degraded === undefined` for health must migrate to `degraded === false`. `/healthz.docs.degraded` is present in every state: while `unknown` (no search has run yet) or `off` with no search yet it is `false` (not-yet-known/off is not known-degraded; `state` distinguishes it), `true` only when the last search was not served whole, and while `off` it still carries the last search's `served_by`/`reason`/`at` when one ran. The internal `ScoredReply.degraded` in `scripts/docs-golden.ts` follows the same required-boolean shape; in-repo consumers already tested `degraded === true`, which is unchanged in meaning.

## 2026-12-24

### claude-mem collector (`packages/collectors/src/claude-mem.ts`)

- Reads a local [claude-mem](https://github.com/thedotmack/claude-mem) database (read-only) and forwards its observations and session summaries into governed memory as `fact` entries at the mapped repository's scope. Run it with `--once`, `--watch`, `--backfill` or `--dry-run`.
- Off until `SUBSTRATE_CLAUDE_MEM_PROJECTS` is set. It installs nothing and changes no agent's settings. Details in [`docs/claude-mem.md`](claude-mem.md).

### Stricter hosted endpoints (SWC-673, breaking for some configurations)

- `SUBSTRATE_INDEX_CLOUD_URL` on a hosted host needs `sslmode=verify-full`. `require` and `verify-ca` now refuse boot.
- A plaintext `TEI_URL` or Anda URL under a suffix in `SUBSTRATE_DB_CLOUD_SUFFIXES` now refuses boot in every endpoint policy. Use `https`, or take the host out of the list.
- Databend queries fail with `bad-response` on a redirect. Point `DATABEND_URL` at the final endpoint.
- A Postgres URL on a listed cloud host with an `ssl` or `tls` query parameter now counts as plaintext and refuses boot: Bun lets a later one override `sslmode`, up to turning TLS off. State the mode with `sslmode` alone.

### Dependency advisories: `basic-ftp` and `drizzle-orm` overridden

- `basic-ftp` is held at 6.2.6 (GHSA-c475-qrg2-pj4r, GHSA-5pm8-86m8-9m6r, GHSA-r4jh-29pc-gfqr) and `drizzle-orm` at 0.45.4 (GHSA-gpj5-g38j-94v9), by `overrides` in the root `package.json` (`bun.lock`) and in `packages/host/package.json` (its npm lock). Both sit outside what their dependents declare, so drop an override once the dependent accepts the fixed version itself. `bun test scripts/dependency-overrides.test.ts` loads each through its dependent, uses it, and holds the two lockfiles to the same version.
- `fast-uri`, `hono`, `@hono/node-server`, `ip-address` and `semver` moved to patched releases within their declared ranges.
- Their two accepted risks are removed from `.github/audit-accepted-risk.json`. `extract-zip` and `@mariozechner/pi-coding-agent` stay accepted: no patched release exists. Check with `bun scripts/audit-gate.ts`.

## 2026-11-14

### Claim refused while a prerequisite is open (SPE-5717)

- `graph_claim` is refused with reason `prerequisite-open` while a `requires` or `gated_by` prerequisite of the node is open. A prerequisite is open until its node is `completed`. The reply names it in `prerequisite`.
- A refused claim grants no lease and writes nothing: no index write, no event, no mirror. A holder's renewal is refused the same way while a prerequisite is open.
- `blocks` edges do not hold a claim.

### Cycles refused before the index write

- Cycles through any edge kind are refused before the index write.

### Operator all-markdown docs ingest: `substrate docs ingest-all` (707bc903, d2f573fe)

- Operator-run only. The CLI is the only entry. The server boot path never imports the job, and no timer runs it.
- Dry run is the default. It writes `report.json`, `summary.md` and `leave-out.json` to `--state-dir` and sends nothing. `--apply` is required to send pages. `--dry-run` and `--apply` exclude each other.
- With `--apply`, pages go to one LightRAG dataset per repo, from the dataset registry. Every page passes the ingest's own secret gate before it is sent.
- Refused pages are never sent. `leave-out.json` records each one by path, rule names and content hash only.
- Selection excludes milestone archives and symlinks, counts over-cap pages without reading them, and dedups raw copies within a group.
- Dot-named directories are skipped during group discovery and counted as `dot_dirs_skipped`. The walk still reads `.planning/` and `.github/`.
- Planning pages carry their checkout, so pages from a worktree pass the ingest guard.

### Planning pass switch: `SUBSTRATE_PLANNING_PASS` (4091a442)

- `on` is the default, and unset means `on`. Behaviour is unchanged.
- `off` suppresses the planning pass at boot, on the poll timer, and on planning events and requests. Nothing under `.planning/` is read or written for LightRAG.
- The checkouts and the dataset registry still derive from `SUBSTRATE_PLANNING_ROOTS`, so search and merge-trigger keep working. With the pass off, the all-markdown job is the only LightRAG writer.
- Accepted values are `on` and `off`, case- and space-insensitive. Any other value, blank included, refuses the planning settings with a typed error that names the variable. The value is never echoed.

### Secret gate narrowing: REDACTION and skill rules (699b8f7a, ca444014)

- The six REDACTION rules (assignment, authorization, password, password-env, api-key-lower, bearer) get shared placeholder guards, `_FILE`/`_PATH` key exemptions, env-reference guards and a fixed bearer word list. Separators that can cross a newline stay multi-line on this path, so a secret on the next line is still refused. A read-only classifier over dry-run hits removed no real-looking hit.
- Skill rules get the same narrowing: placeholder guards, `_FILE`/`_PATH` exemptions, env-reference guards, a backtick-identifier guard on uppercase assignment keys, and the fixed bearer word list. Separators stay line-local on the skill path.
- Fail-closed corrections:
  - Backticks are not placeholders on either path, so a backticked real value stays refused.
  - The authorization rule has no backtick exemption.
  - Placeholder run forms (`xxx`, `***`, `...`, `[REDACTED`) need a non-alphanumeric boundary. A real value that merely begins with one stays refused.

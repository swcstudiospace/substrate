# Configuration reference

Every environment variable read by TypeScript under `packages/` and `scripts/` (tests excluded), by plane. **Not covered: the Python dispatcher and the infra shell** (`infra/vps/*.sh`); a variable read only there (the dispatcher's `SUBSTRATE_DISPATCH_*` settings, the health-probe settings of the shell units, `BOOT_GATE` and `CI_ENABLED` in the CI workflow) has no row, except the few shell-read operator switches the registry lists on purpose (rows flagged SHELL: the two deploy-hook modes). **Generated** from `packages/mcp-server/src/flag-registry.ts` by `bun run config:reference`; do not edit it by hand (`bun run config:reference -- --check` exits 1 when it has drifted, and `config-reference.test.ts` runs that check). `flag-registry.test.ts` fails when that TypeScript reads a name the registry does not list, so a flag read there cannot ship undocumented; the scanner's remaining blind spots are listed in `flag-registry-scan.ts`.

How to read a row: **Default** is what the code uses when the variable is unset or invalid; **Unset** says what that means in practice; **Read by** is descriptive (the owning reader). **In `.env.example`** says whether `.env.example` carries a `NAME=` line (live or commented). Values are never shown for a secret reference: those variables hold credentials, and the reference names them only.

Which environment a name belongs in is part of the row: the server's shared env file, a unit drop-in (the sweep, the doctor, the watchdog) or a host/client environment. `docs/runbooks/flag-promotion.md` says when a policy flag is safe to flip; the table of promotion policies below is the registry's view of it.

## Identity, tokens and memory governance

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_ALLOW_ANONYMOUS` | toggle | none | 1 \| true \| yes \| 0 \| false \| no (case-insensitive; anything else is unset) | untokened callers are accepted only while no surface token is configured; 1 keeps them alongside tokens, 0 requires a bearer. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_OPERATOR_TOKENS` | secret-ref | none | comma separated tokens | no operator authority; each must also be a surface token. See `docs/memory-governance.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_MEMORY_REVIEW_TOKENS` | secret-ref | none | comma or space separated, 16+ characters | global memories, human-confirmed trust and quarantine release stay closed. See `docs/memory-governance.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_MEMORY_GRANTS` | string | none | JSON array of grants | only the default-deny RBAC policy; malformed entries are dropped with a warning. See `docs/memory-governance.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_HANDOFF_KEY` | secret-ref | none | signing key | signed handoffs are unavailable. See `docs/coordination.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_HANDOFF_KEY_ID` | string | k1 | key id | k1. See `docs/coordination.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_HANDOFF_KEY_PREV` | secret-ref | none | previous signing key | no previous key; packets signed under it stop verifying. See `docs/coordination.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_HANDOFF_KEY_PREV_ID` | string | k0 | key id | k0. See `docs/coordination.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEASE_TTL_SECONDS` | number | 900 | 30..86400 (clamped) | 900 s. See `docs/coordination.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEASE_REAP_INTERVAL_MS` | number | 30000 | whole ms: 0 disables, otherwise 1000..3600000 (out of range clamps; unparseable falls back to 30000) | 30000 ms: a lapsed lease is reaped within about one interval, with no coord_reap_leases call; 0 turns the automatic reap off and lapsed leases stay honoured lazily until someone asks. See `docs/coordination.md` | mcp-server/lease-sweeper.ts | yes |
| `SUBSTRATE_AUDIT_PATH` | path | none | absolute file path | no durable audit chain: the server boots with a warning and fail-closed tools refuse. See `docs/mcp-audit.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_AUDIT_ROLLOVER_BYTES` | number | none | positive integer bytes | the audit chain never rolls. See `docs/mcp-audit.md` | audit/log.ts | yes |
| `SUBSTRATE_TOKEN` | secret-ref | none | one bearer token | the client falls back to SUBSTRATE_TOKEN_FILE, then the tokens directory. See `docs/swarm-workspace.md` | cli/token.ts, host/substrate.ts, scripts | yes |
| `SUBSTRATE_TOKEN_FILE` | path | none | file holding one token | the client falls back to the tokens directory. See `docs/swarm-workspace.md` | cli/token.ts, host/substrate.ts | yes |
| `SUBSTRATE_TOKENS_DIR` | path | /etc/substrate/tokens | directory of per-surface token files | the default directory. See `docs/swarm-workspace.md` | cli/token.ts, host/substrate.ts | yes |
| `SUBSTRATE_REPO_SCOPES` | string | none | JSON object mapping each surface name to a list of owner/name repositories; a surface missing from it is granted none | scoping is off: every caller may address every repository, as before; set, every surface and every anonymous caller is refused any repository it is not granted, and a malformed value refuses the boot. See `docs/worktree-fleet-api.md` | mcp-server/config.ts, mcp-server/repo-scope.ts, cli/worktree | yes |
| `SUBSTRATE_REPO_ALLOWLIST` | string | none | JSON object mapping each session id to an object of owner/name repositories, each mapped to the environment variable name of its credential | empty: every session-scoped git operation is refused before git runs; a malformed value grants nothing and fails closed per operation. See `docs/config-reference.md` | mcp-server/repo-allowlist.ts, mcp-server/cross-repo-ops.ts | no |
| `SUBSTRATE_REPO_CREDENTIAL` | secret-ref | none | credential value, set only in the environment of one admitted git invocation | not set: the admitted git invocation runs without a repository credential. See `docs/config-reference.md` | mcp-server/repo-executor.ts | no |
| `SUBSTRATE_TOKEN_<SURFACE>` | secret-ref | none | comma or space separated bearer tokens, 16 characters or more | that surface has no token; with no surface token at all the server accepts untokened callers. See `docs/swarm-workspace.md` | mcp-server/config.ts | yes |

## Server, trackers and desktop

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_HOST` | string | 127.0.0.1 | bind address | loopback | mcp-server/config.ts | yes |
| `SUBSTRATE_PORT` | number | 7410 | port | 7410 | mcp-server/config.ts | yes |
| `SUBSTRATE_URL` | string | http://127.0.0.1:7410 | base URL | clients use the loopback default; a swarm workspace with it unset is off | cli, projector, scripts/doctor-runtime.ts | yes |
| `SUBSTRATE_PUBLIC_ORIGIN` | string | https://substrate.swcstudio.space | https origin | https://substrate.swcstudio.space | mcp-server/config.ts | yes |
| `SUBSTRATE_DESKTOP_SURFACES` | list | none | comma separated known surfaces | nobody may call desktop_run. See `docs/runbooks/desktop.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DESKTOP_DIR` | path | /var/lib/substrate/desktop | absolute path | the default; a relative value is refused with a boot warning. See `docs/runbooks/desktop.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_SKILLS_REPO` | string | swcstudiospace/agent-skills | owner/repo | the production skills library. See `docs/skills-propose.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_SKILLS_REMOTE_URL` | string | https://github.com/swcstudiospace/agent-skills.git | git remote URL | the production remote. See `docs/skills-propose.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_SKILLS_STATE` | path | /var/lib/substrate/skills | directory | the default state directory. See `docs/skills-propose.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_SKILLS_GH` | string | gh | gh binary | gh from PATH. See `docs/skills-propose.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_SKILLS_GOVERNANCE` | mode | off | off \| report \| enforce (case- and space-insensitive; anything else is off with a boot warning) | off: skills_propose records no registry row, nothing is filtered, and the skills projector makes no fetch (skills_approve and skills_list still exist). See `docs/runbooks/skills-governance.md` | mcp-server/config.ts, projector/skills-governance.ts | yes |
| `SUBSTRATE_WORKTREE_REGISTRY` | toggle | off | off \| on (case- and space-insensitive; anything else is off) | off: POST /worktrees/report, GET /worktrees and worktree_list answer 503 worktrees.disabled, nothing is stored and memory_brief carries no worktrees section; on: the same routes serve and a brief that names repo and session_id also lists other sessions' worktrees that touch files its own worktree touches (docs/live-steering.md). See `docs/worktree-fleet-api.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_WORKTREE_REGISTRY_TTL_S` | number | 1209600 | 60..31536000 whole seconds | 1209600 s (14 days): an accepted report deletes its own host's rows last seen longer ago than this. See `docs/worktree-fleet-api.md` | mcp-server/config.ts | yes |
| `LINEAR_API_KEY` | secret-ref | none | Linear API key | Linear sync is off | mcp-server/config.ts, host/sync.ts | yes |
| `LINEAR_API_URL` | string | https://api.linear.app/graphql | URL | the real API; the rehearsal points it at a loopback fake. See `docs/rehearsal.md` | mcp-server/config.ts | yes |
| `LINEAR_TEAM_ID` | string | none | Linear team id | the drill files no issue and records the would-be text in the receipt | scripts/monthly-backup-drill.ts | no |
| `NOTION_API_KEY` | secret-ref | none | Notion integration key | Notion sync is off | mcp-server/config.ts, host/sync.ts | yes |
| `NOTION_API_URL` | string | https://api.notion.com | URL | the real API; the rehearsal points it at a loopback fake. See `docs/rehearsal.md` | mcp-server/config.ts | yes |
| `NOTION_TASK_GRAPH_DS` | string | the repo's task-graph data source id | data source id | the built-in id | mcp-server/config.ts, host/sync.ts | yes |
| `HERMES_LINEAR_URL` | string | http://127.0.0.1:8792 | URL | the connector's loopback address | mcp-server/config.ts | yes |
| `SUBSTRATE_DOD_GATE_TIMEOUT_MS` | number | 35000 | positive integer ms | 35000 ms | mcp-server/config.ts | yes |
| `SUBSTRATE_LIVE_SESSION_LEASE_S` | number | 3600 | whole seconds 60..86400 (out of range clamps; non-integer or unparseable falls back) | 3600 s authoritative live-session lease; heartbeat every 300 s by default, and before expiry when configured below 600 s; independent of restart-cache TTL. See `docs/live-steering.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LOOP_EVENTORDER` | toggle | on | 1 \| true \| yes \| on (case- and space-insensitive; anything else is off) | off: the replay/accept path is byte-identical to before, no seq ordering; on: events are fed through the gap-aware orderer and returned in seq order, dead-lettered seqs listed, fail-open on orderer throw | mcp-server/loop-event-order-wire.ts | no |
| `SUBSTRATE_LOOP_FANOUT` | toggle | on | 1 \| true \| yes \| on (case- and space-insensitive; anything else is off) | off: the emit path is byte-identical to before, no loop fanout; on: an accepted loop.transition event is fanned out to the clock/firehose/graph/hotstate/notary writers after the primary emit, fail-open | mcp-server/loop-fanout-wire.ts | no |
| `SUBSTRATE_LOOP_GRAPHSEARCH` | toggle | on | 1 \| true \| yes \| on (case- and space-insensitive; anything else is off) | off: searchGraphGated answers searched false without running the search; on: blastRadius/shortestPath run for the requested query, fail-open with the error name on any throw | mcp-server/loop-graph-search-wire.ts | no |
| `SUBSTRATE_PLANNING_STEERING` | toggle | off | on \| off (1/0, true/false, yes/no; case- and space-insensitive; anything else refuses the steering settings with a typed error naming the variable) | off: steering is not enabled and no steering tool is registered; on: steering_queue and steering_acknowledge act only for an operator caller, steering_list is a read, and each write answers not-configured until an audit sink is injected | mcp-server/planning/steering.ts | yes |
| `SUBSTRATE_RECALL_INTENT` | toggle | off | 1 \| true \| yes \| on (case- and space-insensitive; anything else is off) | off: the recall fan-out is unchanged; on: the query's intent sets each recall source's share of the result budget, and a source whose share is zero is not called | mcp-server/config.ts | no |
| `SUBSTRATE_RECALL_CAUSAL` | toggle | off | 1 \| true \| yes \| on (case- and space-insensitive; anything else is off) | off: no because lines; on: memory_search entries with a source event gain because lines that are verified by hash, at most two hops, within a byte budget, and a broken link renders chain: broken | mcp-server/config.ts | no |
| `SUBSTRATE_PLANNING_STEERING_PRINCIPALS` | list | none | comma separated principal ids (letters, digits and . _ @ : -; 1 to 128 characters each; an empty entry is refused) | empty: every principal is refused, so no steering directive can be queued | mcp-server/planning/steering.ts | yes |
| `SUBSTRATE_PLANNING_STEERING_RATE_PER_MIN` | number | 10 | whole number 1..1000 (not an integer or out of range: refused with a typed error naming the variable) | 10 directives per minute per target session | mcp-server/planning/steering.ts | yes |
| `SUBSTRATE_PLANNING_STEERING_ACK_TTL_S` | number | 86400 | whole seconds 60..2592000 (not an integer or out of range: refused with a typed error naming the variable, and the steering tools answer misconfigured) | 86400 s (one day): a directive nobody acknowledged by then is closed as declined with reason timeout, audited, and no longer offered to its session | mcp-server/planning/steering.ts | yes |
| `SUBSTRATE_PLANNING_STEERING_EXPIRY_SWEEP_S` | number | 60 | whole seconds 1..3600 (not an integer or out of range: refused with a typed error naming the variable, and the steering tools answer misconfigured) | 60 s between expiry passes; the pass runs only while steering is on with the audit table enabled | mcp-server/planning/steering.ts | yes |
| `SUBSTRATE_PLANNING_STEERING_IDEMPOTENCY_TTL_S` | number | 86400 | whole seconds 60..2592000 (not an integer or out of range: refused with a typed error naming the variable, and the steering tools answer misconfigured) | 86400 s (one day): a keyed steering queue replays its original reply within that window; past it the same key is a new command (UNREAD: no code reads it today) | mcp-server/planning/steering.ts | yes |
| `SUBSTRATE_PLANNING_STEERING_IDEMPOTENCY_CAP` | number | 10000 | whole number 1..1000000 (not an integer or out of range: refused with a typed error naming the variable, and the steering tools answer misconfigured) | 10000 keyed queues kept; at the cap the oldest is forgotten first (UNREAD: no code reads it today) | mcp-server/planning/steering.ts | yes |
| `SUBSTRATE_LOOP_WAVES` | toggle | on | 1 \| true \| yes \| on (case- and space-insensitive; anything else is off) | off: planWavesGated plans nothing and never calls execute, answering planned false with no waves; on: the graph is layered into waves by planWaves and each wave runs in order through the injected execute, fail-open on a cycle | mcp-server/loop-wave-wire.ts | no |
| `SUBSTRATE_STEERING_WAIT_MAX_MS` | number | 30000 | 1000..120000 (out of range clamps; unparseable falls back) | 30000 ms: the longest GET /steering/wait holds one request before it answers 204; a longer timeout_ms is clamped to it and the answer reports the wait it got. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `RAILWAY_API_TOKEN` | secret-ref | none | Railway API token, sent as a bearer token to the public API | every railway_* tool reports unconfigured and the writes refuse before any request. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `SUBSTRATE_RAILWAY_WRITES` | toggle | off | on | off: railway_scale and railway_deploy refuse with writes-disabled before any request; on still needs an operator and an approval reference. See `docs/data-planes.md` | mcp-server/railway.ts | yes |

## Event ledger (GreptimeDB) and anchors

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_RECONCILE_GRAPHS` | list | none | comma separated graph ids, at most 50; an empty entry is refused at boot | no graph pair is compared; the scheduled run reports the pairs as not run, and its exit is the forget pair's alone. See `docs/config-reference.md` | mcp-server/cross-layer-reconcile-run.ts | no |
| `GREPTIME_URL` | secret-ref | none | HTTP SQL base URL | no ledger: events are not recorded and claims are not withdrawn for it. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `GREPTIME_USER` | secret-ref | none | user | unauthenticated ledger calls. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `GREPTIME_PASSWORD` | secret-ref | none | password | unauthenticated ledger calls. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `GREPTIME_DB` | string | public | database name | public. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_ALLOW_DEDUPLICATING_LEDGER` | toggle | false | 1 \| true \| yes (case-insensitive; anything else is off) | appends are refused unless agent_events is provably in append_mode. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_CLAIM_REQUIRE_LEDGER` | toggle | on when a ledger is configured | 1 \| true \| yes \| 0 \| false \| no (case-insensitive; anything else is unset) | a claim whose event did not reach the ledger is withdrawn when a ledger is configured. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_CHAIN_CACHE` | toggle | on | 0 \| false \| no turns it off | chain-tip cache on. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_CHAIN_CACHE_MAX` | number | 10000 | 1..1000000 | 10000 sessions. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_CHAIN_LOOKBACK_DAYS` | number | 30 | 1..3650 | 30 days. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_WRITE_PROBE_S` | number | 60 | 0..86400 (0 never probes) | 60 s. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_BUFFER_PATH` | path | none | file path | memory-only event buffer: a restart loses what is parked (shutdown dead-letters it). See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_BUFFER_MAX` | number | 1000 | positive integer | 1000 parked events; over it a new event goes straight to the dead-letter store. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_BUFFER_MAX_ATTEMPTS` | number | 10 | positive integer | 10 write attempts per event, the live one included, before it is dead-lettered. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_DEAD_LETTER_PATH` | path | none | file path | memory-only dead-letter store: its records are lost at exit (their count is named on stderr at shutdown). See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_DEAD_LETTER_MAX` | number | 10000 | positive integer | 10000 records; over it the oldest is evicted and named on stderr. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_EVENT_BUFFER_MAX` | number | 256 | positive integer | 256 entries (read only while the buffer is on) (UNREAD: no code reads it today). See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_EVENT_BUFFER_PATH` | path | none | file path | buffer off: a failed write answers stored: false, as before (UNREAD: no code reads it today). See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_EVENT_BUFFER_MAX_ATTEMPTS` | number | 10 | positive integer | 10 attempts (read only while the buffer is on) (UNREAD: no code reads it today). See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_EVENT_BUFFER_BACKOFF_MS` | number | 1000 | positive integer ms | 1000 ms (read only while the buffer is on) (UNREAD: no code reads it today). See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_EVENT_BUFFER_BACKOFF_CAP_MS` | number | 60000 | positive integer ms | 60000 ms (read only while the buffer is on) (UNREAD: no code reads it today). See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_EVENT_DEAD_LETTER_PATH` | path | none | file path, required while SUBSTRATE_EVENT_BUFFER_PATH is set | no dead-letter file: boot refuses while the buffer is on (UNREAD: no code reads it today). See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_TTL` | string | none | Greptime duration (180d, 4320h, 1h30m) | no ALTER: retention is left as the table has it; a malformed value refuses to boot. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_MAX_UNCOVERED_HOURS` | number | 2 | 0..100000 | 2 hours. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_ARCHIVE_DIR` | path | none | off-box mount | substrate ledger archive refuses by name unless --out is given. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_ARCHIVE_ALLOW_ROOTFS` | toggle | false | 1 \| true \| yes (case-insensitive; anything else is off) | an archive on the root filesystem is refused. See `docs/greptime-ledger.md` | mcp-server/ledger-run.ts, index-archive.ts | yes |
| `SUBSTRATE_LEDGER_DIVERGENCE` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: no anchored hour's heads are read and no fabric.alert.ledger alert is enqueued; on: each checked hour's Greptime, Timescale and devnet heads are compared, and a divergence enqueues one alert through the outbox when the outbox is wired | mcp-server/config.ts | no |
| `SUBSTRATE_LEDGER_ARCHIVE_GATE` | toggle | off | on \| off | off: the ledger TTL step runs without a verified-manifest gate | mcp-server/greptime.ts | no |
| `SUBSTRATE_LEDGER_ARCHIVE_BUCKET` | string | none | S3 bucket name | the archive gate refuses the ledger TTL step while SUBSTRATE_LEDGER_ARCHIVE_GATE=on | mcp-server/config.ts | no |
| `SUBSTRATE_LEDGER_ARCHIVE_PREFIX` | string | ledger-archive/ | relative S3 key prefix | ledger-archive/ is the archive key prefix | mcp-server/config.ts | no |
| `SOLANA_RPC_URL` | string | https://api.devnet.solana.com | URL | public devnet | mcp-server/config.ts | yes |
| `SOLANA_ANCHOR_KEYPAIR` | path | none | keypair file path | the hourly anchor job is not configured | mcp-server/config.ts | yes |
| `SOLANA_ANCHOR_PUBKEY` | string | none | public key | anchors are not verified against a key | mcp-server/config.ts | yes |
| `SUBSTRATE_ANCHOR_SIGNER_SET` | string | none | JSON array of up to 16 signer entries {pubkey, valid_from_ms, valid_until_ms or null, label} | the verifier's signer set starts from SOLANA_ANCHOR_PUBKEY alone (valid from the epoch, no end); a malformed value makes checkpoint_verify and memory_verify answer unverified, never an empty set. See `docs/runbooks/anchor-signer-rotation.md` | mcp-server/config.ts | yes |
| `SOLANA_CLI` | path | the solana CLI install path | binary | the built-in path | mcp-server/config.ts | yes |
| `SUBSTRATE_LOOP_ANCHOR` | toggle | on | 1 \| true \| yes \| on (case-insensitive; anything else is off) | off: submitAnchorBatch never calls the submitter and answers dryRun: true; on: one gate batch anchors per call through the memo path. See `docs/config-reference.md` | mcp-server/loop-anchor-submit.ts | no |
| `SUBSTRATE_VERIFY_TIMEOUT_MS` | number | 30000 | positive ms | 30000 ms | mcp-server/config.ts | yes |
| `SUBSTRATE_EVENT_IDEMPOTENCY` | mode | off | off \| accept \| enforce (case- and space-insensitive; anything else is off with a boot warning) | off: POST /events ignores idempotency_key and the x-substrate-replay header; nothing is stored and responses are unchanged. See `docs/greptime-ledger.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LEDGER_SOURCE` | mode | dual | dual \| timescale (case-insensitive, trimmed; anything else is dual) | dual: ledger reads go to GreptimeDB and the TimescaleDB index serves only its own queries | mcp-server/ledger-source.ts | no |

## Index (Postgres) and memory lifetime

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_NATS` | mode | off | off \| shadow \| enforce | off: no NATS connection opens, no relay runs, and the nats status row reads unknown | mcp-server/planes/nats.ts | no |
| `SUBSTRATE_FABRIC_OUTBOX` | toggle | off | on \| off | off: the lease writer enqueues nothing, and no outbox relay runs | mcp-server/service.ts | no |
| `SUBSTRATE_NATS_URL` | string | unset | nats:// (loopback hosts only) or tls:// URL with a host | required while SUBSTRATE_NATS is shadow or enforce, and boot refuses without it or with a non-loopback nats:// URL; ignored while SUBSTRATE_NATS is off | mcp-server/config.ts | no |
| `SUBSTRATE_QDRANT` | mode | off | off \| shadow \| enforce | off: no Qdrant connection opens, nothing is sent, and the qdrant status row reads unknown | mcp-server/planes/qdrant.ts | no |
| `SUBSTRATE_QDRANT_URL` | string | unset | https:// URL with a host, or http:// with a loopback host only | required while SUBSTRATE_QDRANT is shadow or enforce, and boot refuses without it or with a plaintext non-loopback URL; ignored while off | mcp-server/planes/qdrant.ts | no |
| `SUBSTRATE_QDRANT_API_KEY` | secret-ref | unset | API key, sent as the api-key header to Qdrant | no api-key header is sent; ignored while SUBSTRATE_QDRANT is off | mcp-server/planes/qdrant.ts | no |
| `SUBSTRATE_REDPANDA` | mode | off | off \| shadow \| enforce | off: no Redpanda HTTP Proxy connection opens, nothing is sent, and the redpanda status row reads unknown | mcp-server/planes/redpanda.ts | no |
| `SUBSTRATE_REDPANDA_PROXY_URL` | string | unset | https:// URL with a host, or http:// with a loopback host only (the Redpanda HTTP Proxy) | required while SUBSTRATE_REDPANDA is shadow or enforce, and boot refuses without it or with a plaintext non-loopback URL; ignored while off | mcp-server/planes/redpanda.ts | no |
| `SUBSTRATE_CLICKHOUSE` | mode | off | off \| shadow \| enforce | off: no ClickHouse connection opens, nothing is sent, and the clickhouse status row reads unknown | mcp-server/planes/clickhouse.ts | no |
| `SUBSTRATE_CLICKHOUSE_URL` | string | unset | https:// URL with a host, or http:// with a loopback host only (the ClickHouse HTTP interface) | required while SUBSTRATE_CLICKHOUSE is shadow or enforce, and boot refuses without it or with a plaintext non-loopback URL; ignored while off | mcp-server/planes/clickhouse.ts | no |
| `SUBSTRATE_CLICKHOUSE_USER` | string | unset | ClickHouse user name | no authorization header is sent; ignored while SUBSTRATE_CLICKHOUSE is off | mcp-server/planes/clickhouse.ts | no |
| `SUBSTRATE_CLICKHOUSE_PASSWORD` | secret-ref | unset | ClickHouse password, sent in a basic-auth header | an empty password is sent with the user; ignored while SUBSTRATE_CLICKHOUSE is off | mcp-server/planes/clickhouse.ts | no |
| `SUBSTRATE_VECTOR_SYNC` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: no memory entry is embedded or upserted into Qdrant and the sync cursor never moves | mcp-server/embedding-sync.ts | no |
| `SUBSTRATE_CDC_RELAY` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: the outbox relay does not publish to Redpanda | mcp-server/cdc-relay.ts | no |
| `SUBSTRATE_DATAPLANE_ROUTER` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: every data class keeps its fixed route and no plane state is consulted | mcp-server/dataplane-router.ts | no |
| `SUBSTRATE_RECALL_HYBRID` | mode | off | off \| shadow \| enforce (a bad value refuses boot) | off: no vector search runs; shadow computes the fused order and counts what it would add, serving the caller's own answer; enforce appends up to five vector-only entries the caller may see | mcp-server/recall-enhance.ts | no |
| `SUBSTRATE_RECALL_RERANK` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: entries keep the index order; on: they are reordered by fused rank and per-kind feedback utility (MF26 decay state; no feedback means no change) | mcp-server/recall-enhance.ts | no |
| `SUBSTRATE_RECALL_EXPAND` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: the vector leg embeds the query as typed; on: up to three Nexus concept names are appended first (Nexus down means none) | mcp-server/recall-enhance.ts | no |
| `SUBSTRATE_RECALL_EXPLAIN` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: the reply carries no trace; on: it carries a trace of each entry's per-source rank contributions and rerank move | mcp-server/recall-enhance.ts | no |
| `SUBSTRATE_RECALL_FEEDBACK` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: memory_feedback is refused feedback-disabled and recall ids are not recorded | mcp-server/config.ts | no |
| `SUBSTRATE_RECALL_DECAY` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: memory search ranks by plane score with no utility-driven decay and reads no recall_decay_state | mcp-server/config.ts | no |
| `SUBSTRATE_MEMORY_HEALTH` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: the memory health scorecard reads no bank counts and reports disabled | mcp-server/config.ts | no |
| `SUBSTRATE_PG_URL` | secret-ref | none | postgres URL | no index: graph, memory and brief sources are unavailable. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_PG_POOL_MAX` | number | 8 | 1..50 (clamped) | 8 | mcp-server/index-store.ts | yes |
| `SUBSTRATE_PG_CONNECT_TIMEOUT_MS` | number | 2000 | 200..60000 (clamped) | 2000 ms | mcp-server/index-store.ts | yes |
| `SUBSTRATE_PG_STATEMENT_TIMEOUT_MS` | number | 5000 | 0..600000 (0 = server default) | 5000 ms | mcp-server/index-store.ts | yes |
| `SUBSTRATE_PG_IDLE_TIMEOUT_S` | number | 300 | 0..86400 (0 = never) | 300 s | mcp-server/index-store.ts | yes |
| `SUBSTRATE_MEMORY_EXPIRY` | mode | report | report \| enforce | report: expired entries are served tagged and counted; anything else is report with a boot warning. See `docs/memory-governance.md` | mcp-server/memory-policy.ts, index-sweep.ts | yes |
| `SUBSTRATE_MEMORY_LIFECYCLE` | mode | report | report \| off | report: the sweep prints lifecycle candidate ids and document ids and deletes nothing; off skips that read; anything else is report with a boot warning. See `docs/memory-governance.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_HASH_VERSION` | mode | v1 | v1 \| v2 | v1: today's hash preimage; anything else that is not v2 is v1, and an unrecognised non-empty value warns at boot. See `docs/memory-governance.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_INDEX_SWEEP` | mode | dry-run | dry-run \| apply \| off | dry-run: report what the documented retention would remove, delete nothing; anything unrecognised is dry-run. See `docs/memory-governance.md` | mcp-server/index-sweep.ts | yes |
| `SUBSTRATE_SWEEP_GRAPHS_DAYS` | number | 90 | 1..3650 | 90 days. See `docs/memory-governance.md` | mcp-server/index-sweep.ts | yes |
| `SUBSTRATE_SWEEP_SUPERSEDED_DAYS` | number | 90 | 1..3650 | 90 days. See `docs/memory-governance.md` | mcp-server/index-sweep.ts | yes |
| `SUBSTRATE_SWEEP_DERIVED_WRITES_DAYS` | number | 7 | 1..3650 | 7 days. See `docs/memory-governance.md` | mcp-server/index-sweep.ts | yes |
| `SUBSTRATE_SWEEP_EXPLICIT_WRITES_DAYS` | number | 30 | 1..3650 | 30 days. See `docs/memory-governance.md` | mcp-server/index-sweep.ts | yes |
| `SUBSTRATE_SWEEP_REVIEWS_DAYS` | number | 30 | 1..3650 | 30 days. See `docs/memory-governance.md` | mcp-server/index-sweep.ts | yes |
| `SUBSTRATE_SWEEP_QUARANTINE_DAYS` | number | 30 | 1..3650 | 30 days. See `docs/memory-governance.md` | mcp-server/index-sweep.ts | yes |
| `SUBSTRATE_SWEEP_BATCH` | number | 500 | 1..5000 | 500 rows per DELETE. See `docs/memory-governance.md` | mcp-server/index-sweep.ts | yes |
| `SUBSTRATE_INDEX_ARCHIVE_DIR` | path | none | dedicated mount | substrate index archive refuses by name and writes nothing; the index.archive.age row is absent. See `docs/runbooks/index-archive.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_INDEX_ARCHIVE_MAX_AGE_H` | number | none | hours | the index.archive.age row is report-only. See `docs/runbooks/index-archive.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_INDEX_ARCHIVE_MAX_SECONDS` | number | 900 | 10..86400 | 900 s. See `docs/runbooks/index-archive.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_INDEX_ARCHIVE_MAX_BYTES` | number | 1073741824 | 1 MiB..1 TiB | 1 GiB. See `docs/runbooks/index-archive.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_INDEX_ARCHIVE_ALLOW_ROOTFS` | toggle | false | 1 \| true \| yes (case-insensitive; anything else is off) | an archive on the root filesystem is refused. See `docs/runbooks/index-archive.md` | mcp-server/index-archive.ts | yes |
| `SUBSTRATE_INDEX_SCRATCH_URL` | secret-ref | none | scratch postgres URL | substrate index restore needs --scratch. See `docs/runbooks/index-archive.md` | mcp-server/index-run.ts | yes |
| `SUBSTRATE_INDEX_TUNE` | mode | off | off \| apply (anything but apply is off) | off: no storage tune; anything but apply is off. See `docs/runbooks/index-archive.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE` | toggle | off | on \| off (1/0, true/false, yes/no; anything else is off) | off: migrate() creates no planning_steering_audit table, so steering audit writes fail closed until an operator turns it on | mcp-server/planning/steering-store.ts | yes |
| `SUBSTRATE_STEERING_SESSIONS_TABLE` | toggle | off | on \| off (1/0, true/false, yes/no; anything else is off) | off: migration 37 remains unselected; on: preserve its historical optional steering_sessions schema selection only. Runtime cache removed; never grants live authority. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_MEMORY_RECEIPTS` | mode | off | off \| on (case- and space-insensitive; anything else is off) | off: migration 66 is not applied, no receipt store is built and a memory write makes no receipt call; on: migration 66 creates memory_receipts at boot and each accepted, verified memory write records one receipt, fail-closed (a store failure is answered denied with receipt.failed, never silently accepted); the status surface reports receipts unavailable while the table is missing | mcp-server/config.ts | no |
| `SUBSTRATE_INDEX_VOLUME_BYTES` | number | none | bytes | no capacity runway row (the ceiling is unknown). See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_PLANNING_ROOTS` | list | none | comma separated absolute checkout paths (entries are trimmed and blank ones dropped; a relative or duplicate entry refuses the whole list) | planning plane disabled: nothing under .planning/ is read and no default path exists | mcp-server/planning/config.ts | yes |
| `SUBSTRATE_PLANNING_PRESENCE_TTL_S` | number | 90 | 1..86400 | 90 s: a session with no heartbeat for longer is stale | mcp-server/planning/config.ts | yes |
| `SUBSTRATE_PLANNING_MAX_FILES` | number | 500 | 1..10000 | 500 documents per planning index; the rest are counted as truncated | mcp-server/planning/config.ts | yes |
| `SUBSTRATE_PLANNING_MAX_BYTES` | number | 262144 | 1024..4194304 | 256 KiB per document; a larger document is an error record | mcp-server/planning/config.ts | yes |
| `SUBSTRATE_PLANNING_CHECKPOINT_DIR` | path | none | absolute directory path | checkpoints stay in memory, and planning_status reports them as not durable | mcp-server/planning/config.ts | yes |
| `SUBSTRATE_PLANNING_SCAN_INTERVAL_MS` | number | 15000 | 1000..3600000 | 15000 ms between planning observer scans; a change is seen within one interval | mcp-server/planning/config.ts | yes |
| `SUBSTRATE_PLANNING_BASELINE_DIR` | path | none | absolute directory path | the observer baseline stays in memory: the first scan after a restart is a baseline, so a change made while the process was down is not published | mcp-server/planning/baseline-store.ts | yes |
| `SUBSTRATE_PLANNING_LIVENESS_INTERVAL_MS` | number | 0 | whole milliseconds 0..3600000 (0 refreshes on every scan; the interval never exceeds a third of the presence window; not an integer or out of range: refused with a typed error naming the variable) | 0: a quiet checkout refreshes its presence record on every scan, so a long-idle session stays active while its process runs | mcp-server/planning/observer.ts | yes |
| `SUBSTRATE_CONTEXT_MATRIX_WRITE` | toggle | off | on | off: gates Context Matrix candidate writes (insertContextCandidate and acceptContextCandidate); off by default, so insertContextCandidate returns disabled and acceptContextCandidate returns false with no query (UNREAD: no code reads it today) | mcp-server/index-store.ts | no |
| `SUBSTRATE_LOOP_CLOCK` | toggle | on | on \| off (1/0, true/false, yes/no; anything else is off) | off: live loop-transition writes are skipped and insertClockEvent returns applied false without touching the store; on: each transition is inserted into loop_transitions (Timescale hypertable) via a parameterized query, and a store error fails open as applied false with the error name. See `docs/config-reference.md` | mcp-server/loop-clock-write.ts | no |
| `SUBSTRATE_MEMORY_REFLECT` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: no consolidation pass runs and no timer starts; on: one daily pass writes an observation per scope for the previous UTC day's decision and fact memories, through the governed write path (MF9). See `docs/memory-governance.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_MEMORY_ADMISSION` | mode | off | off \| shadow \| enforce (case- and space-insensitive; anything else is off) | off: no decision is made and the write path is unchanged; shadow scores each new memory write (novelty x salience x source trust) and records the decision on the reply and in its audit event, changing no write; enforce also refuses a write that scores below the reject threshold as denied (admission.rejected), and writes admit and defer as off does (MF24). See `docs/config-reference.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_MEMORY_CONTRADICTIONS` | mode | off | off \| shadow \| enforce (case- and space-insensitive; anything else is off) | off: nothing is read or written; shadow logs the conflicting pairs it finds and writes nothing; enforce revises each older conflicting assertion in Anda with a supersession marker and marks it superseded_by in the brief, and never deletes (MF11). See `docs/memory-governance.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LESSONS` | mode | off | off \| shadow \| enforce (case- and space-insensitive; anything else is off) | off: nothing is read or written; shadow distills and scores each lesson and records what would be written, writing nothing; enforce writes each lesson through the governed gate, superseding a standing lesson under the same subject instead of duplicating it (MF30) | mcp-server/lessons.ts, mcp-server/config.ts | no |

## Cache (loopback redis)

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_RECALL_SEMANTIC_CACHE` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: no query is embedded for caching; on: a near-identical query (same surface, scope, limit and write epoch, cosine at or above 0.985) is answered from a 60 s in-process cache | mcp-server/recall-enhance.ts | no |
| `SUBSTRATE_RECALL_NEGATIVE` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: every search runs its fan-out; on: a repeat of a query that found nothing (same surface, scope and write epoch, within 60 s) skips it | mcp-server/recall-enhance.ts | no |
| `SUBSTRATE_RECALL_BANDIT` | mode | off | off \| shadow \| enforce (case- and space-insensitive; anything else is off) | off: the static source mix is served and no outcome moves the bandit state | mcp-server/config.ts | no |
| `SUBSTRATE_RECALL_BANDIT_FLOOR` | number | 0.05 | a number in 0..1 | 0.05; under enforce each source keeps at least this share, capped at one fifth for the five sources | mcp-server/config.ts | no |
| `SUBSTRATE_RECALL_BANDIT_MIN_SAMPLES` | number | 30 | a non-negative integer | 30 outcomes per intent before the bandit may move its mix; no outcome at all always serves the static mix | mcp-server/config.ts | no |
| `SUBSTRATE_CACHE_ADAPTIVE` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: every entry keeps its class TTL, no telemetry is read or written, and no entry carries an expiry | mcp-server/config.ts | no |
| `SUBSTRATE_RECALL_PREFETCH` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: no follow-up transition is learned and nothing is published on fabric.learn.prefetch | mcp-server/config.ts | no |
| `DRAGONFLY_URL` | string | none | loopback redis URL | no cache; a non-loopback URL is refused with a boot warning. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_CACHE` | toggle | on when DRAGONFLY_URL is set | 0 \| false \| no turns it off | on when the URL is set; anything else is unset. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_CACHE_COMMAND_TIMEOUT_MS` | number | 250 | positive ms | 250 ms | mcp-server/config.ts | yes |
| `SUBSTRATE_CACHE_CONNECT_TIMEOUT_MS` | number | 250 | positive ms | 250 ms | mcp-server/config.ts | yes |
| `SUBSTRATE_DB_ENDPOINT_POLICY` | mode | warn | warn \| enforce (case- and space-insensitive; unset or blank is warn; anything else refuses boot) | warn: a direct GREPTIME_URL, SUBSTRATE_PG_URL or DRAGONFLY_URL is reported at boot and the service runs as before. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DB_PROXY_ALLOW` | list | none | comma-separated host:port entries (host lowercased, port 1 to 65535) | no proxy entries: only loopback endpoints are non-direct. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_CACHE_SWR` | mode | shadow | off \| shadow \| enforce | shadow: count would_serve_stale, serve the live brief exactly as before. See `docs/data-planes.md` | mcp-server/config.ts, cache.ts | yes |
| `SUBSTRATE_CACHE_SWR_WINDOW_S` | number | 30 | 1..300 | 30 s. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_CACHE_PRELOAD` | toggle | off | on \| off | off: no preload timer, no compose, no request counting. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_CACHE_PRELOAD_TOP` | number | 3 | 1..20 | 3 repos per tick. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_CACHE_PRELOAD_S` | number | 300 | 10..3600 | 300 s. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_EVENT_BUS` | toggle | off | on \| off (case- and space-insensitive; anything else refuses boot naming the variable) | off: no pub/sub connection and /events/stream reads the ledger on its poll only; on without DRAGONFLY_URL, or with a refused URL, is off with a boot log line. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_EMBED_CACHE` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: every embed goes to TEI and nothing is read from or written to the emb cache class. See `docs/embedding-fabric.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_EMBED_CACHE_TTL_S` | number | 604800 | 60..2592000 seconds (clamped) | 604800 s (one week); every written entry carries it. See `docs/embedding-fabric.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LOOP_CACHE` | toggle | on | on \| off (case- and space-insensitive; anything else is off) | off: graph_frontier answers from the projected truth exactly as before, and never reads or writes the frontier hint cache; on: a fresh hint is served and a stale or missing hint is replaced from truth (cache errors fall back to truth) | mcp-server/loop-graph-query.ts | no |
| `SUBSTRATE_DRAGONFLY_GATE` | mode | off | off \| enforce (case- and space-insensitive; unset or blank is off; anything else refuses boot naming the variable) | off: the DG-1a verdict is advisory only; the read-through cache serves exactly as before. See `docs/data-planes.md` | mcp-server/config.ts, cache.ts | yes |
| `SUBSTRATE_CACHE_BUMP_SCOPE` | mode | legacy | legacy \| narrow (case- and space-insensitive; anything else is legacy, named at boot) | legacy: a Hindsight retain or outbox replay bumps the memory generation (flushes every brief and search, twice per forwarded write) and a heartbeat flushes graph-scoped briefs. See `docs/data-planes.md` | mcp-server/config.ts | yes |

## Brief and recall-in-the-brief

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_REALM_STATE_DIR` | path | none | Realm state directory path | no realm line in the brief | mcp-server/config.ts | yes |
| `SUBSTRATE_BRIEF_SESSIONS` | toggle | off | on \| off (1/0, true/false, yes/no; anything else is off) | off: the brief carries no sessions, steering or handoffs section and is byte-identical to before, and the session_context tool and GET /session/context refuse with session-context.disabled; on: those sections are appended live to every full brief (under the brief's own deadline) and the digest is served. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_SESSION_SNAPSHOT` | toggle | off | on \| off (1/0, true/false, yes/no; anything else is off) | off: the session_snapshot tool refuses with session-snapshot.disabled and reads nothing; on: the read-only multi-worktree snapshot digest is served, gated by the repo allowlist and labeled with freshness and degradation. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_BRIEF_BUDGET_MS` | number | 1200 | 0 = no deadline | 1200 ms. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_BRIEF_RECENT_WINDOW_DAYS` | number | 30 | positive integer | 30 days. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_BRIEF_SNAPSHOT_TTL_S` | number | 3600 | 0 = no snapshots | 3600 s. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_HEALTHZ_CACHE_MS` | number | 5000 | 0 = recompute per call | 5000 ms. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_HEALTHZ_INDEX_CAPACITY_MEMO_S` | number | 0 | 0..300 whole seconds (a fraction is floored with a boot warning; above 300 is capped at 300 with a boot warning; negative or not a number is 0 with a boot warning) | 0: the index size report (capacity.index) is measured on every computed /healthz body. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_BRIEF_GRAPH_READ` | mode | full | full \| lite (case- and space-insensitive; anything else is full, named at boot) | full: a graph-scoped brief reads its graph with four serial statements. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_BRIEF_PROFILE` | mode | shadow | off \| shadow \| enforce | shadow: build the compact text, record bytes saved, serve the full text; anything else is shadow with a boot warning. See `docs/grok-bot.md` | mcp-server/brief-profile.ts | yes |
| `SUBSTRATE_BRIEF_PROFILE_SURFACES` | list | grok-bot,grok-build | comma or space separated known surfaces | grok-bot and grok-build; unknown names are ignored with a boot warning. See `docs/grok-bot.md` | mcp-server/brief-profile.ts | yes |
| `SUBSTRATE_BRIEF_COMPACT_NODES` | number | 12 | 1..200 (clamped) | 12. See `docs/grok-bot.md` | mcp-server/brief-profile.ts | yes |
| `SUBSTRATE_BRIEF_COMPACT_MEMORY_CHARS` | number | 240 | 40..4000 (clamped) | 240. See `docs/grok-bot.md` | mcp-server/brief-profile.ts | yes |
| `SUBSTRATE_BRIEF_COMPACT_BYTES` | number | 3500 | 512..65536 (clamped) | 3500 bytes. See `docs/grok-bot.md` | mcp-server/brief-profile.ts | yes |
| `SUBSTRATE_SERVED_TOKENS_PER_HOUR` | number | none | tokens per rolling hour | the served.tokens_est rows of /slo report unconfigured and are never judged. See `docs/observability.md` | observability/slo.ts | yes |
| `SUBSTRATE_BRIEF_RECALL` | mode | off | off \| shadow \| enforce | off: no prefetcher, no Hindsight traffic, every brief and ETag as before; an unknown value is off with a boot warning. See `docs/data-planes.md` | mcp-server/recall-snapshot.ts | yes |
| `SUBSTRATE_BRIEF_RECALL_INTERVAL_S` | number | 120 | 30..3600 | 120 s. See `docs/data-planes.md` | mcp-server/recall-snapshot.ts | yes |
| `SUBSTRATE_BRIEF_RECALL_TTL_S` | number | 900 | 60..86400 | 900 s. See `docs/data-planes.md` | mcp-server/recall-snapshot.ts | yes |
| `SUBSTRATE_BRIEF_RECALL_BUDGET_MS` | number | 1500 | 100..10000 | 1500 ms. See `docs/data-planes.md` | mcp-server/recall-snapshot.ts | yes |
| `SUBSTRATE_BRIEF_RECALL_SCOPE` | mode | off | off \| graph (case- and space-insensitive; anything else is off, named at boot) | off: the brief's recall lines are the surface's own banks only; graph adds up to three lines about the claimed node's graph and gives such a brief its own cache key. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LOOP_RECALL` | toggle | on | on \| off (1/0, true/false, yes/no; anything else is off) | off: no loop recall section is rendered and the brief is byte-identical to before; on: discuss and plan briefs carry the loop recall section built from the injected recall pack (UNREAD: no code reads it today) | mcp-server/brief-loop-recall.ts | no |
| `SUBSTRATE_ANDA_BRIEF` | toggle | off | on \| off (1/0, true/false, yes/no; anything else is off) | off: the brief is byte-identical to before and carries no Anda cognitive section; on: the brief composer renders the Anda cognitive section from the recall reader the host injects, within its token budget | mcp-server/config.ts | no |

## Recall plane (Hindsight)

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_CANARY_GOLDEN` | mode | off | off \| on (case- and space-insensitive; anything else is off) | off: no canary plane is called, no fabric.alert.recall is published and no timer is armed | mcp-server/config.ts | no |
| `HINDSIGHT_URL` | secret-ref | none | Hindsight base URL | no recall plane: memory_search skips Hindsight, retain is not forwarded. See `docs/data-planes.md` | mcp-server/planes/hindsight.ts | yes |
| `HINDSIGHT_API_KEY` | secret-ref | none | API key | no recall plane. See `docs/data-planes.md` | mcp-server/planes/hindsight.ts | yes |
| `HINDSIGHT_BANK_PREFIX` | string | sub- | bank name prefix | sub-. See `docs/data-planes.md` | mcp-server/planes/hindsight.ts | yes |
| `HINDSIGHT_BANKS` | list | none | comma separated bank names | recall reads the caller's own bank only. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `HINDSIGHT_BANK` | string | none | legacy | nothing: set or not, it is unread and only triggers a boot warning (LEGACY: read only to warn at boot). See `docs/data-planes.md` | mcp-server/config.ts, legacy-env.ts | no |
| `HINDSIGHT_RECALL_BUDGET_MS` | number | 1500 | positive integer ms, clamped to 100..10000 | 1500 ms. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `HINDSIGHT_SEARCH_RECALL_BUDGET_MS` | number | 1500 | positive integer ms | 1500 ms. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `HINDSIGHT_RETAIN_TIMEOUT_MS` | number | 8000 | positive integer ms | 8000 ms. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_RETAIN_OUTBOX_PATH` | path | none | file path | memory-only retain queue. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_RETAIN_OUTBOX_MAX` | number | 10000 | positive integer | 10000 entries. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_RETAIN_MAX_ATTEMPTS` | number | 10 | positive integer | 10 attempts. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_RETAIN_DRAIN_MS` | number | 30000 | positive integer ms | 30000 ms. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_RECALL_AS_OF` | mode | off | off \| on (case- and space-insensitive; anything else is off) | off: memory_recall refuses an as_of argument with the as-of-disabled reason and answers live as before; on: memory_recall accepts as_of and answers from the ledger chain as of that instant | mcp-server/config.ts | no |
| `SUBSTRATE_RECALL_ANCHOR_PROOF` | mode | off | off \| on (case- and space-insensitive; anything else is off) | off: memory_recall hits carry no anchor provenance and the reply is byte-identical to before; on: each hit whose entry's ledger event sits in an hour with an anchors row carries provenance.anchor, a verified inclusion proof, or pending or failed | mcp-server/config.ts | no |
| `SUBSTRATE_HINDSIGHT_INVENTORY` | toggle | off | on \| off | off: no probes, no gauges, no /healthz hindsight block; anything else is off with a boot warning. See `docs/data-planes.md` | mcp-server/hindsight-inventory.ts | yes |
| `SUBSTRATE_HINDSIGHT_INVENTORY_INTERVAL_S` | number | 60 | 30..3600 | 60 s. See `docs/data-planes.md` | mcp-server/hindsight-inventory.ts | yes |
| `HINDSIGHT_MENTAL_MODELS` | list | none | bank=id[,id...] entries separated by semicolon; bank must be in HINDSIGHT_BANKS; id matches A-Za-z0-9_- up to 80 characters; at most 20 models | no weekly refresh; no timer starts. See `docs/memory-governance.md` | mcp-server/config.ts | no |
| `ANDA_NEXUS_URL` | string | none | Anda Nexus base URL, loopback or a host:port in SUBSTRATE_DB_PROXY_ALLOW; trailing slashes trimmed | ANDA_BRAIN_URL applies; with both unset the Anda brain is unconfigured: nothing is sent and SUBSTRATE_ANDA has no reach; a direct URL refuses boot under SUBSTRATE_DB_ENDPOINT_POLICY=enforce. See `docs/anda-brain.md` | mcp-server/config.ts | yes |
| `ANDA_BRAIN_URL` | string | none | Anda brain base URL, the fallback when ANDA_NEXUS_URL is unset; loopback or a host:port in SUBSTRATE_DB_PROXY_ALLOW; trailing slashes trimmed | no fallback reach: with ANDA_NEXUS_URL also unset the Anda brain is unconfigured and nothing is sent; a direct URL refuses boot under SUBSTRATE_DB_ENDPOINT_POLICY=enforce. See `docs/anda-brain.md` | mcp-server/config.ts | yes |
| `ANDA_API_KEY` | secret-ref | none | API key, sent as a bearer token to the Anda brain and never logged or reported | the Anda brain is reached unauthenticated. See `docs/anda-brain.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_ANDA` | mode | off | off \| shadow \| enforce (case- and space-insensitive; anything else is off) | off: the Anda brain is never called, even when a URL is configured; shadow calls it and only reports, enforce lets its answers count. See `docs/anda-brain.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_ANDA_RECALL` | mode | off | off \| shadow \| enforce (case- and space-insensitive; anything else is off) | the recall-composition feature (F2) follows the global SUBSTRATE_ANDA mode; shadow composes and records the comparison without serving nexus hits, enforce serves them as derived hits. See `docs/anda-brain.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_ANDA_LEDGER` | mode | off | off \| shadow \| enforce (case- and space-insensitive; anything else is off) | the decision-ledgering feature (Feature B) follows the global SUBSTRATE_ANDA mode; shadow records decisions and their memos with no devnet send, enforce records and sends once a submitter is wired (the send itself stays operator-gated). See `docs/anda-brain.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_ANDA_LEDGER_SUBMIT` | mode | off | off \| shadow \| enforce (case- and space-insensitive; anything else is off) | off: no devnet submitter runs and nothing is sent; shadow records each decision and its memo with no send; enforce sends one memo transaction per above-threshold decision through the devnet RPC (the first real send is operator-gated) | mcp-server/anda/ledger-submit.ts | no |
| `SUBSTRATE_ANDA_LEDGER_THRESHOLD` | number | 0.5 | 0..1 (a finite number in range, else the default) | 0.5: a write is ledgered when its Nexus salience (formed/(formed+1) over the formation receipt) scores at or above it. See `docs/anda-brain.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_ANDA_TIMEOUT_MS` | number | 4000 | 100..120000 ms (clamped) | 4000 ms per request. See `docs/anda-brain.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_ANDA_DOCS` | toggle | off | on \| off | off: no doc-formation consumer is registered, and no doc reference reaches the Nexus | mcp-server/config.ts | no |
| `SUBSTRATE_ANDA_ATTENTION` | toggle | off | on \| off | off: attention items are not ranked into steering directives, and no attention read reaches the Nexus | mcp-server/config.ts | no |
| `SUBSTRATE_ANDA_PLAYBOOK` | toggle | off | on \| off | off: no lane playbook is tallied and no playbook hint line is briefed | mcp-server/config.ts | no |
| `SUBSTRATE_ANDA_SLEEP` | toggle | off | on \| off (1/0, true/false, yes/no; anything else is off) | off: no Anda sleep job is registered and no sleep settlement is requested; on: the host may register the F4 sleep job, which ticks every ten minutes, settles the due scope and records each decision to the Greptime anda_sleep_runs table | mcp-server/config.ts | no |

## Docs plane (LightRAG)

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `LIGHTRAG_URL` | string | none | LightRAG base URL | the LightRAG path is unconfigured. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `LIGHTRAG_API_KEY` | secret-ref | none | API key, sent as a bearer on the LightRAG health probe | LightRAG is reached unauthenticated. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LIGHTRAG_URL` | string | none | LightRAG base URL override for the Railway hosting layer | LIGHTRAG_URL applies. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LIGHTRAG_API_KEY` | secret-ref | none | API key override for the Railway hosting layer | LIGHTRAG_API_KEY applies. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LIGHTRAG_PROJECT` | string | none | Railway project label, report-only: it names the project in Railway plans and status and never scopes ingest or search | no project label. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LIGHTRAG_POLL_MS` | number | 5000 | positive integer ms | 5000 ms | mcp-server/config.ts | yes |
| `SUBSTRATE_LIGHTRAG_QUERY_MODE` | string | hybrid | naive \| local \| global \| hybrid \| mix | hybrid (graph) unless a question starts with /mix or /hybrid or a caller names a mode; an unrecognised value is named in the boot warnings and also means hybrid. A LightRAG with no real LLM (the Railway bypass LLM) builds no graph and needs naive. See `docs/runbooks/lightrag-storage-topology.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LIGHTRAG_QUERY_TIMEOUT_MS` | number | 180000 | 1000..240000 ms (clamped) | 180000 ms for one docs_lightrag_query call. A graph-mode query pays an LLM keyword extraction through the Muse-CLI bridge before retrieval (measured ~34 s cold against an idle bridge; the bridge's worst case is 30 s queue + 120 s request), so the 4 s search budget aborted every cold graph query before retrieval ran. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_BACKEND` | string | lightrag | lightrag | lightrag; search degrades and ingest refuses when LIGHTRAG_URL is unset. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `TEI_URL` | string | none | TEI base URL, loopback or a host:port in SUBSTRATE_DB_PROXY_ALLOW | the embedding service is unconfigured: every embed answers not-configured, nothing is sent and the tei fabric row is unconfigured; a direct URL refuses boot under SUBSTRATE_DB_ENDPOINT_POLICY=enforce. See `docs/embedding-fabric.md` | mcp-server/config.ts | yes |
| `TEI_API_KEY` | secret-ref | none | API key, sent as a bearer token to TEI and never logged or reported | TEI is reached unauthenticated. See `docs/embedding-fabric.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_TEI_MODEL` | string | learned | the model_id TEI's /info reports | the first model_id /info reports is learned and held; a TEI that later reports another is refused (model-mismatch). See `docs/embedding-fabric.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_TEI_DIM` | number | learned | 1..8192 | the length of the first good vector is learned and held; a vector of another length is refused (dim-mismatch). See `docs/embedding-fabric.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_TEI_TIMEOUT_MS` | number | 10000 | 100..120000 ms (clamped) | 10000 ms per request. See `docs/embedding-fabric.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_TEI_BATCH` | number | 32 | 1..512 (clamped) | 32 texts per /embed request, lowered to the server's max_client_batch_size when that is smaller. See `docs/embedding-fabric.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_TEI_REMOTE` | toggle | off | on \| off | off: the default embedding path is used; on routes to the remote plane only when the remote config parses, otherwise the default path is kept. See `packages/mcp-server/test/embedding-remote-verify.md` | mcp-server/remote-tei-route.ts | yes |
| `SUBSTRATE_TEI_REMOTE_URL` | string | none | https URL of the remote embedding endpoint, trailing slashes trimmed | disabled: the remote plane is not configured and nothing is sent; a present but unparsable or non-https URL refuses boot (refused), as does a loopback https URL on port 8080 (refused-overlap). See `packages/mcp-server/test/embedding-remote-verify.md` | mcp-server/remote-tei-config.ts | yes |
| `SUBSTRATE_TEI_REMOTE_API_KEY` | secret-ref | none | API key, sent as a bearer token to the remote TEI and never logged or reported | a set URL without a token refuses boot (refused); an unset URL stays disabled. See `packages/mcp-server/test/embedding-remote-verify.md` | mcp-server/remote-tei-config.ts | yes |
| `SUBSTRATE_TEI_REMOTE_MODEL` | string | learned | the model_id the remote /info reports | the first model_id the remote reports is learned and held; an unset pin stays absent until learned. See `packages/mcp-server/test/embedding-remote-verify.md` | mcp-server/remote-tei-config.ts | yes |
| `SUBSTRATE_TEI_REMOTE_DIM` | number | learned | 1..8192 | the length of the first good remote vector is learned and held; a vector of another length is refused (dim-mismatch); an unset or out-of-range pin is learned, never a refusal. See `packages/mcp-server/test/embedding-remote-verify.md` | mcp-server/remote-tei-config.ts | yes |
| `SUBSTRATE_TEI_TAILNET_URL` | string | none | URL of the tailnet embedding endpoint: http only to an IPv4 literal in 100.64.0.0/10, or https on any host; trailing slashes trimmed | disabled (with the key also unset): the tailnet plane is not enrolled and the local plane serves alone, marked; exactly one of URL and key set refuses (refused), as do an unparsable URL, a non-http(s) scheme and an http URL outside the tailnet range; a loopback URL on port 8080 refuses-overlap. See `docs/embedding-fabric.md` | mcp-server/tailnet-tei-config.ts | yes |
| `SUBSTRATE_TEI_TAILNET_API_KEY` | secret-ref | none | API key, sent as a bearer token to the tailnet embedding endpoint and never logged or reported | with the URL also unset the plane stays disabled; a set URL without a token refuses (refused). See `docs/embedding-fabric.md` | mcp-server/tailnet-tei-config.ts | yes |
| `SUBSTRATE_TEI_TAILNET_MODEL` | string | verdict chain | the model_id the tailnet /info reports | the local plane pin (SUBSTRATE_TEI_MODEL) applies, else the discovery pin BAAI/bge-small-en-v1.5: the single-store dimension verdict (SB-2) resolves the tailnet pin through that chain, never learned independently. See `docs/embedding-fabric.md` | mcp-server/tailnet-tei-config.ts | yes |
| `SUBSTRATE_TEI_TAILNET_DIM` | number | verdict chain | 1..8192 | the local plane pin (SUBSTRATE_TEI_DIM) applies, else the discovery pin 384; an out-of-range pin falls through the same chain, never a refusal. See `docs/embedding-fabric.md` | mcp-server/tailnet-tei-config.ts | yes |
| `RAILWAY_TOKEN` | secret-ref | none | Railway API token managing the project | Railway mutations stay stubbed; reads still report the plan | mcp-server/config.ts | yes |
| `RAILWAY_PROJECT_ID` | string | none | Railway project id hosting LightRAG | unpinned: the plan carries a null project | mcp-server/config.ts | yes |
| `RAILWAY_ENVIRONMENT_ID` | string | none | Railway environment id | unpinned: the plan carries a null environment | mcp-server/config.ts | yes |
| `RAILWAY_SERVICE_ID` | string | none | LightRAG service id, when pinned | unpinned: status reports the plan without an id | mcp-server/config.ts | yes |
| `RAILWAY_SERVICE_NAME` | string | lightrag | LightRAG service name for private DNS | lightrag | mcp-server/config.ts | no |
| `RAILWAY_PRIVATE_DOMAIN` | string | none | Railway-injected private domain | <service>.railway.internal applies | mcp-server/config.ts | no |
| `SUBSTRATE_DOCS_INGEST_ROOTS` | list | docs/, README.md, .planning/ | comma separated path prefixes | the default roots. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LIGHTRAG_PLANNING_ROOTS` | list | .planning/ | comma separated path prefixes | the .planning/ root; a planning poll never reads docs/ or README.md. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_AGENT_SKILLS_ROOT` | path | none | absolute path to an agent-skills checkout | the merge-trigger for agent-skills is a noop: no checkout, no version recorded. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_VM_GUEST` | toggle | off | 1 | docs_ingest is allowed; 1 refuses it before any network call. See `docs/docs-search-ingest.md` | mcp-server/config.ts, cli/index.ts | yes |
| `SUBSTRATE_DOCS_STATE_FILE` | path | none | file path | ingest records and version pins stay process-local. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LIGHTRAG_ARCHIVE_DIR` | path | none | archive directory | docs-migrate refuses without --archive | mcp-server/docs-archive.ts | no |
| `SUBSTRATE_LIGHTRAG_ARCHIVE_ALLOW_ROOTFS` | toggle | false | 1 \| true \| yes (case-insensitive; anything else is off) | an archive on the root filesystem is refused | mcp-server/docs-archive.ts | no |
| `SUBSTRATE_DOCS_MIGRATE_APPROVED` | toggle | unset | 1 | docs-migrate --apply refuses without explicit operator approval. See `docs/rehearsal.md` | mcp-server/docs-migrate.ts | yes |
| `SUBSTRATE_DOCS_PRUNE_SUPERSEDED` | toggle | off | 1 | off: every superseded document stays on the plane. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_SIMILARITY_THRESHOLD` | number | 0.2 | [0, 1] | 0.2. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_VECTOR_WEIGHT` | number | 0.3 | [0, 1] | 0.3. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_TOP_K` | number | 1024 | positive integer | 1024. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_SEARCH_BUDGET_MS` | number | 4000 | 0 = no shared deadline | 4000 ms. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_TANDEM` | toggle | off | off \| on (case- and space-insensitive; anything else is off, named at boot) | off: a docs search answers from its own plane only, as before; on adds the caller's Hindsight memory to a LightRAG answer as derived, never-cached items. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_TANDEM_LIMIT` | number | 5 | 1..10 whole number (outside it is capped, not a number is 5, both named at boot) | 5 Hindsight hits asked for and merged. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_TANDEM_BUDGET_MS` | number | 1500 | 50..10000 whole milliseconds (outside it is capped, not a number is 1500, both named at boot) | 1500 ms for the Hindsight leg; it never extends the search past it. See `docs/docs-search-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_RAG_MAX_RETRIES` | number | 2 | non-negative integer | 2 | mcp-server/config.ts | yes |
| `SUBSTRATE_RAG_RETRY_BASE_MS` | number | 200 | positive integer ms | 200 ms | mcp-server/config.ts | yes |
| `SUBSTRATE_RAG_BREAKER_THRESHOLD` | number | 3 | positive integer | 3 consecutive failures | mcp-server/config.ts | yes |
| `SUBSTRATE_RAG_HALF_OPEN_MS` | number | 30000 | non-negative integer ms | 30000 ms | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_FRESHNESS_MAX_AGE_H` | number | 168 | 0..8760 (0 reports without judging) | 168 hours. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_TRIGGER_LAG_MIN` | number | 15 | 0..10080 (0 stops recording) | 15 minutes. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_LAG_CHECK_S` | number | 60 | 15..3600 | 60 s. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_CANARY` | toggle | off | 1 | the live golden canary refuses to run. See `docs/docs-search-ingest.md` | scripts/docs-eval.ts --live --emit | yes |
| `SUBSTRATE_DOCS_CANARY_MANIFEST` | path | none | JSON file with sha256 and dataset_commit | the live canary refuses to run. See `docs/docs-search-ingest.md` | scripts/docs-eval.ts --live --emit | yes |
| `SUBSTRATE_DOCS_CANARY_STATE` | path | /var/lib/substrate/docs-canary-last.json | file path | the default state file. See `docs/docs-search-ingest.md` | scripts/docs-eval.ts --live --emit | yes |
| `SUBSTRATE_DOCS_TIMEOUT_MS` | number | 180000 | positive ms | 180000 ms (the CLI's docs ingest and merge-trigger calls). See `docs/docs-search-ingest.md` | cli/docs.ts | yes |
| `SUBSTRATE_CORPUS` | toggle | off | on \| off | off: every /corpus route (ingest, plan, status, root, proof, anchor) answers 503 corpus.disabled, nothing reaches the docs plane, docs_search replies carry no corpus_root, and the docs canary skips its golden-set check. See `docs/runbooks/corpus-ingest.md` | mcp-server/config.ts, scripts/docs-golden.ts | yes |
| `SUBSTRATE_CORPUS_CONCURRENCY` | number | 4 | 1..16 | 4 batches in flight at once. See `docs/runbooks/corpus-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_CORPUS_BATCH_DOCS` | number | 20 | 1..200 | 20 documents per batch. See `docs/runbooks/corpus-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_CORPUS_BATCH_BYTES` | number | 1000000 | 10000..5000000 | 1000000 bytes per batch. See `docs/runbooks/corpus-ingest.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_CORPUS_FRESH_MAX_AGE_S` | number | 172800 | whole seconds 0..31536000; 0 judges nothing (not a whole number: the default; above the range: clamped) | 172800 s (two days): while SUBSTRATE_CORPUS=on a corpus whose last ingest is older raises the docs.freshness warning; with the corpus off nothing is judged. See `docs/runbooks/corpus-sync.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_PLANNING_HASH_STORE` | toggle | off | on \| off | off: the planning refresh keeps its page hashes in memory only, as before, and every restart re-ingests every planning page; on keeps them in the index table planning_page_hashes (memory when there is no index). See `docs/runbooks/corpus-sync.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_PLANNING_PASS` | toggle | on | on \| off (case- and space-insensitive; anything else, blank included, refuses the planning settings with a typed error naming the variable) | on: the planning pass scans the planning checkouts at boot, on the poll and on planning events, and sends changed .planning/ pages to LightRAG; off: no planning pass runs, so nothing under .planning/ is read or written for LightRAG, while the checkouts and the dataset registry are still derived from SUBSTRATE_PLANNING_ROOTS | mcp-server/planning/config.ts | yes |
| `SUBSTRATE_DOCS_TELEMETRY` | toggle | off | off \| on (case- and space-insensitive; anything else is off) | off: a docs search writes no corpus_retrievals row and no retention sweep runs; on appends one bounded, redacted row per search after the answer is built (fail-open) and sweeps rows past the retention at boot and hourly. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_TELEMETRY_RETENTION_DAYS` | number | 30 | 1..365 whole days (outside it is capped; not a whole number is 30) | 30 days; only read while SUBSTRATE_DOCS_TELEMETRY is on. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_RERANK` | mode | off | off \| shadow \| on (case- and space-insensitive; anything else is off) | off: a docs answer is exactly what the plane returned; shadow records what the authority re-rank would change in the telemetry row and leaves the answer alone; on annotates corpus citations with stale and superseded_by and re-orders them by authority. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_GAP_SCORE` | number | 0.2 | a number in [0, 1] (anything else is 0.2) | 0.2: a query whose best citation scored below it, or that returned none, is a gap in GET /corpus/gaps. See `docs/data-planes.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DOCS_SLO_FRESHNESS_S` | number | 86400 | 1 or more (seconds) | 86400 seconds: the corpus row of fabric_status degrades when the newest manifest change is older than a day; an empty, zero, negative or non-numeric value is the default too. See `docs/corpus-eval.md` | corpus/src/slo.ts | yes |
| `SUBSTRATE_DOCS_SLO_RECALL5` | number | 0.6 | above 0 up to 1 | 0.6: a golden-set recall at 5 below it degrades the corpus row and fails the canary and `substrate corpus eval`; a value outside the range is the default too. See `docs/corpus-eval.md` | corpus/src/slo.ts | yes |
| `SUBSTRATE_DOCS_SLO_INGEST_DOCS_PER_S` | number | 0.2 | above 0 (documents per second) | 0.2: an ingest request that sent documents and averaged below it degrades the corpus row; a request that sent none is not judged; an invalid value is the default too. See `docs/corpus-eval.md` | corpus/src/slo.ts | yes |
| `SUBSTRATE_DOCS_EVAL_REPO` | string | swcstudiospace/agent-substrate | owner/name | swcstudiospace/agent-substrate: the repository name `scripts/docs-eval.ts --live` and the canary expect this checkout's docs to be ingested under. See `docs/corpus-eval.md` | scripts/docs-eval.ts | yes |

## Warehouse (Databend derived warehouse)

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `DATABEND_URL` | string | none | Databend HTTP query base URL, loopback or a host:port in SUBSTRATE_DB_PROXY_ALLOW; trailing slashes trimmed | the warehouse is unconfigured: every warehouse call answers not-configured, nothing is sent and the databend fabric row is unconfigured; a direct URL refuses boot under SUBSTRATE_DB_ENDPOINT_POLICY=enforce. See `docs/runbooks/databend-warehouse.md` | mcp-server/config.ts | yes |
| `DATABEND_USER` | string | root | Databend HTTP basic-auth user | root. See `docs/runbooks/databend-warehouse.md` | mcp-server/config.ts | yes |
| `DATABEND_PASSWORD` | secret-ref | none | Databend HTTP basic-auth password, sent as Basic auth and never logged or reported | an empty password (the loopback root default); queries authenticate as root with an empty password. See `docs/runbooks/databend-warehouse.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DATABEND_DB` | string | substrate_warehouse | warehouse database identifier (a plain name of letters, digits and underscores) | substrate_warehouse. See `docs/runbooks/databend-warehouse.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DATABEND_TIMEOUT_MS` | number | 4000 | 100..120000 ms (clamped) | 4000 ms per request. See `docs/runbooks/databend-warehouse.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_DATABEND_SYNC_MAX_FILES` | number | 500 | 1..200000 (integer; a non-integer or out-of-range value falls back) | 500 doc files per sync run; the run's --limit can only lower the count further. See `docs/runbooks/databend-warehouse.md` | scripts/databend-sync.ts | yes |
| `SUBSTRATE_DATABEND_DLQ_PATH` | string | /tmp/substrate-databend-dlq.jsonl | path of the sync dead-letter JSONL file | /tmp/substrate-databend-dlq.jsonl. See `docs/runbooks/databend-warehouse.md` | scripts/databend-sync.ts | yes |
| `SUBSTRATE_DATABEND_FRESHNESS_S` | number | 86400 | whole seconds 60..2592000 (clamped; an unparseable value falls back to 86400) | 86400 s (one day): warehouse ingests older than this read stale in the fabric (warehouse-stale suggestion, warehouse-freshness check). See `docs/runbooks/databend-warehouse.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_WAREHOUSE_BRIEF` | mode | off | off \| shadow \| enforce (case- and space-insensitive; anything else is off) | off: a brief never calls the warehouse and its text is byte-identical; shadow calls, composes and counts the warehouse line without serving it; enforce serves the derived warehouse line fail-open. See `docs/runbooks/databend-warehouse.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` | mode | off | off \| shadow \| enforce (case- and space-insensitive; anything else is off) | off: memory_search never calls the warehouse and its reply is unchanged; shadow runs the warehouse search and counts deduped would-add hits without serving them; enforce merges up to 5 deduped warehouse hits fail-open. See `docs/runbooks/databend-warehouse.md` | mcp-server/config.ts | yes |
| `QUERY_DEFAULT_USER` | string | none | the Databend container bootstrap admin user name (passed through by the unit's docker --env) | the container bootstrap creates the built-in no-password root user; set together with QUERY_DEFAULT_PASSWORD to require a password (SHELL: read by the infra shell file named in `Read by`, not by the server). See `docs/runbooks/databend-warehouse.md` | infra/vps/substrate-prod-databend.service | yes |
| `QUERY_DEFAULT_PASSWORD` | secret-ref | none | the Databend container bootstrap admin password: the image bootstrap derives a double-SHA1 auth_string from it at container start; the value itself is never stored in the warehouse data volume | no-password root (loopback-only deployments); set it and DATABEND_PASSWORD to the same value to require authentication (SHELL: read by the infra shell file named in `Read by`, not by the server). See `docs/runbooks/databend-warehouse.md` | infra/vps/substrate-prod-databend.service | yes |
| `SUBSTRATE_DATABEND_BACKUP_DIR` | string | /var/lib/substrate/databend-backup | directory holding Databend backup snapshots for the restore drill | /var/lib/substrate/databend-backup. See `docs/runbooks/databend-warehouse.md` | scripts/databend-restore-drill.ts | yes |
| `SUBSTRATE_ANDA_FORMATION_DEAD_PATH` | string | /var/lib/substrate/anda-formation-dead.jsonl | path of the append-only JSONL sink for Anda formation dead letters; a blank value falls back to the default | /var/lib/substrate/anda-formation-dead.jsonl (the StateDirectory fallback): newly dead-lettered formations append there, one JSON object per line, for the warehouse sync's wh_anda_formation source. See `docs/runbooks/databend-warehouse.md` | mcp-server/anda/wiring.ts | yes |
| `SUBSTRATE_ANDA_SALIENCE_PATH` | string | /var/lib/substrate/anda-salience.jsonl | path of the append-only JSONL sink for Anda salience journal lines; a blank value falls back to the default | /var/lib/substrate/anda-salience.jsonl (the StateDirectory fallback): one JSON object per line ({id, surface, salience, space, at}) per formed write decided, for the warehouse sync. See `docs/runbooks/databend-warehouse.md` | mcp-server/anda/wiring.ts | yes |
| `SUBSTRATE_ANDA_FORMATION_QUEUE_PATH` | string | /var/lib/substrate/anda-formation-queue.jsonl | path of the append-only JSONL sink for Anda formation queue journal lines; a blank value falls back to the default | /var/lib/substrate/anda-formation-queue.jsonl (the StateDirectory fallback): one JSON object per line ({id, surface, action, at}) per enqueue settlement and drain outcome, for the warehouse sync. See `docs/runbooks/databend-warehouse.md` | mcp-server/anda/wiring.ts | yes |
| `SUBSTRATE_ANDA_FSM_TRANSITION_PATH` | string | /var/lib/substrate/anda-fsm-transitions.jsonl | path of the append-only JSONL sink for Anda FSM transition journal lines; a blank value falls back to the default | /var/lib/substrate/anda-fsm-transitions.jsonl (the StateDirectory fallback): one JSON object per line ({from, to, reason, at}) per nexus lifecycle state change, for the warehouse sync. See `docs/runbooks/databend-warehouse.md` | mcp-server/anda/fsm.ts | yes |

## Admission budgets and circuit breakers

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_BUDGETS` | mode | shadow | off \| shadow \| enforce | shadow: decide and count, never refuse; anything else is shadow. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_BUDGET_ANONYMOUS_RPS` | number | 2 | positive number | 2. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_BUDGET_ANONYMOUS_BURST` | number | 4 | positive integer | 4. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_BREAKER` | toggle | on | 0 \| false \| no turns every breaker off | breakers on. See `docs/observability.md` | observability/breaker.ts | yes |
| `SUBSTRATE_BREAKER_FAILURES` | number | 5 | 1..100 | 5. See `docs/observability.md` | observability/breaker.ts | yes |
| `SUBSTRATE_BREAKER_OPEN_MS` | number | 30000 | 1000..600000 | 30000 ms. See `docs/observability.md` | observability/breaker.ts | yes |
| `SUBSTRATE_BUDGET_<CLASS>_RPS \| _BURST` | number | read 20/40, write 10/20, coordination 30/60 (rps/burst) | positive number (rps) or positive integer (burst) | the class default; per-surface SUBSTRATE_BUDGET_<SURFACE>_<CLASS>_RPS \| _BURST override a half and the half left out is the class value. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_BUDGET_<CLASS>_BREAKER` | mode | fail-open | fail-open \| fail-closed | fail-open: unset or blank, an open cache breaker admits the request and counts a bypass, as before; fail-closed refuses it with 503 in enforce and, in shadow, admits it and counts a bypass; any other value refuses to boot (SUBSTRATE_BUDGETS keeps its older fallback to shadow). See `docs/observability.md` | mcp-server/config.ts | yes |

## Observability, SLOs and metrics history

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_ANOMALY_DETECT` | toggle | off | on \| off (case- and space-insensitive; anything else is off) | off: no source's latency or error-rate series is read and no fabric.alert.anomaly alert is published | mcp-server/config.ts | no |
| `SUBSTRATE_RAILWAY_BUDGET_USD` | number | 50 | positive USD per month | 50: the owner's ceiling; a projected monthly total above it reads over-budget. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `SUBSTRATE_RAILWAY_PROJECT_IDS` | list | none | comma separated Railway project ids | no project is summed; the cost report has no usage to price. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `SUBSTRATE_RAILWAY_PRICE_CPU_USD` | number | none | positive USD per vCPU unit, cents kept | unpriced: a CPU line with usage and no price makes the cost status unpriced; no price is assumed. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `SUBSTRATE_RAILWAY_PRICE_MEMORY_GB_USD` | number | none | positive USD per GB of memory, cents kept | unpriced: a memory line with usage and no price makes the cost status unpriced; no price is assumed. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `SUBSTRATE_RAILWAY_PRICE_DISK_GB_USD` | number | none | positive USD per GB of disk, cents kept | unpriced: a disk line with usage and no price makes the cost status unpriced; no price is assumed. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `SUBSTRATE_RAILWAY_PRICE_NETWORK_TX_GB_USD` | number | none | positive USD per GB sent, cents kept | unpriced: a network line with usage and no price makes the cost status unpriced; no price is assumed. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `SUBSTRATE_RAILWAY_SCALE_MIN_VCPUS` | number | 0.25 | positive number of vCPUs | 0.25: the lower bound for a suggestion and for a gated write. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `SUBSTRATE_RAILWAY_SCALE_MAX_VCPUS` | number | 4 | positive number of vCPUs, at least the minimum | 4: the upper bound for a suggestion and for a gated write. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `SUBSTRATE_RAILWAY_SCALE_MIN_MEMORY_GB` | number | 0.25 | positive number of GB | 0.25: the lower bound for a suggestion and for a gated write. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `SUBSTRATE_RAILWAY_SCALE_MAX_MEMORY_GB` | number | 8 | positive number of GB, at least the minimum | 8: the upper bound for a suggestion and for a gated write. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `SUBSTRATE_RAILWAY_SCALE_HEADROOM` | number | 0.3 | number from 0 to 1 | 0.3: the fraction added above the p95 usage in a scale suggestion. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `SUBSTRATE_RAILWAY_SCALE_WINDOW_SECONDS` | number | 86400 | positive number of seconds | 86400: the window the scale suggestion reads usage over. See `docs/data-planes.md` | mcp-server/railway.ts | yes |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | string | none | OTLP/HTTP base URL | export is off. See `docs/observability.md` | observability/config.ts | yes |
| `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` | string | the generic endpoint | URL | the generic endpoint. See `docs/observability.md` | observability/config.ts | yes |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | string | the generic endpoint | URL | the generic endpoint. See `docs/observability.md` | observability/config.ts | yes |
| `OTEL_EXPORTER_OTLP_HEADERS` | secret-ref | none | key=value list | no export headers; the value may carry a token and is never printed. See `docs/observability.md` | observability/config.ts | yes |
| `OTEL_EXPORTER_OTLP_TIMEOUT` | number | 5000 | >= 100 ms | 5000 ms. See `docs/observability.md` | observability/config.ts | yes |
| `OTEL_SERVICE_NAME` | string | substrate-mcp | service name | substrate-mcp. See `docs/observability.md` | observability/config.ts | yes |
| `OTEL_RESOURCE_ATTRIBUTES` | string | none | key=value list | no extra resource attributes. See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_OTLP_INTERVAL_MS` | number | 30000 | >= 1000 ms | 30000 ms. See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_TRACE_SAMPLE_RATIO` | number | 1 | 0..1 | 1 (every trace). See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_TRACE_BUFFER` | number | 2048 | >= 16 spans | 2048. See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_INSTANCE_ID` | string | the hostname | instance id | the hostname. See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_ENV` | string | none | deployment environment name | no deployment.environment attribute. See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_SLO_BRIEF_P95_MS` | number | 800 | a brief histogram bucket bound | 800 ms. See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_SLO_EMIT_SUCCESS` | number | 0.995 | ratio | 0.995. See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_SLO_LEASE_STEAL` | number | 0.005 | ratio | 0.005 (provisional). See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_SLO_QUARANTINE` | number | 0.01 | ratio | 0.01 (provisional). See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_SLO_MIN_SAMPLES` | number | 20 | count | 20. See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_SLO_PLANE_AVAILABILITY` | number | 0.99 | ratio | 0.99. See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_SLO_DOCS_SEARCH_P95_MS` | number | 2000 | a docs histogram bucket bound | 2000 ms. See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_SLO_RUNWAY_DAYS` | number | 14 | days | 14 days. See `docs/observability.md` | observability/config.ts | yes |
| `SUBSTRATE_SLO_CHECKPOINT` | path | /var/lib/substrate/slo-checkpoint.json when /var/lib/substrate exists | absolute path \| off | the default path when its directory exists, else no checkpoint; a relative value is rejected with a boot warning. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_SLO_CHECKPOINT_S` | number | 60 | 0..86400 (0 writes only at shutdown) | 60 s. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_SLO_NOTIFY` | toggle | off | 1 | off: no transition notifier. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_SLO_NOTIFY_S` | number | 60 | 5..86400 | 60 s. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_SLO_NOTIFY_SUSTAIN_S` | number | 300 | 0..86400 (0 announces at once) | 300 s. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_RECONCILE_INTERVAL_S` | number | 0 | 0 (off) or whole seconds, at least 60 above 0; not a whole number refuses boot | off: no scheduled reconcile. Above 0 the cross-layer report runs on that interval and writes one JSON log line per run; the reconcile writes nothing to the ledger, the index or the cache. See `docs/reconcile.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_RECONCILE_WINDOW_HOURS` | number | 24 | 1..168 whole hours (outside it is clamped; not a whole number refuses boot) | 24 hours of ledger and index history per scheduled run; the reconcile only reads, and writes nothing. See `docs/reconcile.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_SLO_WEBHOOK_URL` | secret-ref | none | http(s) URL | no webhook; the URL may carry a token and is never printed. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_BURN_TOKENS_PER_HOUR` | number | none | tokens per rolling hour | the burn.tokens row is unconfigured and never judged. See `docs/observability.md` | observability/burn.ts | yes |
| `SUBSTRATE_BURN_COST_USD_PER_HOUR` | number | none | USD per rolling hour | the burn.cost_usd row is unconfigured and never judged. See `docs/observability.md` | observability/burn.ts | yes |
| `SUBSTRATE_METRICS_HISTORY` | toggle | off | on \| off | off: no sampler, no table, GET /slo/history answers 404; it also needs a ledger. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_METRICS_HISTORY_INTERVAL_S` | number | 60 | 15..3600 | 60 s. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_METRICS_HISTORY_TTL` | string | 14d | 1d..90d whole days | 14d; applied when the table is created. See `docs/observability.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_METRICS_HISTORY_SERIES` | mode | core | core \| extended (any case, trimmed; anything else is core and is named at boot) | core: the 11 core series, sampler and readback unchanged. See `docs/dashboards.md` | mcp-server/config.ts | yes |
| `SUBSTRATE_LOOP_FIREHOSE` | toggle | on | on \| off | off: span and log firehose records are not ingested; ingestSpanLog is a no-op that never touches the Greptime client. See `docs/observability.md` | mcp-server/loop-firehose-ingest.ts | no |
| `SUBSTRATE_FRESHNESS_LINEAR_TEAM` | string | none | Linear team id | no freshness alerts; the alerter stays inert and production briefs carry no staleness signal. See `docs/observability.md` | mcp-server/config.ts | yes |

## VPS runtime, doctor and disk guardrails

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_DOCTOR_EMIT` | toggle | off | 1 | doctor --emit only prints a hint. See `docs/runbooks/production-parity.md` | scripts/doctor-runtime.ts | yes |
| `SUBSTRATE_DOCTOR_STATE` | path | /var/lib/substrate/doctor-last.json | file path | the default dedupe record. See `docs/runbooks/production-parity.md` | scripts/doctor-runtime.ts | yes |
| `SUBSTRATE_DOCTOR_SWAP_PAGES_PER_S` | number | 0 | non-negative | 0: any page moving in the one-second sample is drift. See `docs/runbooks/production-parity.md` | scripts/doctor-runtime.ts | yes |
| `SUBSTRATE_EXPOSURE_MAX` | number | none | 0..10 (a number; anything else is one warn row and the rows stay report-only) | report only: the doctor prints each unit's systemd-analyze exposure and never changes its exit code. See `docs/runbooks/vps-hardening.md` | scripts/doctor-sandbox.ts | yes |
| `SUBSTRATE_DEPLOY_PREFLIGHT` | mode | report | off \| report \| enforce | report: deploy-release.sh prints the preflight table on stderr and always continues (SHELL: read by the infra shell file named in `Read by`, not by the server). See `infra/vps/README.md` | infra/vps/deploy-release.sh | no |
| `SUBSTRATE_DEPLOY_GATE` | mode | off | off \| report \| enforce | off: deploy-release.sh does not run the boot-and-prove gate (SHELL: read by the infra shell file named in `Read by`, not by the server). See `docs/runbooks/release-gate.md` | infra/vps/deploy-release.sh | no |
| `SUBSTRATE_WATCHDOG` | toggle | off | 1 (only the literal 1) | off: no READY or WATCHDOG notifications. See `docs/runbooks/disk-pressure.md` | mcp-server/watchdog.ts | yes |
| `SUBSTRATE_WATCHDOG_LAG_MS` | number | 5000 | 100..60000 | 5000 ms | mcp-server/watchdog.ts | yes |
| `SUBSTRATE_WATCHDOG_PROBE_MS` | number | 2000 | 100..60000 | 2000 ms | mcp-server/watchdog.ts | yes |
| `SUBSTRATE_WATCHDOG_NOTIFY_MS` | number | 3000 | 100..60000 | 3000 ms | mcp-server/watchdog.ts | yes |
| `SUBSTRATE_ALERT_WAIT_S` | number | 60 | 0..60 (0 posts at once) | 60 s | scripts/substrate-alert.ts | yes |
| `SUBSTRATE_RETAIN_RELEASE_MAX_GB` | number | 6 | non-negative (0 disables the compare) | 6 GB | scripts/doctor-vps.ts | yes |
| `SUBSTRATE_STATE_MAX_GB` | number | 1 | non-negative (0 disables the compare) | 1 GB | scripts/doctor-vps.ts | yes |
| `SUBSTRATE_JOURNAL_MAX_MB` | number | 400 | non-negative (0 disables the compare) | 400 MB | scripts/doctor-vps.ts | yes |
| `SUBSTRATE_DEPLOY_MIN_FREE_GB` | number | 5 | 0..9999 whole gigabytes (0 disables the gate) | 5 GB. See `docs/runbooks/disk-pressure.md` | mcp-server/index-run.ts, ledger-run.ts, scripts/doctor-runtime.ts, scripts/deploy-preflight.ts, infra/vps/deploy-release.sh (set in the shell that runs the script; the preflight and the gate inherit it) | yes |
| `SUBSTRATE_REPO` | path | the checkout of this script | absolute path | the repo the script lives in. See `docs/runbooks/production-parity.md` | scripts/parity-check.ts | yes |
| `SUBSTRATE_SKILLS_LIBRARY` | path | /root/agent-skills | absolute path to the library checkout | /root/agent-skills. See `docs/skills-plane.md` | scripts/skills-doctor.ts | no |
| `SUBSTRATE_SKILLS_BRIDGE_ENV` | path | /etc/substrate/substrate-bridge.env | absolute path to the bridge env file | /etc/substrate/substrate-bridge.env. See `docs/skills-plane.md` | scripts/skills-doctor.ts | no |

## Substrate host (VM sandboxes)

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_HOST_ROUTE` | string | none | route from the 03-01 spike | the host refuses to start. See `docs/runbooks/lane-a-host.md` | host/main.ts | yes |
| `SUBSTRATE_TESTS_ROUTE` | string | none | route from the 03-01 spike | the host refuses to start. See `docs/runbooks/lane-a-host.md` | host/main.ts | yes |
| `SUBSTRATE_HOST_MODEL` | string | grok-4.6 | model id | grok-4.6. See `docs/runbooks/lane-a-host.md` | host/main.ts | yes |
| `SUBSTRATE_HOST_PORT` | number | 7411 | port | 7411. See `docs/runbooks/lane-a-host.md` | host/main.ts | yes |
| `SUBSTRATE_HOST_API_TOKEN` | secret-ref | none | bearer token for the host task API (value never logged) | the host refuses to start. See `docs/runbooks/lane-a-host.md` | host/main.ts | yes |
| `SUBSTRATE_SANDBOX_NET` | mode | published_loopback | published_loopback \| internal | published_loopback; any other value refuses to start. See `docs/runbooks/lane-a-host.md` | host/main.ts | yes |
| `SUBSTRATE_SANDBOX_HOSTFN` | string | sandbox | collection name | sandbox. See `docs/runbooks/lane-a-host.md` | host/main.ts | yes |
| `SUBSTRATE_SANDBOX_EGRESS` | list | none (deny-all) | comma separated host:port | deny-all; a malformed entry refuses naming it. See `docs/runbooks/lane-a-host.md` | host/sandbox-options.ts | yes |
| `SUBSTRATE_SANDBOX_STATE` | path | <storage root>/sandboxes.json | file path | under RIVETKIT_STORAGE_PATH. See `docs/runbooks/lane-a-host.md` | host/sandbox-provider.ts | yes |
| `SUBSTRATE_MCP_URL` | string | http://127.0.0.1:7410/mcp | URL | the loopback MCP endpoint. See `docs/runbooks/lane-a-host.md` | host/main.ts | yes |
| `SUBSTRATE_ENGINE_ENDPOINT` | string | http://127.0.0.1:6420 | URL | the loopback engine endpoint. See `docs/runbooks/lane-a-host.md` | host/main.ts | yes |
| `RIVET_RUN_ENGINE` | toggle | off (share mode) | 1 is REFUSED until the G2 verdict; leave unset | the host runs in shared-engine mode (UNVERIFIED); the literal 1 makes it refuse to boot until 31-SPIKE.md records the G2 verdict. See `docs/runbooks/lane-a-host.md` | host/main.ts | yes |
| `RIVET_RUN_ENGINE_HOST` | string | 127.0.0.1 | host | 127.0.0.1. See `docs/runbooks/lane-a-host.md` | host/main.ts | yes |
| `SUBSTRATE_APPROVAL_TIMEOUT_S` | number | 900 | positive seconds | 900 s; a malformed value logs and uses the default. See `docs/runbooks/lane-a-host.md` | host/tasks.ts | yes |
| `SUBSTRATE_APPROVAL_BOT_TOKEN` | secret-ref | none | Telegram bot token | no Telegram approvals. See `docs/runbooks/lane-a-host.md` | host/telegram.ts | yes |
| `SUBSTRATE_APPROVAL_CHAT_ID` | string | none | chat id | no Telegram approvals. See `docs/runbooks/lane-a-host.md` | host/telegram.ts | yes |
| `SUBSTRATE_APPROVAL_USER_IDS` | list | none | comma separated user ids | no user may approve. See `docs/runbooks/lane-a-host.md` | host/telegram.ts | yes |
| `SUBSTRATE_CHECKOUT` | path | the repo the host runs from | absolute path | the repo checkout | host/main.ts | yes |
| `SUBSTRATE_SKILLS_DIR` | path | the ultrathink plugin skills directory | directory | the built-in directory | host/main.ts | yes |
| `SUBSTRATE_LIBRARY_DIR` | path | /root/agent-skills | git checkout | /root/agent-skills | host/main.ts | yes |
| `SUBSTRATE_SKILL_MOUNTS` | mode | nested | mount route from the 04-01 spike | nested | host/main.ts | yes |
| `SUBSTRATE_ULTRATHINK_CONFIG` | path | /root/.config/ultrathink/config.json | file path | the default config | host/main.ts | yes |
| `SUBSTRATE_ULTRATHINK_MCP` | path | the ultrathink plugin binary | binary | the built-in path | host/mcp-proxy.ts | yes |
| `RIVETKIT_STORAGE_PATH` | path | /var/lib/substrate/agentos | directory | /var/lib/substrate/agentos | host/main.ts, audit.ts | yes |

## CLI, collectors and projectors

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_WORKTREE_ROOTS` | list | none | colon-separated absolute directories (relative entries are dropped) | the worktree commands say no root is configured and exit 2, and the doctor adds no worktree row; the collector's graph attribution still falls back to /var/lib/substrate/worktrees (also when no entry is an absolute path); the dispatcher creates worktrees under the first absolute entry, else /var/lib/substrate/worktrees, and checks the free-disk floor on that root's filesystem. See `docs/worktree-fleet-api.md` | fleet/config.ts, cli/worktree, collectors/worktree-graph.ts, scripts/doctor-runtime.ts, dispatcher/worktree.py | yes |
| `SUBSTRATE_WORKTREE_GUARD_ALLOW` | list | none | colon-separated absolute worktree paths (relative entries are dropped) | every workspace-guard refusal stands: substrate worktree prune --execute removes no worktree the guard refuses. See `docs/worktree-fleet.md` | cli/worktree/command.ts | yes |
| `SUBSTRATE_REPO_REGISTRY` | string | none | JSON object mapping each owner/name repository to its absolute checkouts and worktrees directories; two repositories may not share or nest a directory | no repository has a registered directory: a scoped git step or a scoped path is refused before git runs; a malformed value refuses the boot. See `docs/worktree-fleet-api.md` | mcp-server/config.ts, mcp-server/repo-scope.ts, cli/worktree | yes |
| `SUBSTRATE_WORKTREE_MIN_FREE_GB` | number | 5 | positive number of gigabytes (anything else is the default) | 5 GB: worktree creation refuses below it (substrate worktree provision, and the dispatcher's ensure_worktree, which reads it in Python and is not covered by the scan). See `docs/worktree-fleet-api.md` | fleet/config.ts, cli/worktree, dispatcher/worktree.py | yes |
| `SUBSTRATE_WORKTREE_IDLE_DAYS` | number | 14 | positive number of days (anything else is the default) | 14 days: a worktree must be untouched this long before prune may call it safe, and the registry listing calls a worktree stale after it. See `docs/worktree-fleet-api.md` | fleet/config.ts, cli/worktree, mcp-server/config.ts | yes |
| `SUBSTRATE_SESSION_ID` | string | none | a non-empty label of at most 255 characters with no control character (anything else is a usage error, exit 2) | no attribution from the session: `substrate worktree scan --report` attributes no worktree to a session unless `--session ID` is given or the dispatcher's live claim on the worktree's graph names exactly one session; a blank value is the same as unset; the flag wins over the variable. See `docs/worktree-fleet-api.md` | fleet/config.ts, cli/worktree | yes |
| `SUBSTRATE_CORPUS_ROOTS` | list | /root/src/repos | colon separated directories | the CLI scans /root/src/repos when no --root is given. See `docs/runbooks/corpus-ingest.md` | cli/corpus/index.ts | yes |
| `SUBSTRATE_CORPUS_SOURCE` | list | fs | comma separated subset of fs, greptile, github | fs only; set to fs,greptile to also ingest Greptile knowledge-base exports on sync and watch sweeps. See `docs/runbooks/corpus-sync.md` | cli/corpus/index.ts | yes |
| `SUBSTRATE_CORPUS_GREPTILE_DIR` | string |  | directory path | no Greptile export directory; the greptile source errors when no --greptile-dir is given. See `docs/runbooks/corpus-sync.md` | cli/corpus/index.ts | yes |
| `SUBSTRATE_CORPUS_GREPTILE_REPOS` | list |  | comma separated owner/repo names | every repository in the export is scanned; set to narrow the ingest to an allowlist. See `docs/runbooks/corpus-sync.md` | cli/corpus/index.ts | yes |
| `SUBSTRATE_CORPUS_MIRROR_DIR` | string | $XDG_STATE_HOME/substrate/corpus-mirrors | directory path | <state dir>/corpus-mirrors, where <state dir> is $XDG_STATE_HOME/substrate (an absolute XDG_STATE_HOME), else ~/.local/state/substrate. See `docs/corpus-watch.md` | cli/corpus/watch-settings.ts | yes |
| `SUBSTRATE_CORPUS_SPOOL` | string | $XDG_STATE_HOME/substrate/corpus-hints | directory path | <state dir>/corpus-hints, with the same state dir as the mirrors. See `docs/corpus-watch.md` | cli/corpus/watch-settings.ts | yes |
| `SUBSTRATE_CORPUS_DEBOUNCE_MS` | number | 2000 | 100..60000 (not a whole number: the default; out of range: clamped) | 2000 ms of quiet ends a burst of edits. See `docs/corpus-watch.md` | cli/corpus/watch-settings.ts | yes |
| `SUBSTRATE_CORPUS_MAX_WAIT_MS` | number | 30000 | 1000..600000, never below the debounce (not a whole number: the default; out of range: clamped) | 30000 ms: a burst that never goes quiet is synced after this long. See `docs/corpus-watch.md` | cli/corpus/watch-settings.ts | yes |
| `SUBSTRATE_CORPUS_WATCH_MAX` | number | 2000 | 10..20000 (not a whole number: the default; out of range: clamped) | 2000 directories watched; past it the watcher drops to sweep-only. See `docs/corpus-watch.md` | cli/corpus/watch-settings.ts | yes |
| `SUBSTRATE_CORPUS_SWEEP_S` | number | 900 | 30..86400 (not a whole number: the default; out of range: clamped) | 900 s between full sweeps. See `docs/corpus-watch.md` | cli/corpus/watch-settings.ts | yes |
| `SUBSTRATE_TIMEOUT_MS` | number | 1500 | positive ms | 1500 ms (the CLI's lessons calls) | cli/index.ts | yes |
| `SUBSTRATE_SKILLS_TIMEOUT_MS` | number | 180000 | positive ms | 180000 ms (the CLI's skills calls) | cli/skills.ts | yes |
| `SUBSTRATE_CLI` | path | the CLI entry in the checkout | path | the built-in path | projector/cursor.ts | yes |
| `SUBSTRATE_CURSOR_ROOT` | path | /root/.cursor | directory | /root/.cursor. See `docs/collectors.md` | collectors/cursor-stop.ts | yes |
| `SUBSTRATE_CURSOR_STOP` | path | the stop hook in the checkout | path | the built-in path | projector/cursor.ts | yes |
| `SUBSTRATE_TRANSCRIPTS_DIR` | path | /var/lib/substrate/transcripts/cursor | directory | the default directory. See `docs/collectors.md` | collectors/cursor-stop.ts | yes |
| `SUBSTRATE_COLLECTOR_STATE` | path | /var/lib/substrate/herdr-offsets.json (herdr) or the muse state file | file path | each collector's own default. See `docs/collectors.md` | collectors/herdr-state.ts, muse.ts | yes |
| `SUBSTRATE_STATE_DIR` | path | /var/lib/substrate | directory | /var/lib/substrate. See `docs/collectors.md` | collectors/emit.ts, muse.ts, projector/muse.ts | yes |
| `SUBSTRATE_EVENT_SPOOL` | toggle | off | off \| on | off: a failed event is dropped and counted as before and no spool file is touched. See `docs/collectors.md` | collectors/spool.ts, collectors/emit.ts | yes |
| `SUBSTRATE_EVENT_SPOOL_MAX` | number | 5000 | 1..100000 (not a positive integer: the default; above the ceiling: clamped to it; each with one stderr warning) | 5000 parked lines; over it the oldest is dropped with a visible line. See `docs/collectors.md` | collectors/spool.ts | yes |
| `SUBSTRATE_EVENT_SPOOL_MAX_BYTES` | number | 8388608 | 1024..64 MiB (not a positive integer: the default; below 1024: raised to 1024; above the ceiling: clamped; each with one stderr warning) | 8 MiB spool file. See `docs/collectors.md` | collectors/spool.ts | yes |
| `SUBSTRATE_EVENT_SPOOL_TTL_H` | number | 48 | 1..720 whole hours (not a positive integer: the default; above the ceiling: clamped; each with one stderr warning) | 48 h before an unsent event is dropped with a visible line. See `docs/collectors.md` | collectors/spool.ts | yes |
| `SUBSTRATE_EVENT_SPOOL_MAX_ATTEMPTS` | number | 12 | 1..100 (not a positive integer: the default; above the ceiling: clamped; each with one stderr warning) | 12 delivery attempts per event, the live one included. See `docs/collectors.md` | collectors/spool.ts | yes |
| `SUBSTRATE_REFUSED_EMITS_MAX_BYTES` | number | 1048576 | 4096..64 MiB (not a positive integer: the default; below 4096: raised to 4096; above the ceiling: clamped; each with one stderr warning) | refused-emits.jsonl rotates to a single .1 file at 1 MiB. See `docs/collectors.md` | collectors/emit.ts | yes |
| `SUBSTRATE_MUSE_REPOS` | list | none | colon separated absolute roots | the muse collector refuses: there is no inferred default. See `docs/collectors.md` | collectors/muse.ts | yes |
| `SUBSTRATE_MUSE_TOKEN_FILE` | path | /etc/substrate/substrate-collector-muse.env | file path | the default token file | projector/muse.ts | yes |
| `MUSE_BIN` | path | /root/.local/bin/muse | binary | the default install path | projector/muse.ts | yes |
| `MUSE_PLUGIN_DIR` | path | /var/lib/substrate/muse-plugin | directory | the default bundle directory | projector/muse.ts | yes |
| `SUBSTRATE_BUN_BIN` | path | the reflex bun install | binary | the built-in path | projector/muse.ts | yes |
| `SUBSTRATE_OMP_PENDING_DIR` | path | /root/.omp/agent/substrate-pending | directory | the default directory | projector/omp/substrate-skills.ts | yes |
| `GROK_SESSIONS_DIR` | path | $HOME/.grok/sessions | directory | the default under HOME. See `docs/collectors.md` | collectors/grok.ts | yes |
| `HERDR_SOCKET_PATH` | path | none | socket path | falls through to HERDR_SESSION, then the default socket. See `docs/collectors.md` | collectors/herdr.ts | yes |
| `HERDR_SESSION` | string | none | session name | the default socket under HOME. See `docs/collectors.md` | collectors/herdr.ts | yes |

## Smoke, rehearsal and test harness

| Name | Kind | Default | Allowed | Unset means | Read by | In `.env.example` |
| --- | --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_TEST_PG_URL` | secret-ref | none | scratch postgres URL | the live index tests are skipped. See `docs/ci.md` | scripts/verify.ts, mirror-smoke.ts | yes |
| `SUBSTRATE_SMOKE_REPO` | string | swcstudiospace/agent-substrate | owner/repo | the default repo. See `docs/grok-bot.md` | scripts/grok-connector-smoke.ts | yes |
| `SUBSTRATE_REHEARSAL_OPERATOR_TOKEN` | secret-ref | none | harness-minted token | the dependent smoke falls back to SUBSTRATE_TOKEN. See `docs/rehearsal.md` | scripts/rehearsal.ts, skills-propose-smoke.ts | no |
| `SUBSTRATE_REHEARSAL_PG_IMAGE` | string | postgres:16 | image reference | postgres:16. See `docs/rehearsal.md` | scripts/rehearsal.ts | no |
| `SUBSTRATE_REHEARSAL_SKILLS_GH_STATE` | path | none | harness-owned | the skills smokes refuse to run. See `docs/rehearsal.md` | scripts/skills-sync-smoke.ts, skills-propose-smoke.ts | no |
| `SUBSTRATE_REHEARSAL_SKILLS_ORIGIN` | path | none | harness-owned | the skills smokes refuse to run. See `docs/rehearsal.md` | scripts/skills-sync-smoke.ts, skills-propose-smoke.ts | no |
| `SUBSTRATE_REHEARSAL_SKILLS_REPO` | path | none | harness-owned | the skills smokes refuse to run. See `docs/rehearsal.md` | scripts/skills-sync-smoke.ts, skills-propose-smoke.ts | no |
| `SUBSTRATE_REHEARSAL_SKILLS_STATE` | path | none | harness-owned | the skills smokes refuse to run. See `docs/rehearsal.md` | scripts/skills-sync-smoke.ts, skills-propose-smoke.ts | no |
| `SUBSTRATE_REHEARSAL_TOKENS_DIR` | path | none | harness-owned | the smokes refuse to run. See `docs/rehearsal.md` | scripts/desktop-smoke.ts, skills-sync-smoke.ts | no |
| `SUBSTRATE_REHEARSAL_NAME` | string | none | run name the rehearsal wrote to consumer.env | empty: the run-name comparison is skipped. See `docs/rehearsal.md` | scripts/docs-smoke.ts | no |
| `SUBSTRATE_REHEARSAL_DOCS_STATE_FILE` | path | none | file inside the rehearsal run directory | empty: the docs state is read as absent. See `docs/rehearsal.md` | scripts/docs-smoke.ts | no |
| `SUBSTRATE_STANDIN_FIXTURE_URL` | string | none | recording stand-in endpoint recorded in the run state | empty: the docs smoke names no verifiable stand-in. See `docs/rehearsal.md` | scripts/docs-smoke.ts | no |
| `SUBSTRATE_STANDIN_FIXTURE_READY` | toggle | none | 1 | empty: the recorded stand-in is not marked ready. See `docs/rehearsal.md` | scripts/docs-smoke.ts | no |
| `SUBSTRATE_STANDIN_FIXTURE_PID` | number | none | stand-in process id recorded in the run state | empty: the stand-in pid is unverifiable. See `docs/rehearsal.md` | scripts/docs-smoke.ts | no |
| `SUBSTRATE_GATE_INDEX_DRILL` | toggle | off | 1 | off: gate:boot does not archive or restore the scratch index. See `docs/runbooks/release-gate.md` | scripts/rehearsal.ts | no |
| `SUBSTRATE_GATE_CHAOS_PLANES` | toggle | off | 1 | off: the rehearsal does not pause the scratch index or probe the other planes. See `docs/runbooks/release-gate.md` | scripts/chaos-planes.ts | no |
| `CHAOS_REHEARSAL` | toggle | off | 1 \| true \| yes (case-insensitive) | the chaos smoke asserts a degraded deployment. See `docs/observability.md` | scripts/chaos-smoke.ts | yes |
| `CHAOS_TICK_MS` | number | 2000 | ms | 2000 ms. See `docs/observability.md` | scripts/chaos-smoke.ts | yes |
| `CHAOS_TIMEOUT_MS` | number | 10000 | ms | 10000 ms. See `docs/observability.md` | scripts/chaos-smoke.ts | yes |
| `CHAOS_WINDOW_MS` | number | 60000 | ms | 60000 ms. See `docs/observability.md` | scripts/chaos-smoke.ts | yes |
| `CLAUDE_CONFIG_PATH` | path | $HOME/.claude.json | file path | the default under HOME. See `docs/uat.md` | scripts/uat-phase0.ts | yes |
| `LLM_PROXY_SHUNT_URL` | string | http://127.0.0.1:3001 | http(s) URL; cleartext http only to a loopback host | the loopback default. See `docs/runbooks/lightrag-storage-topology.md` | scripts/llm-proxy-smoke.ts | no |
| `LLM_PROXY_AIO_GROK_URL` | string | http://127.0.0.1:41417 | http(s) URL; cleartext http only to a loopback host | the loopback default. See `docs/runbooks/lightrag-storage-topology.md` | scripts/llm-proxy-smoke.ts | no |
| `LLM_PROXY_HERMES_URL` | string | http://127.0.0.1:8645 | http(s) URL; cleartext http only to a loopback host | the loopback default. See `docs/runbooks/lightrag-storage-topology.md` | scripts/llm-proxy-smoke.ts | no |
| `LLM_PROXY_DUMMY_KEY` | string | dummy-not-a-real-key | any placeholder; never a real key | the literal dummy key. See `docs/runbooks/lightrag-storage-topology.md` | scripts/llm-proxy-smoke.ts | no |
| `LLM_PROXY_TIMEOUT_MS` | number | 20000 | 1..600000 ms | 20000 ms per provider probe. See `docs/runbooks/lightrag-storage-topology.md` | scripts/llm-proxy-smoke.ts | no |
| `EVAL_GT_PASS` | secret-ref | none | password | the dual-source branch of the storage eval refuses without EVAL_GT_URL, EVAL_GT_USER and EVAL_GT_PASS | scripts/ledger-read-eval/run.ts | no |
| `EVAL_GT_URL` | string | none | HTTP SQL base URL | the dual-source branch of the storage eval refuses without EVAL_GT_URL, EVAL_GT_USER and EVAL_GT_PASS | scripts/ledger-read-eval/run.ts | no |
| `EVAL_GT_USER` | string | none | user | the dual-source branch of the storage eval refuses without EVAL_GT_URL, EVAL_GT_USER and EVAL_GT_PASS | scripts/ledger-read-eval/run.ts | no |
| `EVAL_PG_ADMIN_URL` | secret-ref | none | postgres URL | the timescale branch of the storage eval refuses without it | scripts/ledger-read-eval/run.ts | no |
| `SUBSTRATE_BACKUP_KEY_FILE` | path | none | file path to the 32-byte owner key | the off-box backup refuses without the owner-held key file | scripts/offbox-backup.ts | no |
| `SUBSTRATE_DRILL_OUT_DIR` | path | the system temp directory | directory | the receipt and drill work dirs fall back to the system temp directory | scripts/monthly-backup-drill.ts | no |
| `SUBSTRATE_DEVNET` | toggle | off | 1 | off: the gspl canary proves batches in locally (Merkle root + anchor record) and skips the live devnet anchor | scripts/gspl-canary.ts | no |
| `SUBSTRATE_MUSE_DAILY_CEILING` | number | the calls this harness needs | integer >= 1 | the lightrag model eval caps itself at the calls its fixtures need and warns | scripts/lightrag-model-eval.ts | no |
| `SUBSTRATE_REHEARSAL_<NAME>` | string | none | harness-owned | the rehearsal harness refuses to start the dependent smoke. See `docs/rehearsal.md` | scripts/rehearsal.ts | no |

## Promotion policies

The policy flags: the value that preserves today's behaviour or only reports (**safe**), the value that makes the policy bite (**enforcing**), the operator's step and the rollback. Code never performs a flip. A flag with evidence is judged by `bun run advisor:promote` against the PROPOSED thresholds in `docs/runbooks/flag-promotion.md`; a flag without evidence has a manual check instead. Extended-series criteria are judged only when the extended gauge covers the window AND the policy's own series has been recording for at least 90 % of it (a policy records nothing while its flag is off; a series with no points cannot tell not-observed from zero), as `docs/runbooks/flag-promotion.md` states exactly. A flag with BOTH has a manual check that still applies when the advisor says `ready`: the advisor prints it as `also check:` and carries it in its JSON.

| Flag | Safe | Enforcing | Step | Rollback | Evidence |
| --- | --- | --- | --- | --- | --- |
| `SUBSTRATE_SKILLS_GOVERNANCE` | `off` | `enforce` | set report in BOTH the server env and the skills-sync unit env, soak, approve every skill already on the library's main with skills_approve, wait for the skills.sync unapproved warning to stop, then set enforce on the skills-sync unit only | set off in both places; the registry table is additive and nothing is unlinked or deleted by code | manual: the periodic skills.sync warning (reason unapproved) names no skill, and skills_list (operator, state=all) shows every skill on main as approved |
| `SUBSTRATE_LEDGER_TTL` | `unset` | `180d` | export the window first (substrate ledger archive), then set SUBSTRATE_LEDGER_TTL=180d in the unit env and restart | unset it and restart; an ALTER already applied stays until an operator changes the table | manual: substrate ledger coverage exits 0 and /healthz.jobs.ledger reports no uncovered hours (SUBSTRATE_LEDGER_MAX_UNCOVERED_HOURS); every expiring day has a verified archive manifest |
| `SUBSTRATE_EVENT_IDEMPOTENCY` | `off` | `accept` | set SUBSTRATE_EVENT_IDEMPOTENCY=accept in the unit env and restart; confirm /healthz reports idempotency accept, and only then enable a client spool; enforce only after an EXPLAIN of the lookup against the production ledger | set off and restart; stored _ik payload keys are ordinary payload data | manual: /healthz reports idempotency accept; substrate.events.replay{result=deduplicated} counts replays that found their row and {result=lookup_failed} stays at 0 |
| `SUBSTRATE_MEMORY_EXPIRY` | `report` | `enforce` | set SUBSTRATE_MEMORY_EXPIRY=enforce in BOTH the server env and the sweep job env, restart substrate-mcp; the sweep still deletes nothing without SUBSTRATE_INDEX_SWEEP=apply and --apply | set SUBSTRATE_MEMORY_EXPIRY=report and restart; hidden entries come back (nothing is deleted by this flag) | expired entries still served (extended); ALSO manual (applies even when the advisor says ready): substrate index sweep (dry-run) lists no kind=decision entries in entries-ttl-* classes |
| `SUBSTRATE_HASH_VERSION` | `v1` | `v2` | set SUBSTRATE_HASH_VERSION=v2 and restart; new memory writes store the v2 digest and still match a row written under v1 | set v1 and restart; stored v2 digests stay valid and are still matched | manual: a new write under v2 stores a digest that differs from the v1 preimage, and a quarantine or review parked under v1 is reused rather than inserted again |
| `SUBSTRATE_INDEX_SWEEP` | `dry-run` | `apply` | after reading the dry-run report, set SUBSTRATE_INDEX_SWEEP=apply on the sweep unit's drop-in (not the server env); deletion also needs substrate index sweep --apply | set dry-run; rows already deleted are not restored (export first with substrate index archive) | manual: substrate index sweep prints candidate counts per class; deletion is irreversible, so there is no history evidence for it |
| `SUBSTRATE_INDEX_TUNE` | `off` | `apply` | set SUBSTRATE_INDEX_TUNE=apply in the unit env and restart; migrate applies the graph_nodes tune once and idempotently | unset it; the applied storage parameters stay until an operator resets them | manual: /healthz.capacity.index.graphNodes shows the HOT-update and dead-row ratios the tune is meant to move |
| `SUBSTRATE_CACHE_SWR` | `shadow` | `enforce` | set SUBSTRATE_CACHE_SWR=enforce in the unit env and restart substrate-mcp | set SUBSTRATE_CACHE_SWR=off and restart | would-serve-stale share of misses (lower bound) (extended); brief p95 (grok-bot, worst interval) (core) |
| `SUBSTRATE_CACHE_BUMP_SCOPE` | `legacy` | `narrow` | set SUBSTRATE_CACHE_BUMP_SCOPE=narrow in the unit env and restart; watch substrate.cache.operations{class=brief,result=miss} per accepted write | set legacy and restart; cached entries need no flush | manual: brief misses per accepted write fall (one flush instead of two) and a graph-scoped brief still changes on claim, release and complete; staleness bounds are in docs/data-planes.md |
| `SUBSTRATE_BRIEF_GRAPH_READ` | `full` | `lite` | set SUBSTRATE_BRIEF_GRAPH_READ=lite in the unit env and restart; compare the graph.brief and graph.get plane durations and graph-scoped brief p95 | set full and restart | manual: substrate.plane.duration{plane=index,op=graph.brief} stays below the full read's graph.get; the brief text is test-pinned identical |
| `SUBSTRATE_BRIEF_PROFILE` | `shadow` | `enforce` | set SUBSTRATE_BRIEF_PROFILE=enforce in the unit env and restart substrate-mcp; callers may still pass profile=full | set SUBSTRATE_BRIEF_PROFILE=shadow (or off) and restart; cached entries need no flush | bytes saved per brief (extended) |
| `SUBSTRATE_BRIEF_RECALL` | `off` | `enforce` | off to shadow: set SUBSTRATE_BRIEF_RECALL=shadow and restart, soak at least three days; then, if the advisor says ready, set SUBSTRATE_BRIEF_RECALL=enforce and restart (needs the cache) | set SUBSTRATE_BRIEF_RECALL=off and restart | would-include share of briefs (extended); cold plus stale share of briefs (extended); prefetch error share (extended); ALSO manual (applies even when the advisor says ready): brief.p95 must not move while the mode is shadow (compare against the pre-flag week) |
| `SUBSTRATE_HINDSIGHT_INVENTORY` | `off` | `on` | set SUBSTRATE_HINDSIGHT_INVENTORY=on in the unit env and restart; the inventory is read-only against Hindsight | set SUBSTRATE_HINDSIGHT_INVENTORY=off and restart | manual: substrate.hindsight.bank.* gauges (facts, pending_operations, failed_operations, last_write_age_seconds) appear in /metrics under gauges only, never in the history, and /healthz.hindsight carries the drift report |
| `SUBSTRATE_ANDA` | `off` | `enforce` | off to shadow: set SUBSTRATE_ANDA=shadow and restart, soak; then set SUBSTRATE_ANDA=enforce and restart (needs ANDA_NEXUS_URL or ANDA_BRAIN_URL configured, loopback or proxied) | set SUBSTRATE_ANDA=off and restart | manual: the anda breaker state read through the fabric stays closed through the shadow soak and the shadow answers look sane against the live recall they shadow (docs/anda-brain.md) |
| `SUBSTRATE_ANDA_RECALL` | `off` | `enforce` | kill the feature alone: set SUBSTRATE_ANDA_RECALL=off and restart; promote it alone: set SUBSTRATE_ANDA_RECALL=enforce after the shadow parity rows in anda_recall_runs look sane | set SUBSTRATE_ANDA_RECALL=off and restart (the global SUBSTRATE_ANDA mode is untouched) | manual: the shadow rows in the Greptime anda_recall_runs table show the composed answers tracking the served recall before enforce is proposed (docs/anda-roadmap.md, Wave B) |
| `SUBSTRATE_ANDA_LEDGER` | `off` | `enforce` | kill the feature alone: set SUBSTRATE_ANDA_LEDGER=off and restart; the formation outbox (F3) keeps mirroring writes to the nexus | set SUBSTRATE_ANDA_LEDGER=off and restart (recorded link rows in anda_decision_links stay; nothing is sent on devnet by a rollback) | manual: the anda_decision_links rows show decisions recording with their salience outcomes before enforce is proposed (docs/anda-roadmap.md, Wave B) |
| `SUBSTRATE_DOCS_PRUNE_SUPERSEDED` | `unset` | `1` | set SUBSTRATE_DOCS_PRUNE_SUPERSEDED=1 in the unit env and restart; a failed delete is logged and recorded, never a refusal | unset SUBSTRATE_DOCS_PRUNE_SUPERSEDED and restart; superseded documents stay on the plane | manual: the docs_ingest result records pruned and failed per call, and /slo.docs freshness stays within SUBSTRATE_DOCS_FRESHNESS_MAX_AGE_H |
| `SUBSTRATE_BUDGETS` | `shadow` | `enforce` | set SUBSTRATE_BUDGETS=enforce in the unit env and restart substrate-mcp | set SUBSTRATE_BUDGETS=shadow and restart | shadow-limited share of decisions (core); ALSO manual (applies even when the advisor says ready): per surface and class shadow-limited counts from /metrics (substrate.admission.decisions); none for coordination |
| `SUBSTRATE_SLO_NOTIFY` | `unset` | `1` | set SUBSTRATE_SLO_NOTIFY=1 in the unit env and restart; it emits one warning or note per sustained SLO transition | unset it and restart | manual: transition events on the ledger (surface substrate, payload.runtime=slo) are the output; read /slo for the verdicts they announce |
| `SUBSTRATE_METRICS_HISTORY` | `off` | `on` | decide the Greptime volume first (500 MB is recorded in one place and 5 GB in the plan), then set SUBSTRATE_METRICS_HISTORY=on in the unit env and restart; it is the enabler for every history-based criterion | set SUBSTRATE_METRICS_HISTORY=off and restart; the table stays and its rows expire on the TTL | manual: none: this flag is what makes the advisor's evidence exist; before it is on every criterion reads series-unavailable |
| `SUBSTRATE_WATCHDOG` | `unset` | `1` | install infra/vps/substrate-mcp.service.d/20-watchdog.conf.example as the drop-in (it sets Type=notify and SUBSTRATE_WATCHDOG=1 together), then restart; Type=notify with the flag off blocks startup | remove the drop-in and restart | manual: bun run doctor:runtime rows for the unit and GET /livez answering |
| `SUBSTRATE_EVENT_SPOOL` | `off` | `on` | first confirm the server reports idempotency accept (or enforce) on /healthz, then set SUBSTRATE_EVENT_SPOOL=on in one collector's env file and restart it; the client refuses to replay against a server that does not | set off; the spool file is inert and is never read while off | manual: substrate spool status shows depth returning to 0 after an outage, and dropped lines in refused-emits.jsonl stay at 0 |

## Names composed at run time

The scan sees only the prefix of a name the code builds, so each family is registered by pattern and by the members it can read.

| Pattern | Prefix | Members |
| --- | --- | --- |
| `SUBSTRATE_TOKEN_<SURFACE>` | `SUBSTRATE_TOKEN_` | 43 |
| `SUBSTRATE_BUDGET_<CLASS>_RPS \| _BURST` | `SUBSTRATE_BUDGET_` | 264 |
| `SUBSTRATE_BUDGET_<CLASS>_BREAKER` | `SUBSTRATE_BUDGET_` | 3 |
| `SUBSTRATE_REHEARSAL_<NAME>` | `SUBSTRATE_REHEARSAL_` | 1 |

## Names that are not configuration

Read or touched by the code but not Agent Substrate settings; `flag-registry.test.ts` accepts a read of these without a row.

| Name | Why exempt |
| --- | --- |
| `HOME` | platform variable; the code only reads it to build default paths |
| `PATH` | platform variable passed through to child processes |
| `PYTHONPATH` | platform variable the Lane A harness extends for the dispatcher child |
| `XDG_RUNTIME_DIR` | platform variable naming the per-user runtime directory |
| `XDG_STATE_HOME` | platform variable naming the per-user state directory; the doc watch only reads it to build its default mirror and spool directories |
| `NOTIFY_SOCKET` | set by systemd for a Type=notify unit; read by the watchdog, never configured |
| `WATCHDOG_USEC` | set by systemd from WatchdogSec; never configured |
| `WATCHDOG_PID` | set by systemd; never configured |
| `SERVICE_RESULT` | set by systemd on OnFailure units; read by substrate-alert, never configured |
| `MONITOR_SERVICE_RESULT` | set by systemd for the monitor unit; never configured |
| `DOCKER_HOST` | the docker client's own variable; the rehearsal harness refuses a remote value rather than configuring it |
| `DOCKER_CONTEXT` | the docker client's own variable; refused when it is not the local context |
| `DOCKER_CONFIG` | the docker client's own variable, passed through to the scratch stack |
| `GIT_OPTIONAL_LOCKS` | written into a child git environment, never read |
| `HERDR_` | prefix scrubbed from the child environment by the Lane B proof; the harness deletes these, it reads none |
| `SUBSTRATE_DASHBOARD_URL` | Grafana-side variable the dashboards generator names in its provisioning example; Grafana reads it, no substrate process does |
| `SUBSTRATE_DASHBOARD_BEARER` | Grafana-side variable the dashboards generator names in its provisioning example; Grafana reads it, no substrate process does |

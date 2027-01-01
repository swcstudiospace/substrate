# Runbook — production parity for substrate-mcp

| | |
| --- | --- |
| Requirement | FOUND-03 |
| Window | The operator retired the stray holder of `127.0.0.1:7410`, pid 3149064, at about 17:14 UTC on 2026-10-08. Source: CONTEXT Operator answers dated 2026-10-08. |
| Last known-good commit | `ab62c91` on `main` (equal to `origin/main` at discuss time; the checkout's last HEAD move was 14:27:38 UTC, before the 17:14:12 UTC start) |
| Scope | `substrate-mcp.service` owning `127.0.0.1:7410` and serving `main` |
| Untouched | The herdr and Muse collectors, the skills sync and bridge, the dispatcher, the host, surface tokens and the operator token (Phase 20), event mapping (Phase 17) |

## What this runbook proves, and how

Retiring the stray process is the operator's job, in an approved window. This
runbook delivers the read-only check that proves the unit owns the port and
serves `main`, plus the rollback. Commands as run, from a session on the host.
Nothing below touches a production store except the two approved read-only
`rh-` counts, and no command carries a credential.

The check is `scripts/parity-check.ts`, run as `bun run parity:check`:

```sh
bun run parity:check [--json] [--expect-restarts N] [--expect-start EPOCH]
```

It exits `0` on pass, `1` on a failed criterion, `2` when it could not ask.
It prints PIDs, states and commits — never an environment value. `--json`
emits the readings that fill the evidence table below as one JSON object on
stdout and sends every human line to stderr, so `bun run parity:check --json | jq`
works and a capture of stdout alone is the JSON. `--expect-restarts`
and `--expect-start` pin the current `NRestarts` and start epoch so the next
run notices movement.

It checks, read-only:

1. `systemctl show substrate-mcp`: the unit is active, `NRestarts` has not
   grown since the previous reading, and the start time is stable.
2. `ss -ltnp`: the pid that owns `127.0.0.1:7410` equals `MainPID`, and
   `/proc/<pid>/cgroup` is `system.slice/substrate-mcp.service`.
3. `GET http://127.0.0.1:7410/healthz` returns 200.
4. "From `main`" depends on `WorkingDirectory`.

   When it is `/opt/agent-substrate/current` (the pinned release), the process
   cwd is the resolved `releases/<sha>` directory, not the symlink and not
   `/root/src/repos/agent-substrate`. The release tree is a git archive, so it
   has no reflog and no dirty worktree. The check reads the symlink, requires
   `/proc/<pid>/cwd` to be that release directory, and asks the operator repo
   (`SUBSTRATE_REPO`, or `/root/src/repos/agent-substrate`) whether `<sha>` is
   an ancestor of the commit `git ls-remote origin refs/heads/main` returns.
   That lookup does not fetch and does not use the cached `origin/main` ref.
   The returned commit must already be in the local object store. Dirt and
   later commits in the operator checkout do not fail this mode: production
   is not running from that checkout. `ConditionPathExists` on the unit is
   the entry under `current`, which follows the symlink.

   When `WorkingDirectory` is still the operator checkout, the older rule
   holds: `/proc/<pid>/cwd` equals that directory; the process started after
   the checkout's last HEAD move; `packages/**`, `package.json` and `bun.lock`
   are clean; no commit between HEAD and `origin/main` changes those paths.

   Every git call runs with `--no-optional-locks` and never fetches, pulls or
   checks out.
5. Warnings, never failures: a diff between the installed unit file and
   `infra/vps/substrate-mcp.service`, and an inventory of every other
   `substrate-*` unit.

## A harness twin is not a stray

A twin from `docs/rehearsal.md` and a stray holder of the production port
differ in three places:

- **Port.** A twin never owns `7410`, `7411` or `6420` — `up` refuses them.
  Whatever owns `127.0.0.1:7410` is production or a stray, never a twin.
- **Checkout.** A twin runs from the checkout its `state.json` records.
  Production's `WorkingDirectory` is `/opt/agent-substrate/current`, and the
  process cwd is the resolved `releases/<sha>` directory. A twin is neither.
- **`state.json`.** A twin has one, in its run directory, naming its pid,
  ports and commit. A stray has none.

## Identifying a stray holder

Operator only. When something other than `MainPID` answers on the production
port:

```sh
# who owns the port, and which cgroup they belong to
ss -ltnp '( sport = :7410 )'
cat /proc/<pid>/cgroup
readlink /proc/<pid>/cwd
```

A cgroup outside `system.slice/substrate-mcp.service` with no `state.json`
anywhere naming that pid is a stray. The operator signals it and lets
`Restart=always` take the port, or runs `systemctl restart substrate-mcp` —
then re-runs the check. Retiring a stray is never done from an agent session:
starting the server from a session recreates the stray.

## Parity evidence

Dated readings, newest last. The `--json` fields (`mainPid`,
`nRestarts`, `startEpoch`, `headSha`, `originSha`, `healthzStatus`) fill one
row per run.

| Date (UTC) | MainPID | NRestarts | ExecMainStartTimestamp | healthz |
| --- | --- | --- | --- | --- |
| 2026-10-08 ~17:14 (discuss-time read) | 1525582 | 0 | 17:14:12 | pending proof run |
| 2026-10-08 ~20:40 (proof run, plan 16-05) | 1525582 | 0 | 17:14:12 (epoch 1791479652) | 200 |

The discuss-time read also recorded: cgroup
`system.slice/substrate-mcp.service`, the journal line "listening on
`http://127.0.0.1:7410` (index + greptime, anonymous, audit in memory, claims
fail-closed)", and the checkout at `ab62c91` equal to `origin/main`.

The proof run (`bun run parity:check --json`, exit 0, PASS, run by the
orchestrator under operator approval on 2026-10-08 ~20:40 UTC) also
recorded: `:7410` owned by pid 1525582 (equal to `MainPID`), cgroup
`0::/system.slice/substrate-mcp.service`, server entry
`packages/mcp-server/src/index.ts`; operator checkout HEAD `ab62c918`
vs `origin/main` `6417c92f` differing only by PR #21's `.planning` docs,
so the check counted it as serving `main`; `healthz` 200. Non-failing
warnings: the installed unit differs from the repo unit; inventory
`collector-grok`, `collector-herdr`, `collector-muse` and `dispatcher`
active/running, `host` inactive/dead, `skills-bridge` and `skills-sync`
failed, both timers active/waiting. The parity window itself was the
operator at about 17:14 UTC, as in the header.

The previous restart counter had reached 119855 before the window; the
counter starts over at 0 with the clean start above.

## Isolated harness proof (SC-2, plan 16-05 Task 1)

Proven 2026-10-08 from the worktree, instance `p16-proof`, run tag
`rh-p16-proof-mv00v314`. Only hosts, ports, key names and booleans are
recorded here — never values.

- `up`: twin on `http://127.0.0.1:17410`, images
  `postgres:16-alpine` and `greptime/greptimedb:v0.14.4`, checkout commit
  `33bfeb9ffc57a2c4216866f762c3ff387bcd1b0a`.
- `smoke` 4/4: `brief` ok, `emit` ok, `register` ok, `claim` ok
  (`claimed` true, `decision` granted).
- `ss -tnp` for the twin pid during the instance lifetime, hosts and ports
  only: `LISTEN` on `127.0.0.1:17410`; established peers all
  `127.0.0.1` to `127.0.0.1` on the two container host ports (scratch
  Postgres, scratch ledger). No `7410`, no non-loopback host.
- Scratch index live tests against `SUBSTRATE_TEST_PG_URL` (`graph-bind`,
  `index-store.{lease,memory,search}`): 68 pass / 0 fail.
- Targeted harness tests (`rehearsal-env`, `rehearsal`, `store-lock`):
  64 pass / 0 fail. Full `bun test`: 1198 pass / 56 skip / 0 fail
  (baseline 1129 pass held, growth from plans 16-01–16-04 tests).
  `bunx tsc --noEmit`: clean.
- `down`: stopped the twin pid, removed 2 containers. The
  label-filtered `docker ps -a` listing is empty and the run directory is
  gone.
- Zero-write evidence (reported 2026-10-08 ~20:40 UTC; counts run by the
  orchestrator under operator approval; proof run tag
  `rh-p16-proof-mv00v314`, filter `'rh-%'` covering every harness run
  tag): production Greptime `agent_events` rows with `graph_id` or
  `session_id` like `'rh-%'` = 0 (HTTP 200); production Postgres
  `graph_index` (`graph_id` like `'rh-%'`) = 0, `graph_nodes`
  (`graph_id` or `claim_session` like `'rh-%'`) = 0, `graph_steps`
  (`graph_id` like `'rh-%'`) = 0.

## Operator step: installing the repo unit

`infra/vps/substrate-mcp.service` on `main` runs from the pinned release.
`WorkingDirectory` and `ConditionPathExists` both use
`/opt/agent-substrate/current`, and the server settings live in the drop-in
`infra/vps/substrate-mcp.service.d/10-environment.conf`
(`EnvironmentFile=/etc/substrate/substrate.env`), not in the unit file.
Copying only the service file and restarting it does not build `current`
and does not install the drop-in. Follow the staged cutover in
`infra/vps/README.md`. Operator only, in its own window:

```sh
# 1. Build the first tree. This creates current and does not restart units.
SUBSTRATE_RELEASE_RESTART=0 infra/vps/deploy-release.sh <tag>

# 2. Install both units the default deploy restarts, and their drop-ins.
#    Back up anything already installed. collector-grok.env must exist
#    before step 3 or that unit will not start. Names only: see
#    infra/vps/README.md. Root-owned, mode 0600.
cp /etc/systemd/system/substrate-mcp.service /root/substrate-mcp.service.bak-<date>
cp /etc/systemd/system/substrate-collector-grok.service /root/substrate-collector-grok.service.bak-<date>
install -d -m 0755 /etc/systemd/system/substrate-mcp.service.d
install -d -m 0755 /etc/systemd/system/substrate-collector-grok.service.d
cp infra/vps/substrate-mcp.service /etc/systemd/system/substrate-mcp.service
cp infra/vps/substrate-mcp.service.d/10-environment.conf \
  /etc/systemd/system/substrate-mcp.service.d/10-environment.conf
cp infra/vps/substrate-collector-grok.service /etc/systemd/system/substrate-collector-grok.service
cp infra/vps/substrate-collector-grok.service.d/10-environment.conf \
  /etc/systemd/system/substrate-collector-grok.service.d/10-environment.conf

# 3. The collector env file must already exist (root-owned, mode 0600).
#    Names only, listed in infra/vps/README.md. Then the health-checked
#    deploy of the same tag. With SUBSTRATE_RELEASE_UNITS unset, the script
#    daemon-reloads and restarts substrate-mcp and substrate-collector-grok,
#    then polls /healthz. Do not restart again after it returns.
test -f /etc/substrate/collector-grok.env
infra/vps/deploy-release.sh <tag>
bun run parity:check --json
```

Step 3 is not MCP-only. The default unit list is both services, so installing
only the MCP unit and then running `deploy-release.sh` restarts Grok on its
old checkout unit, or starts it if it was stopped. Install both units and
the collector env file first. Do not `systemctl restart` between step 2 and
that deploy: a restart outside the script starts the new code without the
health check.

The new row goes in the evidence table above.

## Rollback

Two rollbacks, both operator only:

1. **The pinned release misbehaves.** Checking out a commit and restarting
   `substrate-mcp` does not change the code the service runs: the unit's
   `WorkingDirectory` is `/opt/agent-substrate/current`. Roll the symlink
   back instead.

   When `previous` exists, roll back both units the deploy restarted.
   `SUBSTRATE_RELEASE_UNITS` stays unset, so this is the same pair:

```sh
infra/vps/deploy-release.sh rollback
bun run parity:check --json
```

   The first successful publish has no `previous` symlink, so `rollback`
   exits with `no previous release to roll back to`. Restore both unit files
   from the commit before this change
   (`WorkingDirectory=/root/src/repos/agent-substrate`, and
   `EnvironmentFile=/etc/substrate/substrate.env` on both units), run
   `systemctl daemon-reload`, and restart `substrate-mcp` and
   `substrate-collector-grok`. They run the checkout again. Leave the release
   directory in place; the restored units do not use it.

   That older commit predates `scripts/parity-check.ts`, so re-run the check
   from a retained newer worktree or preserved copy that still has it (the
   check reads the unit's `WorkingDirectory` wherever the script itself runs
   from):

```sh
cd <newer-worktree> && bun run parity:check --json
```

   Rollback never starts the server from a user session, because that
   recreates the stray process. After `deploy-release.sh rollback`, the
   process cwd is the previous release and that sha is an ancestor of the
   `ls-remote` tip of `main`. After a first-cutover restore of the checkout
   unit, a FAIL naming only server-path drift from `origin/main` is expected:
   HEAD no longer matches the remote by design.
2. **The installed unit file goes wrong.** Restore both backups taken at
   install time and `daemon-reload`. If those restored units still use
   `current`, run `deploy-release.sh rollback` (it restarts both default
   units) instead of restarting MCP alone. If they are the pre-change
   checkout units, restart `substrate-mcp` and `substrate-collector-grok`,
   then re-run the check:

```sh
cp /root/substrate-mcp.service.bak-<date> /etc/systemd/system/substrate-mcp.service
cp /root/substrate-collector-grok.service.bak-<date> /etc/systemd/system/substrate-collector-grok.service
systemctl daemon-reload
systemctl restart substrate-mcp substrate-collector-grok
bun run parity:check --json
```

The harness needs no rollback: `bun run rehearsal down` removes everything
it made.

## The two approved production probes

Operator-approved for this phase's proof, and nothing else touches
production. After the harness smoke (`rh-<name>-<timestamp>` ids), both
counts must be 0 — the run tag's absence plus isolation by construction is
the proof the scratch run added nothing to production:

- In production Greptime, `count(*)` over `agent_events` for rows whose
  graph or session id starts with the run's `rh-` tag is 0.
- In the production Postgres graph tables, `count(*)` for rows whose graph
  or session id starts with the run's `rh-` tag is 0.

Copyable read-only statements (no credentials here — run them through the
operator's existing authenticated sessions):

```sql
-- Production Greptime (agent_events):
SELECT count(*) FROM agent_events WHERE "graph_id" LIKE 'rh-%' OR "session_id" LIKE 'rh-%';

-- Production Postgres (graph tables):
SELECT count(*) FROM graph_index WHERE graph_id LIKE 'rh-%';
SELECT count(*) FROM graph_nodes WHERE graph_id LIKE 'rh-%' OR claim_session LIKE 'rh-%';
SELECT count(*) FROM graph_steps WHERE graph_id LIKE 'rh-%';
```

Raw production row counts move with live traffic, so they cannot show that a
run added nothing; the tag counts can. Record both results beside the proof
row in the evidence table.

Results for the proof run (2026-10-08 ~20:40 UTC; counts run by the
orchestrator under operator approval; proof run tag
`rh-p16-proof-mv00v314`, filter `'rh-%'` covering every harness run
tag): production Greptime `agent_events` = 0; production Postgres
`graph_index` = 0, `graph_nodes` = 0, `graph_steps` = 0. Both probes at
0, so the scratch run added nothing to production.

## Who does what

Agents may: build and run the harness and its smoke on scratch stores; run
the host-only reads at any time (`systemctl show`/`status`, `ss -ltnp`,
`journalctl` reads, `/proc` reads, read-only git); write repo files in the
worktree; run `parity:check`, including the production `/healthz` GET,
within an operator-approved proof step.

Agents never: signal or stop any process their own harness instance did not
start, which includes the stray process and the unit; run state-changing
`systemctl` verbs; edit `/etc/systemd` or `/etc/substrate`; read environment
values; write to the operator checkout or its git state; query production
stores without approval.

The operator, in an approved window: retires a stray holder of `7410`;
optionally installs the repo unit; approves the read-only production probes
(`/healthz` and the `rh-` tag counts).

## Down-plane restore 2026-12-05

Owner report: only 8/10 observed planes running. Discovery on
`GET http://127.0.0.1:7410/healthz`: the `cache` and `lightrag` planes down
(breakers open), every other plane up. Two unrelated root causes.

### Dragonfly (cache plane) — memory cap below the binary's floor

Container `substrate-prod-dragonfly` was `Restarting (1)`, RestartCount
1897 at discovery (1901 on a later read — still climbing). It had been
created with `Memory=67108864` / `MemorySwap=67108864` (64MiB, no swap) and
the default thread count. The df-v2.1 binary sizes its proactor pool from
the host and exits at startup: "8 threads, so 2.00GiB are required.
Exiting...". Every start under the 64MiB cap failed the same way, so
`127.0.0.1:26379` never answered and the cache breaker stayed open.

Live fix shape: recreate pinning both halves — the binary's floor down and
the cap up. `--memory 1073741824 --memory-swap 1073741824` (1GiB, swap
equal to memory = no swap) and `dragonfly --logtostderr
--proactor_threads=2`, keeping `--restart unless-stopped`, host port
`127.0.0.1:26379:6379`, the existing `/data` volume (name
`e4d11a5451393b3e63378b092c1da77d8a3c472e0cdb36f2b3a9f5a1e93f77cc`), and the
redis PING healthcheck on 6379 in-container. This shape is pinned in the
repo twice: the staged unit `infra/vps/substrate-prod-dragonfly.service`
(operator-gated install, image
`docker.dragonflydb.io/dragonflydb/dragonfly`, v2.1 pinned by digest) and the installer
compose block in `scripts/substrate-install.sh` (`mem_limit: 1073741824`,
same command), so a fresh install or a unit-driven recreate cannot fall
back to 64MiB. Parity note: the live container's image reference is
untagged (resolves to `:latest` locally) while its binary reports df-v2.1
and the repo pins `:v2.1`; the operator confirms the pinned tag resolves
before any unit install. No image was pulled for this restore.

Rollback: there is no earlier good shape to roll back to — the previous
64MiB shape is the broken one. Rollback is stop + remove the container; the
cache plane is fail-open and its contents are rebuildable, so the host
keeps serving with the cache breaker open, exactly as it did while the
plane was down.

### LightRAG (lightrag plane) — deliberate standby, owner-directed restore

> **Retired (ADR 0029).** The operator removed the LightRAG service; this repository ships no LightRAG unit, probe or bridge. Kept as a record: do not run the steps below. Docs are served by the document index ([docs-search-ingest.md](../docs-search-ingest.md#document-index)); remove leftovers with `infra/vps/remove-lightrag.sh --dry-run`.

Container `substrate-prod-lightrag` was `Exited (137)` since 2026-11-29:
the deliberate Phase 94 / ADR 0012 standby stop, not a crash. Its
dependencies were up (Postgres on 25432, TEI `/health` 200 on 8080, LLM
bridge on 3012). On 2026-12-05 the owner directed restoration, re-promoting
it from standby.

Live fix shape: start the existing container as-is. It was NOT recreated,
because its full environment — the `LLM_BINDING*`, `EMBEDDING_BINDING*`,
`LIGHTRAG_API_KEY`, `LIGHTRAG_*_STORAGE` and `POSTGRES_*` variable sets
(40 env entries; names only were read) — exists only in its container
config. The one host file, `/etc/substrate/lightrag-pg.env`, carries only
the five `LIGHTRAG_PG_*` names, a different prefix from the `POSTGRES_*`
names the container reads, so no host file can rebuild it. The repo pin is
therefore the staged start-attach unit
`infra/vps/substrate-prod-lightrag.service`
(`ExecStart=/usr/bin/docker start --attach substrate-prod-lightrag`, no
`docker rm -f`), operator-gated like the TEI and Dragonfly units. A
recreate-style unit waits on an operator-built full env file; that is
future work, not part of this restore.

Rollback: `docker stop substrate-prod-lightrag` returns it to the ADR 0012
standby state. Nothing else changes.

### Verification probes

Read-only; run after either fix and again after any unit install:

```sh
# Cache plane answers on its host port (expect PONG):
redis-cli -p 26379 ping

# LightRAG answers on its host-network port (expect 200):
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:9621/health

# Both planes back in the aggregate (read the cache and lightrag rows):
curl -sf http://127.0.0.1:7410/healthz | jq .

# Neither container is restart-looping:
docker ps -a --filter name=substrate-prod-dragonfly --filter name=substrate-prod-lightrag
```

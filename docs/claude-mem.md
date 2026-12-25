# claude-mem

[claude-mem](https://github.com/thedotmack/claude-mem) (Apache-2.0) is a separate program that watches agent
sessions, distils tool use into "observations" and session "summaries", and keeps them in its own database on
this machine. The substrate records what agents did and holds the memory they write on purpose; it does not
distil a session by itself. The collector in `packages/collectors/src/claude-mem.ts` joins the two: claude-mem
does the capture and distilling, and its results enter the substrate through the same governed gate as every
other memory.

## Why a bridge

| Option | Verdict |
| --- | --- |
| Run claude-mem beside the substrate and nothing else | A second memory no other agent's brief or search can see, outside redaction, RBAC and quarantine. |
| Port its capture and observer into the substrate | Rebuilds hooks for many agents and a model pipeline that claude-mem already maintains. |
| **Forward its output through `POST /memory`** | One small collector. The store lock holds, and claude-mem can be removed without losing what was forwarded. |

No claude-mem code is copied or bundled here; the collector reads the JSON its worker serves on loopback.

## Setup

1. Install and configure claude-mem yourself by following its README. Its installer edits agent settings, and
   by its own documentation it sends usage analytics and updates itself unless you turn those off. The
   substrate neither installs nor manages it. `npx claude-mem status` prints the worker's port.
2. Turn on claude-mem's local API token: set `CLAUDE_MEM_LOCAL_API_TOKEN` in its `settings.json` (off by
   default, which lets anything on loopback read your history) and restart its worker. The collector will not run
   without `SUBSTRATE_CLAUDE_MEM_TOKEN` set to the same value. That token travels over plain http to an
   unauthenticated loopback port, so set `SUBSTRATE_CLAUDE_MEM_LOOPBACK_TOKEN_OK=1` to acknowledge that any local
   process bound to the worker port while the real worker is down receives it; the collector also probes the
   worker unauthenticated first and refuses to send the token unless the worker refuses that probe.
3. Name the projects to forward. A claude-mem project is the folder name it shows; a worktree is
   `project/worktree` and follows its project unless it has its own entry. `-` excludes one.

   ```sh
   export SUBSTRATE_CLAUDE_MEM_URL=http://127.0.0.1:<port>
   export SUBSTRATE_CLAUDE_MEM_TOKEN=<the worker's local API token>
   export SUBSTRATE_CLAUDE_MEM_LOOPBACK_TOKEN_OK=1   # step 2's acknowledgement
   export SUBSTRATE_CLAUDE_MEM_PROJECTS='agent-substrate=owner/repo,agent-substrate/private=-'
   ```

4. Give the collector a bearer for each surface whose sessions it forwards. It reads the per-surface token
   files like herdr does (`SUBSTRATE_TOKENS_DIR`). If `SUBSTRATE_TOKEN` is set, every write is attributed to
   that one token's surface instead.
5. Look before writing, then run it:

   ```sh
   bun packages/collectors/src/claude-mem.ts --once --backfill --dry-run
   bun packages/collectors/src/claude-mem.ts --once              # starts from now
   bun packages/collectors/src/claude-mem.ts --watch             # every 30 s
   ```

   `--backfill` sends everything claude-mem already holds for the mapped projects. Running it twice writes
   nothing new.

A project that appears later (a new worktree, or a new entry in the map) is forwarded from the same starting
time as the others.

State is one file, `claude-mem-offsets.json` under `SUBSTRATE_STATE_DIR` (or `SUBSTRATE_COLLECTOR_STATE`).
If it is damaged the collector stops instead of starting over at now.

## What is written

| claude-mem | Substrate |
| --- | --- |
| observation (any type but `sensitive`) | `fact` at `repo:<owner/repo>` |
| session summary | `fact` at `repo:<owner/repo>` |
| `sensitive` observation, user prompts, raw tool output, images | never read or never sent |
| summary of a session that has a `sensitive` observation | withheld; one recorded after the summary was sent does not recall it |
| a row that reads as an instruction to whoever recalls it | skipped, counted as `instruction-like` |
| `platform_source` `claude` | written as `claude-code`; `codex`, `cursor`, `grok-build`, `grok-bot`, `hermes`, `muse`, `omp`, `opencode` and `pi` keep their names; any other source is skipped |

Every write claims `agent-claimed` trust. Text an attacker put in a tool's output can still shape what
claude-mem's model writes; the rule-based instruction check catches the blunt cases, not a plausible false
statement, so treat these entries as leads to check.

Everything is a `fact`, never a `decision` or a `warning`, so a machine's reading of a session does not appear
in a brief as something in force. Each body opens with a line saying it is machine-distilled and unchecked.
The gate redacts, quarantines and applies RBAC and quotas as it does to any write, and cuts a body at the
memory text cap.

## When a write fails

A row is marked done only when the gate has answered for it for good (stored, parked for a
reviewer, or refused for what the row itself holds). An outage, a bad token, a missing token file or a missing grant holds that project's feed: the
collector prints why and retries the same row on the next pass, so nothing is dropped. `--once` exits 1 while
anything is held. A dry run names any surface with no token and exits 0; it exits 1 only if it cannot read.

## Limits

- A row that claude-mem adds with a time more than ten minutes behind the newest one already handled (an
  import or a device sync) is not picked up; run `--backfill` after one.
- Deleting or editing a row in claude-mem changes nothing already forwarded. Use the substrate's governed
  forget for that.
- No systemd unit ships with this. The worker runs as your user, so run the collector as that user.

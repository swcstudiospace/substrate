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

No claude-mem code is copied or bundled here.

## Why the database and not the worker's API

The collector opens `claude-mem.db` read-only. claude-mem's worker also serves this data over plain http on
loopback, but nothing there lets a client tell the real worker from another process holding the port, so a
client that sends the worker's token can lose it and be fed invented rows. A file read has no port and no token.

The price is a dependency on claude-mem's tables. The collector checks every column it reads before it reads
anything (written against claude-mem at `c16f5c82`), and stops with the name of the missing one if a release
changes them.

## Setup

1. Install and configure claude-mem yourself by following its README. Its installer edits agent settings, and
   by its own documentation it sends usage analytics and updates itself unless you turn those off. The
   substrate neither installs nor manages it.
2. Name the projects to forward. A claude-mem project is the folder name it shows; a worktree is
   `project/worktree` and follows its project unless it has its own entry. `-` excludes one.

   ```sh
   export SUBSTRATE_CLAUDE_MEM_PROJECTS='agent-substrate=owner/repo,agent-substrate/private=-'
   ```

   The database is `~/.claude-mem/claude-mem.db`; set `SUBSTRATE_CLAUDE_MEM_DB` if yours is elsewhere. Run the
   collector as the user who runs claude-mem.

3. Give the collector a bearer for each surface whose sessions it forwards. It reads the per-surface token
   files like herdr does (`SUBSTRATE_TOKENS_DIR`). If `SUBSTRATE_TOKEN` is set, every write is attributed to
   that one token's surface instead.
4. Look before writing, then run it:

   ```sh
   bun packages/collectors/src/claude-mem.ts --once --backfill --dry-run
   bun packages/collectors/src/claude-mem.ts --once              # first run: starts after what is there
   bun packages/collectors/src/claude-mem.ts --watch             # every 30 s
   ```

   `--backfill` sends everything claude-mem already holds for the mapped projects. Running it twice writes
   nothing new.

## Which model writes the notes

claude-mem can record a session and write no note at all: with its `claude` provider and a signed-out Claude
Code, prompts are saved and nothing else happens. `claude-mem-profile.ts` points it at an Ollama server you run,
so notes cost nothing per session and need no sign-in, and it turns off the paid fallback, usage analytics,
self-update and cloud sync.

```sh
export SUBSTRATE_CLAUDE_MEM_LLM_URL='http://<your-ollama-host>:11434/v1'
export SUBSTRATE_CLAUDE_MEM_LLM_MODEL='<a model that host lists>'
bun packages/collectors/src/claude-mem-profile.ts apply --dry-run   # the settings it would change
bun packages/collectors/src/claude-mem-profile.ts apply && claude-mem restart
bun packages/collectors/src/claude-mem-profile.ts check             # exit 1 when something stops notes appearing
```

`apply` changes only its own keys in `settings.json` and `telemetry.json`, and keeps the settings from before the first apply in
`settings.json.before-substrate`. `check` compares the settings, asks claude-mem's worker and the model server
whether they answer, and fails when prompts arrived in the last 24 hours (or since the worker started, if later)
and no note did. `CLAUDE_MEM_DATA_DIR`
is honoured, as claude-mem itself does.

The prompts and tool output of your sessions are sent to that server. Use one you control, on a network you
trust: a plain `http` address is not encrypted by this program.

## Running it as a service

```sh
bun packages/collectors/src/claude-mem-service.ts plan --repos ~/src/repos --owner <you>      # prints the map and the unit
bun packages/collectors/src/claude-mem-service.ts install --repos ~/src/repos --owner <you>   # writes them, starts nothing
bun packages/collectors/src/claude-mem-service.ts install --repos ~/src/repos --owner <you> --enable
```

It is a systemd user service, so it needs no root; enable lingering (`loginctl enable-linger`) if it should run
while you are logged out. The project map comes from the folders: each git checkout directly under `--repos` with
a github.com `origin` is mapped from its folder name. Two different repositories sharing a folder name are both
left out. `--owner` (repeatable) keeps only that owner's repositories, so clones of other people's projects stay
out; `install` requires it. The service runs the code in this checkout, on whatever branch it is on. Rerun `install` after adding a project; it replaces its own lines of the env file and keeps any others.
When `~/.config/substrate/tokens` exists and the env file names no token yet, `install` adds
`SUBSTRATE_TOKENS_DIR` for it, because a user service does not see your shell's environment. The unit reads `~/.config/substrate/claude-mem.env` and keeps
its offsets under `~/.local/state/substrate`. Review the `plan` output first: every listed project's distilled
notes become memory that every agent working in that repository can recall.

A project added to the map later is forwarded from the rows the collector has not yet passed; run `--backfill`
once to send its history.

State is one file, `claude-mem-offsets.json` under `SUBSTRATE_STATE_DIR` (or `SUBSTRATE_COLLECTOR_STATE`): for
each table the highest row id handled, the revisions of summaries claude-mem has edited in place, and the rows still
waiting for the gate. If it is damaged the collector stops instead of starting over. If claude-mem's database is
replaced (a reinstall), the collector says so and treats it like a first run.

## What is written

| claude-mem | Substrate |
| --- | --- |
| observation (any type without `sensitive` in it, however the word is disguised; a type that is not plain ASCII after folding, or longer than 500 characters, is withheld too) | `fact` at `repo:<owner/repo>` |
| session summary | `fact` at `repo:<owner/repo>` |
| `sensitive` observation, or any row of a project that is not mapped | its text is not read |
| user prompts, raw tool output, images | never read |
| summary of a session that has a `sensitive` observation | withheld; one recorded after the summary was sent does not recall it |
| a row that reads as an instruction to whoever recalls it | skipped, counted as `instruction-like` |
| `platform_source` `claude` | written as `claude-code`; `codex`, `cursor`, `grok-build`, `grok-bot`, `hermes`, `muse`, `omp`, `opencode` and `pi` keep their names; any other source is skipped |

Invisible and control characters are removed from the text. The instruction check also runs with compatibility
characters (such as full-width letters) folded, and a row with a word that mixes Latin with Cyrillic or
Latin-looking Greek letters is withheld as `instruction-like`. Long fields, lists and bodies are cut (8,000 characters a field, 50 list items,
16,000 a body).

Every write claims `agent-claimed` trust. Text an attacker put in a tool's output can still shape what
claude-mem's model writes; the rule-based instruction check catches the blunt cases, not a plausible false
statement, so treat these entries as leads to check.

Everything is a `fact`, never a `decision` or a `warning`, so a machine's reading of a session does not appear
in a brief as something in force. Each body opens with a line saying it is machine-distilled and unchecked.
The gate redacts, quarantines and applies RBAC and quotas as it does to any write.

## When a write fails

- **The server cannot take writes** (unreachable, `429`, `5xx`, `404`): the pass ends where it is and resumes
  from there.
- **The gate turns this write away** (a bad or missing token, a missing grant, a write already in flight): the
  row waits and is tried again each pass, while later rows carry on. The collector prints why. At 1,000 waiting
  rows a table stops reading until some are accepted, so nothing is dropped.
- **The gate answers for good** (stored, parked for a reviewer, or refused for what the row itself holds): the
  row is done.

`--once` exits 1 while anything is held. A dry run names any surface with no token and exits 0; it exits 1 only
if it cannot read the database.

## Limits

- A session summary that claude-mem grows is written again as a new `fact`; the earlier one stays. An
  observation is sent once: later changes claude-mem makes to it are not.
- Deleting a row in claude-mem, or marking it merged into another project after it was sent, changes nothing
  already forwarded. Use the substrate's governed forget for that.
- The service installer is for Linux with systemd. Elsewhere, run `--watch` under your own supervisor.

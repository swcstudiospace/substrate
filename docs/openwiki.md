# OpenWiki ingest

OpenWiki is the codebase knowledge base Ultrathink consults. It replaces the removed RAG layer in the workflow. It is the
OpenDeepWiki service vendored in the Ultrathink repository (`kb/`); deploying it is that repository's
`docs/ops/runbook-kb-deploy.md`. This page covers getting this repository, including `.planning/`, into it.

## Practice

- **Ingest on merge.** When a task is complete and merged to `main`, the wiki is regenerated from that commit. The timer
  checks `origin/main` every 15 minutes, so no one has to remember.
- **Manual run** (for example right after a merge):

  ```sh
  systemctl start substrate-openwiki-ingest.service
  journalctl -u substrate-openwiki-ingest.service -n 50
  ```

  Or directly, with the variables below in the environment:

  ```sh
  # list what would be staged; fetches into the state directory, never contacts OpenWiki
  SUBSTRATE_OPENWIKI=on SUBSTRATE_OPENWIKI_STATE_DIR=/tmp/openwiki-dry bun scripts/openwiki-ingest.ts --dry-run
  bun scripts/openwiki-ingest.ts             # ingest origin/main unless already ingested
  bun scripts/openwiki-ingest.ts --force     # regenerate even if ingested, or after a failed generation
  ```

## What is ingested

The tracked regular files of `main`. Not staged: `node_modules/`, `.env` and `*.env` files, key, certificate and keystore
files, every hidden path, symlinks, binaries, non-UTF-8 files and files over 1 MiB. Data and config files (JSON, YAML, TOML, text and the
like, or no extension) are also left out when their name mentions a credential, secret, token, password, auth, OAuth, API
key, JWK, key pair, private key or service account. Under a directory whose name ends in `secrets` or `credentials` only
Markdown is staged. Backup copies (`.bak`, `.old`, `~`, ...) are judged by the original name. Source and Markdown about
those subjects stay.

Text also passes the Substrate redactor, which matches known credential shapes only. It is a backstop, not a guarantee: a
secret written into source or prose in another shape reaches OpenWiki and its model provider, so it must not be committed.

OpenWiki's generator ignores dot-prefixed paths, so `.planning/` appears in the wiki as **`planning-docs/`**.

## How a run behaves

| Situation | Result |
| --- | --- |
| `main` is the commit already ingested and OpenWiki holds it Completed | `up-to-date`, nothing else happens |
| `main` is the commit already ingested but the wiki is gone or Failed | regenerated |
| New commit | files staged, OpenWiki (re)generates, the watermark advances when it reports Completed |
| OpenWiki unreachable or refuses | exit 1, watermark unchanged, the next run retries |
| Generation reports Failed | exit 1, watermark unchanged; that commit is not retried without `--force` |
| Generation outlasts the wait | `pending`; a later run advances the watermark once it has completed |
| A generation is already running | `busy`; the next run tries again |

A registration that OpenWiki does not report as private, or that imports another directory than
`SUBSTRATE_OPENWIKI_SERVER_PATH`, is refused. The state is `state.json` in the state directory. A regeneration is a full one: it spends model calls, and OpenWiki clears
the old pages while it rebuilds them.

## Publication log and worktree retention (FR-33)

Every run records itself in `publications.jsonl` in the state directory — who ran it (the OS user),
how (the systemd service or a manual invocation), what (the head sha and, for a publishing run, the
staged file count), when, and from which tree (the state directory and the server path). A run that
stages a tree writes its `staged` record **before** OpenWiki is asked to generate, and fails without
publishing if that record cannot be written: no publication is ever unlogged. A run that stops before
staging (up-to-date, busy, failed, dry run) writes only its `outcome` record; a run that stops on an
error records the outcome `failed`, after its `staged` record when it had already staged. A dry run
whose log cannot be written warns and carries on.

The state directory is the worktree, and its retention rule is: it holds exactly `mirror.git/`,
`source/`, `state.json`, `publications.jsonl` and the run lock `ingest.lock`. A run that may publish
holds an exclusive `flock(2)` on that file before it touches `source.next/` or `source/`, and writes
its pid there while it holds it; a second run that finds the lock held stops as `busy` and names that
pid. The kernel drops the lock when its holder exits or is killed, so a crashed run's lock needs no
breaking, and a pid left in the file (even one reused by another process) holds nothing; the file
itself stays. The lock is taken through `scripts/openwiki-lock.c`, which Bun compiles when the lock is
first taken (`bun:ffi`'s `cc`, no libc headers needed), so a run that may publish needs Linux (glibc or
musl) or macOS; a dry run takes no lock and runs anywhere. A crashed run's `source.next/` leftover is removed by the next run
that is not a dry run, once it holds the lock (a dry run changes nothing there and names it as a
stray); any other entry, a crashed state write's `state.json.tmp` included, is a stray — it is named
in that run's log records (`strays`) for the census to act on, never silently kept and never deleted
unseen. The log is kept owner-only (`0600`): each append narrows an existing log's mode first.

## Variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `SUBSTRATE_OPENWIKI` | off | `on` enables the script |
| `SUBSTRATE_OPENWIKI_URL` | none | OpenWiki API base URL: `https`, or `http` on loopback only; no credentials in it |
| `SUBSTRATE_OPENWIKI_EMAIL` | none | account that owns the repository in OpenWiki |
| `SUBSTRATE_OPENWIKI_PASSWORD` | none | its password |
| `SUBSTRATE_OPENWIKI_REPO` | `swcstudiospace/agent-substrate` | `owner/name` in OpenWiki |
| `SUBSTRATE_OPENWIKI_REPO_URL` | the GitHub HTTPS URL of the repo | git remote whose `main` is ingested: HTTPS, SSH or a path; no embedded credentials (use git's credential store) |
| `SUBSTRATE_OPENWIKI_STATE_DIR` | `/var/lib/substrate/openwiki` | mirror, staged tree (`source/`) and state |
| `SUBSTRATE_OPENWIKI_SERVER_PATH` | `<state dir>/source` | the staged tree's path as the OpenWiki server sees it |
| `SUBSTRATE_OPENWIKI_WAIT_S` | 3600 | how long one run waits for a generation |

## One-time setup

1. Run OpenWiki (Ultrathink's `docs/ops/runbook-kb-deploy.md`), with a working model adapter and an admin account.
2. Allow it to import the staged directory. For the Compose deployment, add a local override file (kept out of git) and
   pass it with a further `-f`:

   ```yaml
   services:
     opendeepwiki:
       environment:
         - LOCAL_IMPORT_ROOT=/host/openwiki
       volumes:
         - /var/lib/substrate/openwiki/source:/host/openwiki:ro
   ```

   Create the directories first:

   ```sh
   install -d -m 0700 /var/lib/substrate/openwiki
   install -d -m 0755 /var/lib/substrate/openwiki/source
   ```

   The state directory is closed to other users. A container reaches `source/` through the mount; an OpenWiki running
   directly on the host must run as root to read it, or be given a `SUBSTRATE_OPENWIKI_STATE_DIR` it can traverse.
3. Create `/etc/substrate/substrate-openwiki.env` (mode 0600) with `SUBSTRATE_OPENWIKI=on`, the URL, email, password and,
   for the override above, `SUBSTRATE_OPENWIKI_SERVER_PATH=/host/openwiki`.
4. Install the units:

   ```sh
   install -m 0644 infra/vps/substrate-openwiki-ingest.service infra/vps/substrate-openwiki-ingest.timer /etc/systemd/system/
   install -d -m 0755 /etc/systemd/system/substrate-openwiki-ingest.service.d
   install -m 0644 infra/vps/substrate-openwiki-ingest.service.d/30-sandbox.conf.example \
     /etc/systemd/system/substrate-openwiki-ingest.service.d/30-sandbox.conf
   systemctl daemon-reload
   systemctl enable --now substrate-openwiki-ingest.timer
   ```

The repository is registered in OpenWiki as **private**, because it carries the planning documents. Making it public
publishes its wiki wherever the service is exposed.

## Reading it from Ultrathink

Ultrathink reads a local copy, not the service. After a generation:

```sh
<ultrathink clone>/bin/ultrathink-kb sync --base-url <OpenWiki URL> --repo swcstudiospace/agent-substrate
```

See Ultrathink's `docs/how-to/use-local-knowledge-base.md`.

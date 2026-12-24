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
  bun scripts/openwiki-ingest.ts --dry-run   # list what would be staged; fetches, never contacts OpenWiki
  bun scripts/openwiki-ingest.ts             # ingest origin/main unless already ingested
  bun scripts/openwiki-ingest.ts --force     # regenerate even if ingested, or after a failed generation
  ```

## What is ingested

The tracked regular files of `main`. Not staged: `node_modules/`, `.env` and `*.env` files, key, certificate and keystore
files, every hidden path, symlinks, binaries and files over 1 MiB. Data and config files (JSON, YAML, TOML, text and the
like, or no extension) are also left out when their name mentions a credential, secret, token, password, auth, key pair,
private key or service account, or when they sit under a `secrets/` or `credentials/` directory. Source and Markdown about
those subjects stay. Text also passes the Substrate redactor.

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

The state is `state.json` in the state directory. A regeneration is a full one: it spends model calls, and OpenWiki clears
the old pages while it rebuilds them.

## Variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `SUBSTRATE_OPENWIKI` | off | `on` enables the script |
| `SUBSTRATE_OPENWIKI_URL` | none | OpenWiki API base URL: `https`, or `http` on loopback only |
| `SUBSTRATE_OPENWIKI_EMAIL` | none | account that owns the repository in OpenWiki |
| `SUBSTRATE_OPENWIKI_PASSWORD` | none | its password |
| `SUBSTRATE_OPENWIKI_REPO` | `swcstudiospace/agent-substrate` | `owner/name` in OpenWiki |
| `SUBSTRATE_OPENWIKI_REPO_URL` | the GitHub HTTPS URL of the repo | git remote whose `main` is ingested |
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

   Create the directory first (`install -d -m 0755 /var/lib/substrate/openwiki/source`).
3. Create `/etc/substrate/substrate-openwiki.env` (mode 0600) with `SUBSTRATE_OPENWIKI=on`, the URL, email, password and,
   for the override above, `SUBSTRATE_OPENWIKI_SERVER_PATH=/host/openwiki`.
4. Install the units:

   ```sh
   install -m 0644 infra/vps/substrate-openwiki-ingest.service infra/vps/substrate-openwiki-ingest.timer /etc/systemd/system/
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

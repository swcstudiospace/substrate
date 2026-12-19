# Binary artefact store (F12)

Substrate 40, SPE-51530. Content-addressed bytes an agent hands to another through the fabric, scoped like memory. Off by default; with the flag off the three tools answer `artefacts-disabled` and nothing is stored. No Postgres migration.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_ARTEFACTS` | off | `on` enables `artefact_put`, `artefact_get`, `artefact_list`. Needs `SUBSTRATE_ARTEFACT_DIR` or the boot is refused. |
| `SUBSTRATE_ARTEFACT_DIR` | none | An absolute directory the server may write: `blobs/` (the existing `LocalBlobStore`) and `refs/` (one directory per scope, one manifest per digest in it). The server is its only writer. |
| `SUBSTRATE_ARTEFACT_MAX_BYTES` | 4194304 | Largest single artefact. v1 is one call; there is no chunked upload. |
| `SUBSTRATE_ARTEFACT_QUOTA_BYTES` | unlimited | Per-scope total of distinct artefact bytes. |

## Tools

- `artefact_put { name, media_type, content_base64, scope? }`: stores the bytes and returns `{digest, bytes, scope, name, media_type, deduped}`, plus `noted` on a new put. The same bytes again in the scope dedupe (the first manifest stands, no quota is added), concurrent puts included: puts to one scope run one at a time and a manifest is never replaced.
- `artefact_get { digest, scope? }`: `{name, media_type, bytes, owner, created_at, content_base64}`, verified against the digest. A blob that fails the check is refused (`artefacts-unavailable`), never served.
- `artefact_list { scope?, limit? }`: manifests only, newest first, never bytes.

## Scope and access

`scope` defaults to `agent:<your surface>`. A governed (F14-registered) scope needs a write grant to put and a read grant to get or list; an unregistered scope is open to any authenticated surface. A read answers from the caller's scope only: a digest another scope holds is the same `not-found`, so a read never confirms another scope's content. Each new put is noted on the ledger (`artefact.stored`: scope, digest, size, media type; never the name or the bytes). A note the ledger would not store leaves the artefact stored: the answer carries `noted: false` and one stderr line names the digest and scope; a repeat put dedupes and emits nothing, so the note is recorded by hand. Refused puts (over the cap or quota, bad input) store nothing.

Local disk only; S3 stays operator-gated and is not wired.

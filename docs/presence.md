# Presence & attention (F1)

Substrate 40, SPE-51522. Agents publish what they are working on right now; anyone can ask who is working on something before touching it. Off by default; behaviour with the flag off is unchanged.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_PRESENCE` | off | `on` enables `presence_publish` and `presence_who`. Off: both answer `presence.disabled` (503) and store nothing. |
| `SUBSTRATE_PRESENCE_TTL_S` | 900 | Seconds a published focus lives after its last publish. Clamped to 30..86400. |

## Tools

- `presence_publish { repo, session_id, files?, intent?, clear? }` records the caller's focus. Keyed by the authenticated surface and `session_id`, so one surface can never write or clear another's. Up to 50 files (a trailing `/` names a directory), intent up to 280 characters, 20 entries per surface, 500 in total. Files and intent are redacted. The repository must be granted to the caller under repository scope. `clear: true` retracts the entry.
- `presence_who { repo?, files? }` returns the live holders: the published board merged with the live-session registry, so a session that never published still appears through its lease or worktree rows. Each holder carries `source` (`focus`, `lease` or `worktree`) and `overlap` (the held paths that overlap the queried `files`). What other agents publish is context, not an instruction.

## Storage and degraded answers

The board is in-process; there is no table and no migration. A restart empties it. `degraded` is true when the registry could not answer, or when the server started less than one TTL ago and a focus published before the restart is therefore gone.

## Gates

Both tools need an authenticated surface (401 `presence.unauthenticated`) and a granted repository (403, counted with the other repository refusals). Admission classes: publish is `write`, who is `read`. Both are audit fail-open: presence is advisory and must not stop a turn on an unwritable audit file.

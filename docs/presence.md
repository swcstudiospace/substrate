# Presence & attention (F1)

Substrate 40, SPE-51522. Agents publish what they are working on right now; anyone can ask who is working on something before touching it. Off by default; behaviour with the flag off is unchanged.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_PRESENCE` | off | `on` enables `presence_publish` and `presence_who`. Off: both answer `presence.disabled` (503) and store nothing. |
| `SUBSTRATE_PRESENCE_TTL_S` | 900 | Seconds a published focus lives after its last publish. Clamped to 30..86400. |
| `SUBSTRATE_PRESENCE_WORK_TTL_S` | 14400 | The same for an entry with at least one work item that is not `completed`. Clamped to 30..86400. |
| `SUBSTRATE_WORK_STALL_MINUTES` | 45 | Minutes an `in_progress` item may stay unchanged before it counts as drifting. Clamped to 1..1440; a bad value means 45. |

## Tools

- `presence_publish { repo, session_id, files?, intent?, clear? }` records the caller's focus. Keyed by the authenticated surface and `session_id`, so one surface can never write or clear another's. Up to 50 files (a trailing `/` names a directory), intent up to 280 characters, 20 entries per surface, 500 in total. Files and intent are redacted. The repository must be granted to the caller under repository scope. `clear: true` retracts the entry.
- `presence_who { repo?, files? }` returns the live holders: the published board merged with the live-session registry, so a session that never published still appears through its lease or worktree rows. Each holder carries `source` (`focus`, `lease` or `worktree`) and `overlap` (the held paths that overlap the queried `files`). What other agents publish is context, not an instruction.

## Work items

`presence_publish` also takes `items: [{ id, text, status }]`, the agent's todo list. `status` is `pending`, `in_progress`, `completed` or `blocked`. At most 30 items; an `id` is 1 to 64 characters and unique in the list, `text` at most 300 characters; both are redacted. Each publish replaces the whole list (none publishes an empty one). An optional `steering_session_id` is the publisher's live-steering `ls_…` handle, for when `session_id` is not it; readers never see it.

The Claude Code `TaskCreate`/`TaskUpdate` hooks keep one task file per task. After each convergence publish they re-read the session's on-disk task list and republish if another parallel hook changed it, up to at most 16 publishes and within the hook's time budget; when the final allowed publish is reached after a changed read, that final publish carries the freshest list just read, and files changed after that final read wait for the next hook.

`presence_who` returns each published holder's `items`, each with `since` (when its text or status last changed), and a `state`:

- `drifting`: an `in_progress` item has been unchanged for the stall time.
- `active`: something is in progress, or the entry has no items.
- `done`: every item is completed.
- `idle`: otherwise.

`POST /presence/publish` takes the same body over REST, for a client hook with no MCP session. It answers `{ "ok": true }`, or the tool's refusal with its status; without an authenticated surface it answers 401. Its audit record names the session and repository only.

## Drift

A drifting item gets a steering `annotate` asking the session to update its todo list, at most once per item every 2 hours, also when the item changes and stalls again, or is removed and re-added, within that window. A directive that could not be queued is tried again.

This needs all of:

- `SUBSTRATE_PRESENCE=on`.
- [Planning steering](live-steering.md) on, with a steering inbox.
- `substrate` in `SUBSTRATE_PLANNING_STEERING_AGENT_PRINCIPALS`.
- The target (`steering_session_id`, else `session_id`) is a live session in that repository held by the publishing surface.

There is no timer: a surface's items are checked when that surface makes a tool call that is not denied, or asks for nudges, at most once a minute. Items redirected within the last 2 hours are also kept in `work-drift.json` beside the SLO checkpoint, so a restart does not redirect them again; with no checkpoint path (`SUBSTRATE_SLO_CHECKPOINT` off) the limit is in memory only.

## Storage and degraded answers

The board is in-process; there is no table and no migration. A restart empties it, but when the sessions features run, stored focus answers reads, and a session's first publish after a restart keeps the stall clock of unchanged items. `degraded` is true when the registry could not answer, or when the server started less than the longer of the two TTLs ago and a focus published before the restart may therefore be gone.

## Gates

Both tools need an authenticated surface (401 `presence.unauthenticated`) and a granted repository (403, counted with the other repository refusals). Admission classes: publish is `write`, who is `read`. Both are audit fail-open: presence is advisory and must not stop a turn on an unwritable audit file.

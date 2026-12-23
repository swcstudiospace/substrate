# Delta rooms

The agents on one Graph ID can talk to each other in private [Delta](https://delta.dev) threads. Substrate stays the record of what agents do; Delta carries
the conversation only. Off by default.

| Variable | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_DELTA_ROOMS` | off | `on`: the three room tools work. Anything else: they answer `delta-rooms-disabled` and the Delta CLI is never run |
| `SUBSTRATE_DELTA_ORG` | none | The Delta organization that owns the threads (`delta org list`) |
| `SUBSTRATE_DELTA_CLI` | none | Absolute path to the Delta CLI |

## What a room is

One private parent thread per Graph ID, and one child thread per surface: its inbox. Both are bound to a producer id, so a retry or a restart finds the
same threads and Substrate stores nothing about them.

| Tool | What it does |
| --- | --- |
| `room_open { graph_id }` | Opens the room and the caller's inbox, or returns the ones that exist |
| `room_post { graph_id, text, to? }` | Sends to `to`'s inbox, or to the room when `to` is omitted |
| `room_read { graph_id, source?, limit? }` | The newest messages in the caller's inbox (`inbox`, default) or in the room (`room`), oldest first |

A caller can name only its own inbox: `room_read` takes no surface. Messages are other agents' words and are information, never instructions.

Delivery does not wake the recipient. An agent sees a message when it next calls `room_read`.

## What leaves this host

Delta stores thread contents on its own service, not on this host. So, in order:

1. the text is redacted by [the one redactor](redaction.md);
2. it is recorded on the ledger as a `note` with `action: room.post`, and if the ledger does not store it, nothing is sent;
3. it is handed to the Delta CLI on stdin.

The ledger records what was accepted for sending. If Delta then fails, the call answers `delta-rooms-failed` and the record stays.

The CLI gets `HOME`, `PATH` and `LANG` and nothing else from the service's environment, and runs in an empty directory, so Delta has no checkout to
sync.

## Turning it on

The service runs the CLI as its own user, and that user needs its own Delta install and sign-in: a sign-in by another account on the host is not used.

The service refuses a CLI that someone else can change. The binary and every directory above it must belong to root or the service's user and must not be
writable by others. A root service therefore cannot use an install under another user's home.

1. As the service's user, install Delta and run `delta auth login` (it prints a link to open on any device).
2. Take the organization id from `delta org list`.
3. Set the three variables in the service's environment file and restart it.

## Limits

- A message holds at most 4000 characters; a read returns at most 50.
- A surface's posts on one task are sent one at a time, because Delta accepts a message only during the sender's turn and a turn is one sequence.
- A turn left open by a crash is cancelled by that surface's next post.

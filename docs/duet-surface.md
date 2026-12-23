# The duet surface

`duet` is Claude Duet's surface. A Duet task reaches the host through its
connector, holds its own live session, and reads and sends steering directives
with its own bearer. It runs no collector and projects no MCP config.

## Connect

On the host, from a checkout of `main`:

```
sudo infra/vps/enable-duet.sh            # send notes (annotate, redirect)
sudo infra/vps/enable-duet.sh --operator # also pause
sudo infra/vps/enable-duet.sh --remove   # revoke
```

The script deploys `origin/main` first when the pinned release predates this
surface (`deploy-release.sh` with its preflight enforced), mints
`SUBSTRATE_TOKEN_DUET` in the server env file, writes the client copy to
`~/.config/substrate/duet.token` (0600) for the account the connector runs as,
restarts `substrate-mcp` and checks health. A failed check restores the previous
env file.

## What each grant allows

Both grants set `SUBSTRATE_PLANNING_STEERING`, `SUBSTRATE_STEERING_MESSAGING`
and `SUBSTRATE_BRIEF_SESSIONS` on, and need
`SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE` on already.

| | default | `--operator` |
| --- | --- | --- |
| Own live session, read and acknowledge what is queued for it | yes | yes |
| See live sessions in a repository (the redacted session digest) | yes | yes |
| Send `annotate` or `redirect` to a live session (`steering_message`, 1,024 bytes) | yes | yes |
| Queue `pause` (`steering_queue`) and read any session's inbox | no | yes |
| Every other operator action | no | **yes** |

`SUBSTRATE_OPERATOR_TOKENS` is not a steering-only list. An operator bearer can
also run governed forgetting, write memory-scope, skill-lending and shadow
grants, publish FSM contract tables, rule HTIL cases, replay consumers and
reconcile the event outbox. Choose `--operator` only if Duet should hold that.

The token file is readable by every process under that account. Session
bindings separate sessions, not processes; see
[live-steering.md](live-steering.md).

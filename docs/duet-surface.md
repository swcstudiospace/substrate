# The duet surface

`duet` is Claude Duet's surface. A Duet task reaches the host through its
connector, holds its own live session, and reads and sends steering directives
with its own bearer. It runs no collector and projects no MCP config.

## Connect

On the host, from a clone that root owns, so no other account can change the
script before `sudo` runs it:

```
sudo git clone https://github.com/swcstudiospace/substrate.git /root/substrate-duet
sudo /root/substrate-duet/infra/vps/enable-duet.sh             # send notes (annotate, redirect)
sudo /root/substrate-duet/infra/vps/enable-duet.sh --operator  # also pause
sudo /root/substrate-duet/infra/vps/enable-duet.sh --remove    # revoke
```

`--user NAME` names the account the connector runs as; it defaults to the one
that ran `sudo`.

When the pinned release predates this surface the script first deploys the
clone's own commit with `deploy-release.sh`, preflight enforced; it refuses a
clone the running user does not own. It then mints a new `SUBSTRATE_TOKEN_DUET`
on every run, restarts `substrate-mcp`, checks health and writes the client copy
to `~/.config/substrate/duet.token` (0600) as that account. A failure puts the
previous env file back; it stays next to the env file as `.bak-duet`.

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

The token file is readable by every process under that account, so any of them
can use whatever grant Duet holds. Session
bindings separate sessions, not processes; see
[live-steering.md](live-steering.md).

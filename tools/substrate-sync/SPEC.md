# substrate-sync — DEPRECATED

The Linear/Notion sync implementation formerly in this directory
(`client.sh drain/sync`, `queue.sh`) was removed with no in-diff replacement.
`client.sh` and `queue.sh` are now stubs that exit 69 naming this file, so a
caller script that still invokes them fails with an actionable migration
message instead of `file-not-found`.

Migration check for existing invokers: search cron/systemd units, shell
profiles, and wrapper scripts for `substrate-sync/client.sh` or
`queue.sh`; repoint them at the current mcp-server surfaces (or delete the
invocation if the sync is no longer wanted), then remove these stubs.

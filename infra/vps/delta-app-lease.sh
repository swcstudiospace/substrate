#!/usr/bin/env bash
# The ExecStart of substrate-delta-app.service: root's Delta app, which substrate-mcp's room and huddle CLI calls talk to.
# The app exits without a held stdin lease, so a silent reader holds its stdin open. `exec` makes the app the unit's main process: when it dies the
# unit ends (systemd then stops the reader too) and Restart= brings it back.
exec /root/.local/delta-svc.app/bin/delta-app --database-dir /root/.local/share/delta --no-window --stdin-lease < <(exec tail -f /dev/null)

#!/bin/sh
# DEPRECATED (F-1): the substrate-sync Linear/Notion sync scripts were removed.
# Invoking this stub means a caller script still expects the old drain/sync
# subcommands; fail loudly with a migration message instead of a bare
# file-not-found. Migrate the caller to the current mcp-server surfaces
# (see tools/substrate-sync/SPEC.md) and delete the invocation.
echo "substrate-sync client.sh: deprecated/removed; migrate caller off client.sh drain/sync (see tools/substrate-sync/SPEC.md)" >&2
exit 69

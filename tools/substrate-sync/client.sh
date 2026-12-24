#!/bin/sh
# DEPRECATED (F-1): the substrate-sync Linear/Notion sync scripts were removed.
# Invoking this stub means a caller script still expects the old drain/sync
# subcommands; fail loudly with a migration message instead of a bare
# file-not-found. Migrate the caller to the current mcp-server surfaces
# (see tools/substrate-sync/SPEC.md) and delete the invocation.
# Source-safe: only an executed stub exits; a sourced stub defines nothing
# fatal and returns the migration status to the sourcing shell.
case "$0" in
*client.sh)
	echo "substrate-sync client.sh: deprecated/removed; migrate caller off client.sh drain/sync (see tools/substrate-sync/SPEC.md)" >&2
	exit 69
	;;
*)
	echo "substrate-sync client.sh: deprecated/removed; migrate caller off client.sh drain/sync (see tools/substrate-sync/SPEC.md)" >&2
	return 69 2>/dev/null || exit 69
	;;
esac

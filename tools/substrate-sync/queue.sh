#!/bin/sh
# DEPRECATED (F-1): see client.sh in this directory.
# Source-safe: wrappers that sourced queue.sh keep callable stubs that fail
# with the deprecation notice (exit 69) instead of "command not found".
_queue_deprecated() {
	echo "substrate-sync queue.sh: deprecated/removed; migrate caller off queue.sh (see tools/substrate-sync/SPEC.md)" >&2
	return 69
}
queue_enqueue() { _queue_deprecated "$@"; }
queue_dequeue() { _queue_deprecated "$@"; }
queue_drain() { _queue_deprecated "$@"; }
queue_sync() { _queue_deprecated "$@"; }
queue_list() { _queue_deprecated "$@"; }
queue_peek() { _queue_deprecated "$@"; }
# Executed directly (not sourced): fail as the migration stub. Sourced: $0 is the shell.
case "$0" in
*queue.sh)
	echo "substrate-sync queue.sh: deprecated/removed; migrate caller off queue.sh (see tools/substrate-sync/SPEC.md)" >&2
	exit 69
	;;
esac

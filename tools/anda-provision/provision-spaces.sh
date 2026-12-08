#!/usr/bin/env bash
# Provisions substrate Spaces in a Nexus database. The Nexus server holding
# the database must be STOPPED: the tool takes the database writer lock and
# refuses to run against a live server.
#
# Usage: provision-spaces.sh <db-path> <space-id> [space-id...]
# Env:   ANDA_DB_CHECKOUT — the pinned anda-db checkout. Defaults to the
#        anda-db-* directory under ~/.cache/substrate-anda (the setup:anda
#        cache layout).
set -euo pipefail

if [ -z "${ANDA_DB_CHECKOUT:-}" ]; then
	for candidate in "$HOME"/.cache/substrate-anda/anda-db-*; do
		if [ -d "$candidate/rs/anda_cognitive_nexus_server" ]; then
			ANDA_DB_CHECKOUT="$candidate"
			break
		fi
	done
fi
: "${ANDA_DB_CHECKOUT:?no pinned anda-db checkout found; set ANDA_DB_CHECKOUT}"

DB="${1:?usage: provision-spaces.sh <db-path> <space-id>...}"
shift
[ "$#" -ge 1 ] || { echo "at least one space id is required" >&2; exit 2; }

HERE="$(cd "$(dirname "$0")" && pwd)"
EXAMPLES="$ANDA_DB_CHECKOUT/rs/anda_cognitive_nexus_server/examples"
mkdir -p "$EXAMPLES"
cp "$HERE/provision_spaces.rs" "$EXAMPLES/provision_spaces.rs"

args=(--db "$DB")
for space in "$@"; do args+=(--space "$space"); done
cd "$ANDA_DB_CHECKOUT"
exec cargo run -q -p anda_cognitive_nexus_server --example provision_spaces -- "${args[@]}"

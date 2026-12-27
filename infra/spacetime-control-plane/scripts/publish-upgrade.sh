#!/usr/bin/env bash
# Upgrade publish of this module over a live database, staged through a scratch database first.
#
#   scripts/publish-upgrade.sh <live-db> <scratch-db> [--server <server>] [-- <publish args>]
#
# <scratch-db> must already run the module version that is live (the same `spacetime describe --json` output as
# <live-db>) and hold at least one cp_seam_request row. The script publishes this module over the scratch database,
# checks that every seam row survived and reads ref, and only then publishes over <live-db> with the same arguments.
# A host that refuses the migration stops the script at the scratch publish, before the live database is touched.
# Nothing here deletes data: --delete-data (and -c) is refused wherever it appears.
set -euo pipefail
cd "$(dirname "$0")/.."

usage() { echo "usage: $0 <live-db> <scratch-db> [--server <server>] [-- <publish args>]" >&2; exit 2; }
[ $# -ge 2 ] || usage
live=$1 scratch=$2
shift 2
server=maincloud
if [ "${1:-}" = --server ]; then
  [ $# -ge 2 ] || usage
  server=$2
  shift 2
fi
if [ $# -gt 0 ]; then
  [ "$1" = -- ] || usage
  shift
fi
# The ${a[@]+...} form keeps an empty array legal under set -u on bash older than 4.4 (macOS bash 3.2).
publish_args=("$@")
for arg in ${publish_args[@]+"${publish_args[@]}"}; do
  case $arg in
    --delete-data* | --clear-database* | -c* | -[!-]*c*)
      echo "refusing $arg: an upgrade publish keeps the live rows" >&2
      exit 2
      ;;
  esac
done
[ "$live" != "$scratch" ] || { echo "the scratch database must not be the live one" >&2; exit 2; }

seam_rows() {
  spacetime sql "$1" 'SELECT request_id, kind, payload, state, attempts, last_error, created_at FROM cp_seam_request' \
    --server "$server" | sort
}

# Canonicalise before comparing: the host returns schema elements in no stable order, so a raw
# diff of two describe outputs can differ on identical modules.
canon() {
  spacetime describe --json "$1" --server "$server" | python3 -c '
import json, sys
def canon(v):
    if isinstance(v, dict):
        return {k: canon(x) for k, x in sorted(v.items())}
    if isinstance(v, list):
        return sorted((canon(x) for x in v), key=lambda x: json.dumps(x, sort_keys=True))
    return v
print(json.dumps(canon(json.load(sys.stdin)), sort_keys=True))
'
}
if ! diff <(canon "$live") <(canon "$scratch") >/dev/null; then
  echo "$scratch does not run the module that $live runs; nothing published" >&2
  exit 1
fi
before=$(seam_rows "$scratch")
# Count the rows rather than scan the output for a digit: a header, notice or error line can carry one too.
# The value is the single data line under the table's dashed separator.
count=$(spacetime sql "$scratch" 'SELECT COUNT(*) AS n FROM cp_seam_request' --server "$server" |
  awk 'below { gsub(/[[:space:]]/, ""); print; exit } /^[[:space:]]*-+[[:space:]]*$/ { below = 1 }')
[[ $count =~ ^[0-9]+$ ]] && [ "$count" -gt 0 ] ||
  { echo "$scratch holds no cp_seam_request row to carry; nothing published" >&2; exit 1; }

spacetime publish "$scratch" --server "$server" ${publish_args[@]+"${publish_args[@]}"}
if [ "$(seam_rows "$scratch")" != "$before" ]; then
  echo "the publish over $scratch changed its cp_seam_request rows; $live not published" >&2
  exit 1
fi
spacetime sql "$scratch" 'SELECT ref FROM cp_seam_request' --server "$server" >/dev/null

spacetime publish "$live" --server "$server" ${publish_args[@]+"${publish_args[@]}"}

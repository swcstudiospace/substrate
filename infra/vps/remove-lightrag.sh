#!/usr/bin/env bash
# Disable and remove the host units left over from the retired LightRAG and RAGflow services. Run as root.
#
#   infra/vps/remove-lightrag.sh [--dry-run]
#
# Safe to run again. It stops, disables and removes every installed unit whose name contains "lightrag" or "ragflow", and
# stops such containers and clears their restart policy (containers and volumes are kept; no data is deleted). The corpus
# doc watch units are left alone: corpus ingest writes to the document index (SUBSTRATE_DOCS_BACKEND=index).
#
# Tests point SUBSTRATE_UNIT_DIR and PATH at stubs.
set -euo pipefail

UNIT_DIR="${SUBSTRATE_UNIT_DIR:-/etc/systemd/system}"

dry=0
case "${1:-}" in
'') ;;
--dry-run) dry=1 ;;
*)
	printf 'usage: remove-lightrag.sh [--dry-run]\n' >&2
	exit 2
	;;
esac

run() {
	if [[ $dry == 1 ]]; then
		printf 'would run: %s\n' "$*"
	else
		printf 'run: %s\n' "$*"
		"$@"
	fi
}

shopt -s nullglob
changed=0
for path in "$UNIT_DIR"/*lightrag* "$UNIT_DIR"/*ragflow*; do
	name=${path##*/}
	case "$name" in
	*.service | *.timer | *.socket)
		run systemctl disable --now "$name"
		run rm -f -- "$path"
		;;
	*.service.d | *.timer.d | *.socket.d) run rm -rf -- "$path" ;;
	*) continue ;;
	esac
	changed=1
done

if [[ $changed == 1 ]]; then
	run systemctl daemon-reload
fi

if command -v docker >/dev/null 2>&1; then
	containers=$(docker ps -a --format '{{.Names}}')
	for name in $containers; do
		case "$name" in
		*lightrag* | *ragflow*)
			run docker update --restart=no "$name"
			run docker stop "$name"
			;;
		esac
	done
fi

cat <<'MSG'
Unset these in /etc/substrate/substrate.env (and any drop-in), then restart substrate-mcp:
  LIGHTRAG_URL LIGHTRAG_API_KEY SUBSTRATE_LIGHTRAG_URL SUBSTRATE_LIGHTRAG_API_KEY SUBSTRATE_LIGHTRAG_PROJECT
  SUBSTRATE_LIGHTRAG_QUERY_MODE SUBSTRATE_LIGHTRAG_QUERY_TIMEOUT_MS SUBSTRATE_LIGHTRAG_POLL_MS
  SUBSTRATE_LIGHTRAG_PLANNING_ROOTS SUBSTRATE_LIGHTRAG_ARCHIVE_DIR
Then set, and restart substrate-mcp:
  SUBSTRATE_DOCS_BACKEND=index   (needs SUBSTRATE_PG_URL, a Postgres with pgvector, and TEI_URL serving a 384-wide model)
  SUBSTRATE_CORPUS=on            (if this host runs the corpus sync or watch)
Corpus units an earlier run of this script disabled are re-enabled by hand: systemctl enable --now <unit>.
MSG

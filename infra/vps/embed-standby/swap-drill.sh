#!/usr/bin/env bash
# swap-drill.sh — timed TEI <-> standby swap drill, both directions.
# Evidence for docs/runbooks/embedding-standby.md: it checks /info model
# identity plus embedding dims on both servers, flips the endpoint var in an
# env file, restarts the MCP service (when available), runs an embedding
# sample, and times every phase. Results append to
# docs/embedding-standby-parity.md under "## Swap drill".
#
# Safety: never touches production config unprompted. The env file and the
# restart are dry-run by default; pass --apply to do them for real.
#   --apply           actually rewrite the env file and restart the service
#   --env-file=F      env file holding the MCP endpoint var (default: .env.substrate)
#   --service=U       MCP unit to restart (default: substrate-mcp)
#   --report=F        drill report file (default: docs/embedding-standby-parity.md)
set -euo pipefail

APPLY=0
ENV_FILE=".env.substrate"
SERVICE="substrate-mcp"
REPORT="docs/embedding-standby-parity.md"
PRIMARY_URL="http://127.0.0.1:8080"
STANDBY_URL="http://127.0.0.1:18080"
MODEL="BAAI/bge-small-en-v1.5"
DIM="384"
SAMPLE="{\"input\":[\"swap drill probe sentence\"],\"model\":\"$MODEL\"}"

for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=1 ;;
    --env-file=*) ENV_FILE="${arg#--env-file=}" ;;
    --service=*) SERVICE="${arg#--service=}" ;;
    --report=*) REPORT="${arg#--report=}" ;;
    *) echo "unknown flag: $arg" >&2; exit 2 ;;
  esac
done

probe() { # url -> 0/1, passes when a sample embedding has DIM dims
  local url="$1" body dim
  body="$(curl -s -m 10 -X POST "$url/v1/embeddings" -H 'Content-Type: application/json' -d "$SAMPLE" || true)"
  dim="$(printf '%s' "$body" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["data"][0]["embedding"]))' 2>/dev/null || echo none)"
  [ "$dim" = "$DIM" ]
}

identity() { # url -> 0/1, passes when /info model_id equals the MODEL pin
  local url="$1" model_id
  model_id="$(curl -s -m 10 "$url/info" | python3 -c 'import json,sys; print(json.load(sys.stdin)["model_id"])' 2>/dev/null || echo none)"
  [ "$model_id" = "$MODEL" ]
}

phase() { # label, function...
  local label="$1"; shift
  local start=$SECONDS
  local status=0
  "$@" || status=$?
  local elapsed=$((SECONDS - start))
  printf '%s: %ss (status %s)\n' "$label" "$elapsed" "$status"
  RESULTS+=("$label|${elapsed}s|status $status")
}

flip() { # target-url
  local target="$1"
  if [ "$APPLY" -eq 0 ]; then
    echo "dry-run: would set the endpoint var to $target in $ENV_FILE and restart $SERVICE"
    return 0
  fi
  # TEI_URL names the local reach (teiFromEnv); both drill ends are loopback,
  # so the SUBSTRATE_TEI_REMOTE_* plane is never touched here.
  VAR="TEI_URL"
  if grep -q "^${VAR}=" "$ENV_FILE" 2>/dev/null; then
    sed -i "s|^${VAR}=.*|${VAR}=$target|" "$ENV_FILE"
  else
    printf '%s=%s\n' "$VAR" "$target" >> "$ENV_FILE"
  fi
  if command -v systemctl >/dev/null 2>&1; then
    systemctl restart "$SERVICE"
  else
    echo "systemctl unavailable; restart skipped (sandbox-safe)"
  fi
}

RESULTS=()
START=$SECONDS
phase "primary-identity" identity "$PRIMARY_URL"
phase "primary-probe" probe "$PRIMARY_URL"
phase "standby-identity" identity "$STANDBY_URL"
phase "standby-probe" probe "$STANDBY_URL"
phase "forward-flip-to-standby" flip "$STANDBY_URL"
phase "forward-standby-embed" probe "$STANDBY_URL"
phase "backward-flip-to-primary" flip "$PRIMARY_URL"
phase "backward-primary-embed" probe "$PRIMARY_URL"
phase "recall-spot-check" bash -c "curl -s -m 10 -X POST '$PRIMARY_URL/embed' -H 'Content-Type: application/json' -d '{\"inputs\":[\"recall spot check\"],\"normalize\":true,\"truncate\":true}' | python3 -c 'import json,sys; v=json.load(sys.stdin); assert len(v)==1 and len(v[0])==$DIM'"
TOTAL=$((SECONDS - START))

{
  echo ""
  echo "## Swap drill"
  echo ""
  echo "- mode: $([ "$APPLY" -eq 1 ] && echo applied || echo dry-run), total ${TOTAL}s"
  echo "- env file: \`$ENV_FILE\`, service: \`$SERVICE\`"
  echo ""
  echo "| phase | elapsed | result |"
  echo "|---|---|---|"
  for row in "${RESULTS[@]}"; do
    IFS='|' read -r label elapsed status <<< "$row"
    echo "| $label | $elapsed | $status |"
  done
} >> "$REPORT"
echo "drill complete in ${TOTAL}s; appended to $REPORT"

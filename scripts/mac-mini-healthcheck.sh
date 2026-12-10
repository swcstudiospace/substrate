#!/usr/bin/env bash
# mac-mini-healthcheck.sh — keep-alive probe for the Mac Mini model host.
#
# Run by the com.substrate.mac-models LaunchAgent every 10 minutes (see
# infra/vps/mac-mini-models.plist). Native shape only (Phase 46 D-01): the
# Mac serves Qwen from a native Ollama install and embeds from a launchd
# agent; this probe never starts, stops, recreates or pulls anything — it
# only observes. Appends one JSONL line to the log. Exit 0 when both
# endpoints answer with the pinned identity, 1 with a reason otherwise.
#
# launchd agents run with a minimal PATH (/usr/bin:/bin:/usr/sbin:/sbin),
# so every tool here is resolved to an absolute path — never rely on an
# interactive-shell PATH (Phase 46 Task 2 finding: the embed agent's
# exit-126 loop was a missing interpreter path, not a PATH lookup).
set -euo pipefail

CURL="${CURL:-/usr/bin/curl}"
DATE="${DATE:-/bin/date}"
EMBED_PORT="${EMBED_PORT:-18081}"
EMBED_URL="${EMBED_URL:-http://127.0.0.1:${EMBED_PORT}}"
EMBED_MODEL="${EMBED_MODEL:-BAAI/bge-small-en-v1.5}"
OLLAMA_PORT="${OLLAMA_PORT:-11434}"
OLLAMA_URL="${OLLAMA_URL:-http://127.0.0.1:${OLLAMA_PORT}}"
QWEN_MODEL="${QWEN_MODEL:-qwen3-4b-extract-gpu}"
LOG_FILE="${MAC_HEALTH_LOG:-$HOME/Library/Logs/substrate-mac-models.log}"

reason=""

# (a) Embed endpoint: GET /info must serve the pinned model id.
if ! "$CURL" -s -m 10 "${EMBED_URL}/info" 2>/dev/null | grep -q "$EMBED_MODEL"; then
  reason="embed-unhealthy"
fi

# (b) Native Ollama: GET /api/tags must list the pinned Qwen model.
#     Tags prove identity listing only — never completion readiness (D-03
#     canary is the completion bar; see docs/runbooks/mac-mini-models.md).
if [ -z "$reason" ]; then
  if ! "$CURL" -s -m 10 "${OLLAMA_URL}/api/tags" 2>/dev/null | grep -q "$QWEN_MODEL"; then
    reason="qwen-unhealthy"
  fi
fi

mkdir -p "$(dirname "$LOG_FILE")" 2>/dev/null || true
printf '{"ts":"%s","outcome":"%s","reason":"%s"}\n' "$("$DATE" -u +%FT%TZ)" "$([ -z "$reason" ] && echo healthy || echo degraded)" "${reason:-none}" >> "$LOG_FILE"
if [ -n "$reason" ]; then echo "DEGRADED: $reason"; exit 1; fi
echo "HEALTHY: embed + qwen answering"

#!/usr/bin/env bash
# bundle.sh — Substrate-owned GSD hook bundle (S3 3.1/3.2). Refs SPE-43462.
#
# Writes the hook bundle (phase-close + verify hooks) and validates it:
#   bash -n syntax checks, shellcheck when installed, and path checks
#   (relative artifact names, readable + executable, no CRLF, expected
#   fail-open markers present).
#
# Usage:
#   bundle.sh [--bundle-only] [--install]
#             [--bundle-dir DIR] [--install-dir DIR]
#
#   --bundle-only   write artifacts into the bundle dir and validate them
#                   without installing (default mode).
#   --install       write artifacts into the install dir and validate them.
#                   With both flags, --bundle-only wins (nothing installed).
#
# Env:
#   SUBSTRATE_GSD_HOOK_BUNDLE_DIR   bundle dir (default: <script dir>/bundle)
#   SUBSTRATE_GSD_HOOK_INSTALL_DIR  install dir (default: <script dir>/bundle)
#
# Generated hooks are fail-open: they exit 0 with one log line when the
# Substrate/MCP endpoint is unreachable, and only run when
# SUBSTRATE_GSD_HOOKS=1 (default off; see the generated hooks).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUNDLE_DIR="${SUBSTRATE_GSD_HOOK_BUNDLE_DIR:-${SCRIPT_DIR}/bundle}"
INSTALL_DIR="${SUBSTRATE_GSD_HOOK_INSTALL_DIR:-${SCRIPT_DIR}/bundle}"
BUNDLE_ONLY=0
INSTALL=0

usage() {
  printf 'usage: %s [--bundle-only] [--install] [--bundle-dir DIR] [--install-dir DIR]\n' "$(basename "$0")"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --bundle-only)
      BUNDLE_ONLY=1
      ;;
    --install)
      INSTALL=1
      ;;
    --bundle-dir)
      [ $# -ge 2 ] || { usage >&2; exit 2; }
      BUNDLE_DIR="$2"
      shift
      ;;
    --install-dir)
      [ $# -ge 2 ] || { usage >&2; exit 2; }
      INSTALL_DIR="$2"
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      printf 'bundle.sh: unknown argument: %s\n' "$1" >&2
      usage >&2
      exit 2
      ;;
  esac
  shift
done

DEST="$BUNDLE_DIR"
if [ "$INSTALL" -eq 1 ] && [ "$BUNDLE_ONLY" -eq 0 ]; then
  DEST="$INSTALL_DIR"
fi

mkdir -p "$DEST"

# --- phase-close hook ------------------------------------------------------
cat > "${DEST}/phase-close.sh" <<'HOOK_EOF'
#!/usr/bin/env bash
# phase-close.sh — Substrate GSD hook: phase close (S3 3.1). Refs SPE-43462.
#
# In order:
#   1. session_checkpoint for the session worktree, trigger=plan-step with
#      plan_ref={phase,step} taken from --plan-phase/--plan-step, else the
#      active PLAN.md (plan-phase:/plan-step: fields), else the phase dir;
#   2. a loop.transition event via events_emit (payload.action=loop.transition)
#      to the loop feed, labelled source=emitted with provenance
#      actor=substrate-gsd-hook — loop-gsd-feed owns inferred provenance and
#      this hook never impersonates it (one-writer rule);
#   3. the checkpoint id into the phase SUMMARY as `substrate_checkpoint: <id>`.
#
# Fail-open: when the Substrate/MCP endpoint is unreachable this hook prints
# exactly one line and exits 0 — a Substrate outage never blocks a GSD phase:
#   substrate gsd-hook: phase-close closed fail-open (dependency unreachable: <reason>; skipped: <write>) .
#
# Env: SUBSTRATE_GSD_HOOKS=1 required (default off; accepted values
# 1|true|yes|on, matching the SUBSTRATE_LOOP_* toggle style in
# packages/mcp-server/src/flag-registry.ts).
# Endpoint: SUBSTRATE_MCP_URL, else SUBSTRATE_URL + /mcp, else
# http://127.0.0.1:7410/mcp. Bearer: SUBSTRATE_TOKEN (never logged).
# Args: --plan-phase P --plan-step S --phase-dir DIR --summary FILE
#       --session ID --graph ID --node ID --repo DIR
set -euo pipefail

PHASE="phase-close"
SKIPPED="session_checkpoint + loop.transition emit + SUMMARY update"
MCP_BODY=""
MCP_REASON=""

fail_open() {
  printf 'substrate gsd-hook: %s closed fail-open (dependency unreachable: %s; skipped: %s) .\n' "${PHASE}" "$1" "${SKIPPED}"
}

hooks_enabled() {
  _v="$(printf '%s' "${SUBSTRATE_GSD_HOOKS:-}" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
  case "${_v}" in
    1|true|yes|on) return 0 ;;
    *) return 1 ;;
  esac
}

mcp_url() {
  if [ -n "${SUBSTRATE_MCP_URL:-}" ]; then
    printf '%s' "${SUBSTRATE_MCP_URL}"
  elif [ -n "${SUBSTRATE_URL:-}" ]; then
    printf '%s/mcp' "$(printf '%s' "${SUBSTRATE_URL}" | sed 's:/*$::')"
  else
    printf '%s' "http://127.0.0.1:7410/mcp"
  fi
}

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n' ' '
}

# mcp_call <tool> <arguments-json> — sets MCP_BODY on success, MCP_REASON on
# failure. Returns 1 when the dependency is unreachable.
mcp_call() {
  _tool="$1"
  _args="$2"
  _url="$(mcp_url)"
  _timeout="${SUBSTRATE_GSD_HOOK_TIMEOUT:-5}"
  _payload="$(printf '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"%s","arguments":%s}}' "${_tool}" "${_args}")"
  AuthHeader=()
  if [ -n "${SUBSTRATE_TOKEN:-}" ]; then
    AuthHeader=(-H "Authorization: Bearer ${SUBSTRATE_TOKEN}")
  fi
  if ! command -v curl >/dev/null 2>&1; then
    MCP_REASON="curl not found (needed to reach ${_url})"
    return 1
  fi
  _resp=""
  _code=0
  _resp="$(curl -s --max-time "${_timeout}" -X POST "${_url}" \
    -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' \
    "${AuthHeader[@]:-}" \
    -w $'\n__HTTP__%{http_code}' \
    --data "${_payload}" 2>/dev/null)" || _code=$?
  if [ "${_code}" -ne 0 ]; then
    MCP_REASON="substrate MCP endpoint unreachable at ${_url} (curl exit ${_code})"
    return 1
  fi
  MCP_BODY="$(printf '%s' "${_resp}" | sed 's/__HTTP__.*$//')"
  _http="$(printf '%s' "${_resp}" | sed 'n;s/.*__HTTP__//p')"
  case "${_http}" in
    2*) return 0 ;;
    0|"")
      MCP_REASON="substrate MCP endpoint unreachable at ${_url} (empty HTTP status)"
      return 1
      ;;
    *)
      MCP_REASON="substrate MCP endpoint returned HTTP ${_http} at ${_url}"
      return 1
      ;;
  esac
}

gen_ckpt_id() {
  if [ -r /dev/urandom ]; then
    printf 'ckpt_%s' "$(head -c 20 /dev/urandom 2>/dev/null | od -An -tx1 | tr -d ' \n' | cut -c1-26)"
  else
    printf 'ckpt_%s' "$(printf '%s%s' "$(date +%s)" "$$" | sha256sum | cut -c1-26)"
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum | cut -d' ' -f1
  else
    shasum -a 256 | cut -d' ' -f1
  fi
}

plan_field() {
  # plan_field <file> <key> — print `key: value` style value, or nothing.
  _file="$1"
  _key="$2"
  if [ -f "${_file}" ]; then
    grep -i -m1 "^[[:space:]]*${_key}[[:space:]]*:" "${_file}" 2>/dev/null \
      | sed 's/^[^:]*:[[:space:]]*//' | tr -d '\r' || true
  fi
}

main() {
  hooks_enabled || return 0

  PLAN_PHASE="${GSD_PLAN_PHASE:-}"
  PLAN_STEP="${GSD_PLAN_STEP:-}"
  PHASE_DIR="${GSD_PHASE_DIR:-${PHASE_DIR:-}}"
  SUMMARY="${GSD_SUMMARY:-${SUMMARY_FILE:-}}"
  SESSION_ID="${SUBSTRATE_SESSION_ID:-${GSD_SESSION_ID:-gsd-hook-session}}"
  GRAPH_ID="${SUBSTRATE_GSD_GRAPH_ID:-gsd}"
  NODE_ID="${SUBSTRATE_GSD_NODE_ID:-phase-close}"
  REPO="${GSD_REPO:-}"

  while [ $# -gt 0 ]; do
    case "$1" in
      --plan-phase) PLAN_PHASE="${2:-}"; shift ;;
      --plan-step) PLAN_STEP="${2:-}"; shift ;;
      --phase-dir) PHASE_DIR="${2:-}"; shift ;;
      --summary) SUMMARY="${2:-}"; shift ;;
      --session) SESSION_ID="${2:-}"; shift ;;
      --graph) GRAPH_ID="${2:-}"; shift ;;
      --node) NODE_ID="${2:-}"; shift ;;
      --repo) REPO="${2:-}"; shift ;;
      *) ;;
    esac
    shift
  done

  if [ -z "${PHASE_DIR}" ] && [ -d ".planning/phases" ]; then
    for _d in .planning/phases/*/; do
      if [ -f "${_d}PLAN.md" ]; then
        PHASE_DIR="${_d%/}"
        break
      fi
    done
  fi

  PLAN_FILE=""
  if [ -n "${PHASE_DIR}" ] && [ -f "${PHASE_DIR}/PLAN.md" ]; then
    PLAN_FILE="${PHASE_DIR}/PLAN.md"
  elif [ -n "${PHASE_DIR}" ]; then
    PLAN_FILE="$(ls "${PHASE_DIR}"/*PLAN.md 2>/dev/null | head -n1 || true)"
  fi
  if [ -z "${PLAN_FILE}" ] || [ ! -f "${PLAN_FILE}" ]; then
    fail_open "no active PLAN.md found (phase dir: ${PHASE_DIR:-unset})"
    return 0
  fi

  if [ -z "${PLAN_PHASE}" ]; then
    PLAN_PHASE="$(plan_field "${PLAN_FILE}" "plan-phase")"
  fi
  if [ -z "${PLAN_PHASE}" ]; then
    PLAN_PHASE="$(plan_field "${PLAN_FILE}" "phase")"
  fi
  if [ -z "${PLAN_PHASE}" ]; then
    PLAN_PHASE="$(basename "${PHASE_DIR}")"
  fi
  if [ -z "${PLAN_STEP}" ]; then
    PLAN_STEP="$(plan_field "${PLAN_FILE}" "plan-step")"
  fi
  if [ -z "${PLAN_STEP}" ]; then
    PLAN_STEP="$(plan_field "${PLAN_FILE}" "step")"
  fi
  if [ -z "${PLAN_STEP}" ]; then
    PLAN_STEP="close"
  fi

  if [ -z "${REPO}" ]; then
    REPO="$(git rev-parse --show-toplevel 2>/dev/null || true)"
  fi
  GIT_TREE=""
  GIT_BASE=""
  BRANCH=""
  MANIFEST_SHA=""
  FILE_COUNT=0
  if [ -n "${REPO}" ] && [ -d "${REPO}" ]; then
    GIT_TREE="$(git -C "${REPO}" rev-parse 'HEAD^{tree}' 2>/dev/null || true)"
    GIT_BASE="$(git -C "${REPO}" rev-parse HEAD 2>/dev/null || true)"
    BRANCH="$(git -C "${REPO}" rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
    MANIFEST_SHA="$(git -C "${REPO}" ls-files 2>/dev/null | sort | sha256_of || true)"
    FILE_COUNT="$(git -C "${REPO}" ls-files 2>/dev/null | wc -l | tr -d ' ')"
  fi
  if [ -z "${GIT_TREE}" ]; then
    fail_open "git worktree unreadable in ${REPO:-.}"
    return 0
  fi

  CKPT_ID="$(gen_ckpt_id)"
  CKPT_ARGS="$(printf '{"session_id":"%s","ckpt_id":"%s","seq":1,"trigger":"plan-step","git_tree":"%s","git_base_commit":"%s","branch":"%s","manifest_sha256":"%s","file_count":%s,"skipped_count":0,"plan_ref":{"phase":"%s","step":"%s"}}' \
    "$(json_escape "${SESSION_ID}")" "${CKPT_ID}" "${GIT_TREE}" "${GIT_BASE}" \
    "$(json_escape "${BRANCH}")" "${MANIFEST_SHA}" "${FILE_COUNT}" \
    "$(json_escape "${PLAN_PHASE}")" "$(json_escape "${PLAN_STEP}")")"
  if ! mcp_call "session_checkpoint" "${CKPT_ARGS}"; then
    fail_open "${MCP_REASON}"
    return 0
  fi
  GOT_CKPT="$(printf '%s' "${MCP_BODY}" | grep -o '"ckpt_id"[[:space:]]*:[[:space:]]*"[^"]*"' | head -n1 | sed 's/.*"\([^"]*\)"$/\1/' || true)"
  if [ -n "${GOT_CKPT}" ]; then
    CKPT_ID="${GOT_CKPT}"
  fi

  FROM_STATE="${GSD_FROM_STATE:-execute}"
  TO_STATE="${GSD_TO_STATE:-verify}"
  case "${FROM_STATE}" in
    verify) TO_STATE="${GSD_TO_STATE:-ship}" ;;
  esac
  WALL_TS="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  IDEMPOTENCY="$(printf 'gsd-hook:%s:%s:%s' "${PLAN_PHASE}" "${PLAN_STEP}" "${CKPT_ID}" | sha256_of | cut -c1-64)"
  EMIT_ARGS="$(printf '{"kind":"note","summary":"GSD phase close: %s/%s -> %s (checkpoint %s)","session_id":"%s","graph_id":"%s","node_id":"%s","payload":{"action":"loop.transition","graph_id":"%s","node_id":"%s","phase":"%s","from_state":"%s","to_state":"%s","correlation_id":"%s","actor":"substrate-gsd-hook","evidence_refs":["%s"],"idempotency_key":"%s","wall_ts":"%s","seq":1,"schema_version":"1","source":"emitted","provenance":"emitted by substrate-gsd-hook phase-close hook (loop-gsd-feed owns inferred provenance)"}}' \
    "$(json_escape "${PLAN_PHASE}")" "$(json_escape "${PLAN_STEP}")" "${TO_STATE}" "${CKPT_ID}" \
    "$(json_escape "${SESSION_ID}")" "$(json_escape "${GRAPH_ID}")" "$(json_escape "${NODE_ID}")" \
    "$(json_escape "${GRAPH_ID}")" "$(json_escape "${NODE_ID}")" \
    "$(json_escape "${FROM_STATE}")" "${FROM_STATE}" "${TO_STATE}" \
    "$(json_escape "${SESSION_ID}")" "$(json_escape "${PLAN_FILE}")" \
    "${IDEMPOTENCY}" "${WALL_TS}")"
  if ! mcp_call "events_emit" "${EMIT_ARGS}"; then
    fail_open "${MCP_REASON}"
    return 0
  fi

  if [ -z "${SUMMARY}" ] && [ -n "${PHASE_DIR}" ] && [ -f "${PHASE_DIR}/SUMMARY.md" ]; then
    SUMMARY="${PHASE_DIR}/SUMMARY.md"
  elif [ -z "${SUMMARY}" ] && [ -n "${PHASE_DIR}" ]; then
    SUMMARY="$(ls "${PHASE_DIR}"/*SUMMARY.md 2>/dev/null | head -n1 || true)"
  fi
  if [ -z "${SUMMARY}" ] || [ ! -f "${SUMMARY}" ]; then
    fail_open "phase SUMMARY not found (phase dir: ${PHASE_DIR:-unset})"
    return 0
  fi
  SUMMARY_TMP="$(mktemp "${SUMMARY}.tmp.XXXXXX")"
  grep -v '^substrate_checkpoint:' "${SUMMARY}" > "${SUMMARY_TMP}" || true
  printf 'substrate_checkpoint: %s\n' "${CKPT_ID}" >> "${SUMMARY_TMP}"
  mv "${SUMMARY_TMP}" "${SUMMARY}"

  printf 'substrate gsd-hook: %s checkpointed %s (emitted loop.transition %s->%s)\n' "${PHASE}" "${CKPT_ID}" "${FROM_STATE}" "${TO_STATE}"
  return 0
}

main "$@" || true
exit 0
HOOK_EOF

# --- verify hook -----------------------------------------------------------
cat > "${DEST}/verify.sh" <<'HOOK_EOF'
#!/usr/bin/env bash
# verify.sh — Substrate GSD hook: verify-work UAT verdict (S3 3.2). Refs SPE-43462.
#
# Records the verify-work UAT verdict as a loop.transition event via
# events_emit (payload.action=loop.transition) to the loop feed, labelled
# source=emitted with provenance actor=substrate-gsd-hook (loop-gsd-feed owns
# inferred provenance; this hook never impersonates it — one-writer rule):
#   pass -> verify -> ship
#   fail -> verify -> execute   (loop-back)
# The UAT report path rides as the evidence ref.
#
# Fail-open: when the Substrate/MCP endpoint is unreachable this hook prints
# exactly one line and exits 0 — a Substrate outage never blocks a GSD phase:
#   substrate gsd-hook: verify closed fail-open (dependency unreachable: <reason>; skipped: <write>) .
#
# Env: SUBSTRATE_GSD_HOOKS=1 required (default off; accepted values
# 1|true|yes|on, matching the SUBSTRATE_LOOP_* toggle style in
# packages/mcp-server/src/flag-registry.ts).
# Endpoint: SUBSTRATE_MCP_URL, else SUBSTRATE_URL + /mcp, else
# http://127.0.0.1:7410/mcp. Bearer: SUBSTRATE_TOKEN (never logged).
# Args: --verdict pass|fail --uat-report FILE --session ID --graph ID --node ID
set -euo pipefail

PHASE="verify"
SKIPPED="loop.transition emit (verify->ship on pass, verify->execute on fail)"
_MCP_BODY=""
MCP_REASON=""

fail_open() {
  printf 'substrate gsd-hook: %s closed fail-open (dependency unreachable: %s; skipped: %s) .\n' "${PHASE}" "$1" "${SKIPPED}"
}

hooks_enabled() {
  _v="$(printf '%s' "${SUBSTRATE_GSD_HOOKS:-}" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
  case "${_v}" in
    1|true|yes|on) return 0 ;;
    *) return 1 ;;
  esac
}

mcp_url() {
  if [ -n "${SUBSTRATE_MCP_URL:-}" ]; then
    printf '%s' "${SUBSTRATE_MCP_URL}"
  elif [ -n "${SUBSTRATE_URL:-}" ]; then
    printf '%s/mcp' "$(printf '%s' "${SUBSTRATE_URL}" | sed 's:/*$::')"
  else
    printf '%s' "http://127.0.0.1:7410/mcp"
  fi
}

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n' ' '
}

# mcp_call <tool> <arguments-json> — sets MCP_BODY on success, MCP_REASON on
# failure. Returns 1 when the dependency is unreachable.
mcp_call() {
  _tool="$1"
  _args="$2"
  _url="$(mcp_url)"
  _timeout="${SUBSTRATE_GSD_HOOK_TIMEOUT:-5}"
  _payload="$(printf '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"%s","arguments":%s}}' "${_tool}" "${_args}")"
  AuthHeader=()
  if [ -n "${SUBSTRATE_TOKEN:-}" ]; then
    AuthHeader=(-H "Authorization: Bearer ${SUBSTRATE_TOKEN}")
  fi
  if ! command -v curl >/dev/null 2>&1; then
    MCP_REASON="curl not found (needed to reach ${_url})"
    return 1
  fi
  _resp=""
  _code=0
  _resp="$(curl -s --max-time "${_timeout}" -X POST "${_url}" \
    -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' \
    "${AuthHeader[@]:-}" \
    -w $'\n__HTTP__%{http_code}' \
    --data "${_payload}" 2>/dev/null)" || _code=$?
  if [ "${_code}" -ne 0 ]; then
    MCP_REASON="substrate MCP endpoint unreachable at ${_url} (curl exit ${_code})"
    return 1
  fi
  _MCP_BODY="$(printf '%s' "${_resp}" | sed 's/__HTTP__.*$//')"
  _http="$(printf '%s' "${_resp}" | sed 'n;s/.*__HTTP__//p')"
  case "${_http}" in
    2*) return 0 ;;
    0|"")
      MCP_REASON="substrate MCP endpoint unreachable at ${_url} (empty HTTP status)"
      return 1
      ;;
    *)
      MCP_REASON="substrate MCP endpoint returned HTTP ${_http} at ${_url}"
      return 1
      ;;
  esac
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum | cut -d' ' -f1
  else
    shasum -a 256 | cut -d' ' -f1
  fi
}

main() {
  hooks_enabled || return 0

  VERDICT="${GSD_UAT_VERDICT:-${UAT_VERDICT:-${VERDICT:-}}}"
  UAT_REPORT="${GSD_UAT_REPORT:-${UAT_REPORT:-}}"
  SESSION_ID="${SUBSTRATE_SESSION_ID:-${GSD_SESSION_ID:-gsd-hook-session}}"
  GRAPH_ID="${SUBSTRATE_GSD_GRAPH_ID:-gsd}"
  NODE_ID="${SUBSTRATE_GSD_NODE_ID:-verify}"

  while [ $# -gt 0 ]; do
    case "$1" in
      --verdict) VERDICT="${2:-}"; shift ;;
      --uat-report) UAT_REPORT="${2:-}"; shift ;;
      --session) SESSION_ID="${2:-}"; shift ;;
      --graph) GRAPH_ID="${2:-}"; shift ;;
      --node) NODE_ID="${2:-}"; shift ;;
      *) ;;
    esac
    shift
  done

  if [ -z "${VERDICT}" ] && [ -n "${UAT_REPORT}" ] && [ -f "${UAT_REPORT}" ]; then
    if grep -qi -E 'verdict:[[:space:]]*pass|UAT[^:]*:[[:space:]]*pass|\bPASS\b' "${UAT_REPORT}" 2>/dev/null; then
      VERDICT="pass"
    elif grep -qi -E 'verdict:[[:space:]]*fail|\bFAIL\b' "${UAT_REPORT}" 2>/dev/null; then
      VERDICT="fail"
    fi
  fi
  case "$(printf '%s' "${VERDICT}" | tr '[:upper:]' '[:lower:]')" in
    pass|passed|ok|green) TO_STATE="ship" ;;
    *) TO_STATE="execute" ;;
  esac

  FROM_STATE="verify"
  WALL_TS="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  IDEMPOTENCY="$(printf 'gsd-hook:verify:%s:%s:%s' "${UAT_REPORT}" "${VERDICT}" "${WALL_TS}" | sha256_of | cut -c1-64)"
  EMIT_ARGS="$(printf '{"kind":"note","summary":"GSD verify-work UAT %s: verify -> %s","session_id":"%s","graph_id":"%s","node_id":"%s","payload":{"action":"loop.transition","graph_id":"%s","node_id":"%s","phase":"verify","from_state":"%s","to_state":"%s","correlation_id":"%s","actor":"substrate-gsd-hook","evidence_refs":["%s"],"idempotency_key":"%s","wall_ts":"%s","seq":1,"schema_version":"1","source":"emitted","provenance":"emitted by substrate-gsd-hook verify hook (loop-gsd-feed owns inferred provenance)"}}' \
    "$(json_escape "${VERDICT}")" "${TO_STATE}" \
    "$(json_escape "${SESSION_ID}")" "$(json_escape "${GRAPH_ID}")" "$(json_escape "${NODE_ID}")" \
    "$(json_escape "${GRAPH_ID}")" "$(json_escape "${NODE_ID}")" \
    "${FROM_STATE}" "${TO_STATE}" \
    "$(json_escape "${SESSION_ID}")" "$(json_escape "${UAT_REPORT}")" \
    "${IDEMPOTENCY}" "${WALL_TS}")"
  if ! mcp_call "events_emit" "${EMIT_ARGS}"; then
    fail_open "${MCP_REASON}"
    return 0
  fi

  printf 'substrate gsd-hook: %s recorded UAT %s (emitted loop.transition %s->%s)\n' "${PHASE}" "${VERDICT}" "${FROM_STATE}" "${TO_STATE}"
  return 0
}

main "$@" || true
exit 0
HOOK_EOF

chmod +x "${DEST}/phase-close.sh" "${DEST}/verify.sh"

# --- validate --------------------------------------------------------------
fail() {
  printf 'bundle.sh: %s\n' "$1" >&2
  exit 1
}

case "${DEST}" in
  /*) ;;
  *)
    # Path check: the destination must be an absolute bundle/install dir.
    fail "destination is not an absolute path: ${DEST}"
    ;;
esac
[ -d "${DEST}" ] || fail "destination missing: ${DEST}"

for _f in phase-close.sh verify.sh; do
  [ -f "${DEST}/${_f}" ] || fail "artifact missing: ${DEST}/${_f}"
  [ -x "${DEST}/${_f}" ] || fail "artifact not executable: ${DEST}/${_f}"
  if grep -q "$(printf '\r')" "${DEST}/${_f}"; then
    fail "artifact has CRLF line endings: ${_f}"
  fi
  if ! bash -n "${DEST}/${_f}"; then
    fail "syntax error in ${_f}"
  fi
done

# Fail-open markers: every hook must name the flag, the fail-open line, and
# both MCP tools it can call.
for _f in phase-close.sh verify.sh; do
  grep -q 'SUBSTRATE_GSD_HOOKS' "${DEST}/${_f}" || fail "${_f} missing SUBSTRATE_GSD_HOOKS gate"
  grep -q 'closed fail-open (dependency unreachable:' "${DEST}/${_f}" || fail "${_f} missing fail-open log line format"
  grep -q 'events_emit' "${DEST}/${_f}" || fail "${_f} missing events_emit call"
done
grep -q 'session_checkpoint' "${DEST}/phase-close.sh" || fail "phase-close.sh missing session_checkpoint call"

if command -v shellcheck >/dev/null 2>&1; then
  if ! shellcheck -S warning "${DEST}/phase-close.sh" "${DEST}/verify.sh"; then
    fail "shellcheck reported findings"
  fi
  printf 'shellcheck: ok\n'
else
  printf 'shellcheck: skipped (not installed)\n'
fi

# --- manifest + artifact list ----------------------------------------------
: > "${DEST}/manifest.txt"
for _f in phase-close.sh verify.sh; do
  _sum="$(sha256sum "${DEST}/${_f}" | cut -d' ' -f1)"
  printf '%s sha256:%s\n' "${_f}" "${_sum}" >> "${DEST}/manifest.txt"
done
_sum="$(sha256sum "${DEST}/manifest.txt" | cut -d' ' -f1)"
printf 'manifest.txt sha256:%s\n' "${_sum}" >> "${DEST}/manifest.txt"

printf 'bundle: %s\n' "${DEST}"
printf 'artifact: phase-close.sh sha256:%s\n' "$(sha256sum "${DEST}/phase-close.sh" | cut -d' ' -f1)"
printf 'artifact: verify.sh sha256:%s\n' "$(sha256sum "${DEST}/verify.sh" | cut -d' ' -f1)"
printf 'artifact: manifest.txt sha256:%s\n' "${_sum}"
if [ "$INSTALL" -eq 1 ] && [ "$BUNDLE_ONLY" -eq 0 ]; then
  printf 'install: hooks written to %s\n' "${DEST}"
else
  printf 'install: bundle-only (nothing installed); install with: bash %s --install --install-dir <dir>\n' "$(basename "$0")"
fi

exit 0

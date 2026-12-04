#!/usr/bin/env bash
# check.sh — Substrate GSD hook drift check (S3 3.2). Refs SPE-43462.
#
# Compares the installed hooks against the bundle (--check): exit 0 when the
# installed hooks match the bundle, nonzero with a diff summary when drifted.
#
# Usage:
#   check.sh [--check] [--bundle-dir DIR] [--install-dir DIR] [INSTALL_DIR]
#
# Env:
#   SUBSTRATE_GSD_HOOK_BUNDLE_DIR   bundle dir (default: <script dir>/bundle)
#   SUBSTRATE_GSD_HOOK_INSTALL_DIR  install dir (default: <script dir>/bundle)
#
# The compared set is the hook artifacts (phase-close.sh, verify.sh);
# manifest.txt is bundle metadata and is not installed.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUNDLE_DIR="${SUBSTRATE_GSD_HOOK_BUNDLE_DIR:-${SCRIPT_DIR}/bundle}"
INSTALL_DIR="${SUBSTRATE_GSD_HOOK_INSTALL_DIR:-${SCRIPT_DIR}/bundle}"
HOOKS="phase-close.sh verify.sh"

usage() {
  printf 'usage: %s [--check] [--bundle-dir DIR] [--install-dir DIR] [INSTALL_DIR]\n' "$(basename "$0")"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --check)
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
    -*)
      printf 'check.sh: unknown argument: %s\n' "$1" >&2
      usage >&2
      exit 2
      ;;
    *)
      INSTALL_DIR="$1"
      ;;
  esac
  shift
done

if [ ! -d "${BUNDLE_DIR}" ]; then
  printf 'drift: bundle directory missing: %s\n' "${BUNDLE_DIR}"
  printf 'check: drift detected (bundle missing)\n'
  exit 1
fi

DRIFTED=0
for _f in ${HOOKS}; do
  if [ ! -f "${BUNDLE_DIR}/${_f}" ]; then
    printf 'drift: %s missing from bundle (%s)\n' "${_f}" "${BUNDLE_DIR}"
    DRIFTED=$((DRIFTED + 1))
  elif [ ! -f "${INSTALL_DIR}/${_f}" ]; then
    printf 'drift: %s missing from install dir (%s)\n' "${_f}" "${INSTALL_DIR}"
    DRIFTED=$((DRIFTED + 1))
  elif ! cmp -s "${BUNDLE_DIR}/${_f}" "${INSTALL_DIR}/${_f}"; then
    printf 'drift: %s differs (installed %s vs bundle %s)\n' "${_f}" "${INSTALL_DIR}/${_f}" "${BUNDLE_DIR}/${_f}"
    if command -v diff >/dev/null 2>&1; then
      diff "${BUNDLE_DIR}/${_f}" "${INSTALL_DIR}/${_f}" | head -n 20 || true
    fi
    DRIFTED=$((DRIFTED + 1))
  fi
done

if [ "${DRIFTED}" -ne 0 ]; then
  printf 'check: drift detected (%s file(s) drifted)\n' "${DRIFTED}"
  exit 1
fi

printf 'check: installed hooks match bundle (%s)\n' "${BUNDLE_DIR}"
exit 0

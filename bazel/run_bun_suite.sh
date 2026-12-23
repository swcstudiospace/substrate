#!/usr/bin/env bash
# Wrapper-first Bun test target: runs one workspace package's suite with the
# repository's own test entry point (bun test <package dir>), unchanged.
#
# Why a copy: Bazel runfiles are read-only, and the Bun suites need
# node_modules installed beside the sources. The declared tree is copied into
# the test temp dir, dependencies are installed from the committed bun.lock,
# and the suite executes there. This target is deliberately NOT hermetic: it
# needs a bun binary (PATH, $HOME/.bun/bin, /usr/local/bin or
# /data/dev/bun/bin) and network or a warm bun cache for bun install.
set -euo pipefail
SCOPE="${1:?package directory required (e.g. packages/cli)}"

if ! command -v bun >/dev/null 2>&1; then
  for d in "${HOME:-}/.bun/bin" /usr/local/bin /data/dev/bun/bin; do
    if [[ -x "$d/bun" ]]; then
      export PATH="$d:$PATH"
      break
    fi
  done
fi
command -v bun >/dev/null 2>&1 || { echo "bun not found" >&2; exit 1; }

WORK="$TEST_TMPDIR/bun-suite-$(echo "$SCOPE" | tr / -)"
mkdir -p "$WORK"
# Copy the runfiles tree (workspace-relative paths) into the writable workdir.
SRC_ROOT="$TEST_SRCDIR/$TEST_WORKSPACE"
# -h follows the runfiles symlinks: bun rejects a frozen install when the
# workspace's package.json files are links back into the source tree.
(cd "$SRC_ROOT" && tar --exclude=node_modules -chf - .) | (cd "$WORK" && tar -xf -)
cd "$WORK"
# Some suites expect a git checkout (the muse projector records the commit of
# the file it copies), and the runfiles tree has no .git: snapshot it as one.
git init -q
git add -A
git -c user.name=bazel -c user.email=bazel@example.invalid -c commit.gpgsign=false commit -qm "bazel suite snapshot"
bun install --frozen-lockfile >/dev/null
# Suites run side by side here, so slow file-heavy tests can pass Bun's 5 s
# default. Per-test timeouts in the source still take precedence.
exec bun test --timeout 30000 "$SCOPE"

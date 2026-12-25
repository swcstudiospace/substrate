<!-- openwiki:v1 {"module":"projectors","sourcesHash":"e13f7a07b09969e05a6919e755a45c74d04c35bf1a792e1d8bf13419da86a32e","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["projectors/gsd-hooks/bundle.sh","projectors/gsd-hooks/check.sh"]} -->
# projectors

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module generates two gated shell hooks that report GSD phase-close and verify-work events to a Substrate MCP endpoint, and checks installed copies against the generated bundle.

## Interface

`projectors/gsd-hooks/bundle.sh` is invoked directly with `--bundle-only`, `--install`, `--bundle-dir DIR`, `--install-dir DIR`, or `--help`/`-h`; `SUBSTRATE_GSD_HOOK_BUNDLE_DIR` and `SUBSTRATE_GSD_HOOK_INSTALL_DIR` override the default destination `<​script dir>/bundle`, and when `--install` is set without `--bundle-only` the install dir is the destination, otherwise the bundle dir is. It writes executable `phase-close.sh` and `verify.sh` plus `manifest.txt` into the destination and prints `bundle:`, per-artifact `sha256:` lines, and either an `install:` line or a bundle-only hint.

`projectors/gsd-hooks/check.sh` accepts `--check` (accepted with no effect), `--bundle-dir DIR`, `--install-dir DIR`, `--help`/`-h`, and an optional positional `INSTALL_DIR`; it reads the same two environment overrides and prints `check: installed hooks match bundle (...)` or `drift:`/`check: drift detected` lines.

The generated `phase-close.sh` accepts `--plan-phase`, `--plan-step`, `--phase-dir`, `--summary`, `--session`, `--graph`, `--node`, and `--repo`, plus environment fallbacks including `GSD_PLAN_PHASE`, `GSD_PHASE_DIR`, `SUBSTRATE_SESSION_ID`, and `SUBSTRATE_GSD_GRAPH_ID`/`NODE_ID`; the generated `verify.sh` accepts `--verdict`, `--uat-report`, `--session`, `--graph`, and `--node` with `GSD_UAT_VERDICT`/`UAT_VERDICT` and `GSD_UAT_REPORT`/`UAT_REPORT` fallbacks. No caller of the generated hooks is shown in the given source other than `bundle.sh` writing them and `check.sh` comparing them.

## Contracts

All four scripts run under `set -euo pipefail`; `bundle.sh` and `check.sh` exit `2` with usage on stderr for unknown arguments or a missing directory argument, and `bundle.sh` exits `1` via its `fail()` helper when validation fails.

In `bundle.sh`, the destination must be an absolute path and an existing directory; each artifact must exist, be executable, contain no carriage return, and pass `bash -n`; each must contain `SUBSTRATE_GSD_HOOKS`, the literal `closed fail-open (dependency unreachable:` line, and `events_emit`, and `phase-close.sh` must additionally contain `session_checkpoint`. When `shellcheck` is present, `shellcheck -S warning` must pass, otherwise a skipped line is printed. The `manifest.txt` written lists each hook's SHA-256 and then its own hash computed before that final line is appended.

In the generated hooks, `main "$@​" || true` followed by `exit 0` means `main` always exits `0`. If `SUBSTRATE_GSD_HOOKS` lowercased and stripped of whitespace is not one of `1|true|yes|on`, `main` returns immediately with no output. `fail_open` prints exactly one `substrate gsd-hook: <​phase> closed fail-open (dependency unreachable: <​reason>; skipped: <​write>) .` line, and `phase-close.sh` invokes it when no `PLAN.md` is found, when the git tree is unreadable, when either MCP call fails, or when no SUMMARY file is found after the emit; `verify.sh` invokes it only when its `events_emit` call fails. `phase-close.sh` defaults missing phase to the directory basename and missing step to `close`, generates a `ckpt_...` id, replaces it with a `"ckpt_id"` extracted from the `session_checkpoint` response when present, strips existing `substrate_checkpoint:` lines from the SUMMARY, and appends the new one. `verify.sh` derives a verdict from the UAT report only when none is supplied, mapping `pass|passed|ok|green` to `ship` and every other value to `execute`.

`check.sh` compares only `phase-close.sh` and `verify.sh` with `cmp -s`; a missing bundle directory, a missing bundle or installed file, or a byte difference each increment a drift count, differences print up to 20 lines of `diff` when available, and any drift exits `1` while zero drift exits `0`.

## Connections

`bundle.sh` depends on `bash`, `mkdir`, `cat`, `chmod`, `grep`, `sha256sum`, and optionally `shellcheck`. The generated hooks depend on `curl`, `git`, `sed`, `grep`, `tr`, `date`, `mktemp`, `sha256sum` or `shasum -a 256`, and on filesystem state: `.planning/phases/*/PLAN.md`, a `*PLAN.md`/`*SUMMARY.md` in the phase dir, and the repository worktree. Both hooks resolve the endpoint as `SUBSTRATE_MCP_URL`, else `SUBSTRATE_URL` with trailing slashes stripped plus `/mcp`, else `[link removed]`, send JSON-RPC `tools/call` POSTs with a 5-second default timeout from `SUBSTRATE_GSD_HOOK_TIMEOUT`, and add an `Authorization` header when `SUBSTRATE_TOKEN` is non-empty. `phase-close.sh` calls the MCP tools `session_checkpoint` then `events_emit`; `verify.sh` calls only `events_emit`. Event payloads built by both hooks carry `actor=substrate-gsd-hook`, `source=emitted`, and a `provenance` string, with idempotency keys hashed from phase/step/checkpoint in `phase-close.sh` and from report/verdict/timestamp in `verify.sh`.

## Review notes

Check that any change to hook text in `projectors/gsd-hooks/bundle.sh` still satisfies the marker greps and `shellcheck -S warning` in the same file, and that artifact names stay consistent across the write list, the validation loop, the manifest loop, and `HOOKS` in `projectors/gsd-hooks/check.sh`. Check JSON construction: arguments are interpolated with `printf` after `json_escape`, which escapes only backslash and double-quote and converts newlines to spaces, so values containing other control characters are worth testing. Check the duplicated `mcp_call`/`mcp_url`/`hooks_enabled`/`sha256_of` blocks in the two generated hooks for divergence, noting that `phase-close.sh` stores the response in `MCP_BODY` and reads it back while `verify.sh` stores it in `_MCP_BODY` and never reads it. Check argument parsing where a trailing flag without a value silently yields an empty string, and the phase-close `FROM_STATE`/`TO_STATE` derivation where `GSD_TO_STATE` handling differs between the `verify` and non-`verify` branches.

<!-- openwiki:generated -->

## Files

- `projectors/gsd-hooks/bundle.sh`
- `projectors/gsd-hooks/check.sh`

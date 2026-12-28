<!-- openwiki:v1 {"module":"scripts (4/14)","sourcesHash":"98d499c23677cfbce9b55a3f0a9834647ce266b9bbf17bed5cf4b23f5a19cb63","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["scripts/deploy-preflight.ts","scripts/desktop-smoke.ts","scripts/dispatcher-driver.py","scripts/dispatcher-smoke.ts"]} -->
# scripts (4/14)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

These scripts provide read-only deploy preflight checks and rehearsal-only smoke proofs for the desktop and dispatcher paths.

## Interface

`scripts/deploy-preflight.ts` exports types `Level`, `CheckClass`, `Finding`, `Options`, `ChildResult`, `ChildRunner`, `DfRunner`, `Io`, and `Parsed`; constants `DEFAULT_STATE_DIR`, `DEFAULT_INSTALLED_UNITS_DIR`, `DEFAULT_MIN_FREE_GB`, `DOCS_STATE_KNOWN_VERSION`, `MAX_STATE_BYTES`, `MAX_ENV_BYTES`, `QUOTE_MIN_LENGTH`, `UNIT_KEYS`, `SLICE_KEYS`, `UNIT_NAME`, `SLICE_NAME`, `WARNING_MODULES`, and `WARNING_EXPORT`; and functions `parseEnvText`, `parseUnitEnvironment`, `effectiveValue`, `unitEnvironment`, `compareUnits`, `runDf`, `checkDisk`, `isOutboxEntry`, `isJsonObject`, `checkJsonl`, `childFindings`, `readChildReport`, `summarize`, `receiptLine`, `formatTable`, `withholdQuotedValues`, `parseArgs`, `run`, and `main`. Its CLI is `<​release-dir> [--env-file <​path>]... [--state-dir <​dir>] [--units-dir <​dir>] [--installed-units-dir <​dir>] [--json]`, with an internal `--child <​release-dir> <​state-dir>` mode.

`scripts/desktop-smoke.ts` exports `SmokeOptions`, `NonceRgb`, `BandRect`, `BandResult`, `parseSmokeArgs`, `sha256Hex`, `dumpedHoldsTyped`, `nonceRgb`, `markerText`, `findBand`, `parseRpcBody`, `shouldRetryNonce`, `probeTimeoutMs`, `refuseUnprovenDockerLocality`, and `main`, invoked with `--name`, `--surface`, and `--unlisted`.

`scripts/dispatcher-smoke.ts` has no exported API; its `main` runs the CLI-layer checks and spawns `scripts/dispatcher-driver.py --run-dir <​dir>`. The driver defines `check`, `World` with Linear and MCP handlers, `make_clients`, `fresh_repo`, `write_fake_hermes`, and `main`, and runs scenarios S1–S16.

## Contracts

`scripts/deploy-preflight.ts` wraps checks independently, returns exit `0` with no `error` finding, `1` with at least one, and `2` for usage or internal failure. Its `readText` stats before reading and rejects files over the applicable cap. `run` sorts findings as `config`, `state`, `units`, `disk` and ends output with `receiptLine`. `withholdQuotedValues` replaces a whole finding reason when it contains a whole env-file value of length at least `QUOTE_MIN_LENGTH`, either raw or JSON-escaped, excluding values in its `NOT_A_VALUE` set, and renames a leaking finding name to its check class.

`scripts/desktop-smoke.ts` returns `0` only when every recorded check passes, `1` on a failed check, and throws `RehearsalRefused` for preconditions, mapped to exit `2` at the entry point. A marker passes only when `findBand` reports at least 1500 exact-RGB pixels forming a solid rectangle and the baseline reports zero. `shouldRetryNonce` permits another nonce only for a nonzero baseline, a clean log, and fewer than three attempts.

`scripts/dispatcher-driver.py` refuses a run dir not under the system temporary directory, records failures in `FAILURES`, and returns `1` if any remain. `scripts/dispatcher-smoke.ts` returns `2` for missing checkout files, missing `python3`, or a non-temporary run dir, and `1` when any check fails.

## Connections

`scripts/deploy-preflight.ts` imports `parseDfAvailableKb` and `sectionDirectives` from `scripts/doctor-runtime.ts`, spawns `df -Pk` and a `bun --no-env-file` child, and dynamically imports the release tree's `packages/mcp-server/src/config.ts`, warning modules, `docs-ingest.ts`, and `packages/observability/src/checkpoint.ts`.

`scripts/desktop-smoke.ts` imports `isAuditRecord`, `decodePng`, and helpers from `scripts/rehearsal.ts`; it reads `consumer.env` and token files, calls `/mcp`, `/events/query`, `/healthz`, and `[link removed]`, and spawns `docker` and `infra/desktop/substrate-desktop.sh`.

`scripts/dispatcher-driver.py` inserts `packages/dispatcher/src` into `sys.path` and uses `substrate_dispatcher` dispatch, launcher, worktree, host, linear, and sessions code with `httpx.MockTransport`, real git worktrees, and a fake `hermes` executable. `scripts/dispatcher-smoke.ts` imports `refuseTarget` from `scripts/vocabulary-smoke.ts`, serves loopback fakes with `Bun.serve`, and spawns `python3 -m substrate_dispatcher` and the driver.

## Review notes

Check changes to size caps, child timeout and buffer, env parsing, unit-key lists, and warning-module discovery in `scripts/deploy-preflight.ts`, and verify exit codes and the withheld-value path. In `scripts/desktop-smoke.ts`, check nonce retry, band solidity, per-index event digest matching, and refusal probes that assert no new event. In the dispatcher scripts, check that dry-run records no write operations, give-up and once-only comment behaviour stays intact across restarts, and child environment and prompt contents include paths and hashes rather than bearer or key values.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/features/lakehouse/drift.ts`

## Files

- `scripts/deploy-preflight.ts`
- `scripts/desktop-smoke.ts`
- `scripts/dispatcher-driver.py`
- `scripts/dispatcher-smoke.ts`

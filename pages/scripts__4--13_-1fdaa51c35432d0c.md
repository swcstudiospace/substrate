<!-- openwiki:v1 {"module":"scripts (4/13)","sourcesHash":"fb463d06b77d26bccbdce616a575254c42e8047a038abe030f01f14fcbb9d916","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["scripts/desktop-smoke.ts","scripts/dispatcher-driver.py","scripts/dispatcher-smoke.ts","scripts/docs-eval.ts","scripts/docs-golden.ts"]} -->
# scripts (4/13)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

These scripts are executable rehearsal, smoke-test, and documentation-retrieval evaluation harnesses that run outside the server packages and report pass/fail through exit codes and stdout.

## Interface

- `scripts/desktop-smoke.ts` exports `parseSmokeArgs`, `sha256Hex`, `dumpedHoldsTyped`, `nonceRgb`, `markerText`, `findBand`, `parseRpcBody`, `shouldRetryNonce`, `probeTimeoutMs`, `refuseUnprovenDockerLocality`, and `main`, plus types `SmokeOptions`, `NonceRgb`, `BandRect`, and `BandResult`; its `import.meta.main` guard runs `main(process.argv.slice(2))` and maps `RehearsalRefused` to exit 2.
- `scripts/dispatcher-smoke.ts` has no exports; its `import.meta.main` guard runs an internal `main` that spawns `python3 -m substrate_dispatcher` CLI invocations and then spawns `scripts/dispatcher-driver.py --run-dir <​dir>`.
- `scripts/dispatcher-driver.py` defines `check`, `World` (with `linear_handler`/`mcp_handler`), `make_clients`, `fresh_repo`, `write_fake_hermes`, and `main`; it runs under `if __name__ == "__main__"` and requires `--run-dir`.
- `scripts/docs-eval.ts` exports constants `FIXTURE_DIR`, `BASELINE_PATH`, `RECALL5_TOLERANCE`, `MRR_TOLERANCE`, and functions including `baselineOf`, `parseBaselines`, `compareToBaseline`, `loadFixtureDocuments`, `collectLocalDocuments`, `duplicateCollapseFailures`, `runOffline`, `runServer`, `runSource`, `precisionAtK`, `runComparison`, `parseArgs`, `parseSourceArg`, `main`, `askLive`, `measureGoldenRecall`, and `reportLive`; `scripts/docs-golden.ts` imports `measureGoldenRecall` from it.
- `scripts/docs-golden.ts` exports `loadFixtures`, `corpusManifest`, `scoreReply`, `formatScore`, `parseArgs`, `main`, `resolveSearchBearer`, `resolveEmitBearer`, `parseCanaryManifest`, `isLoopbackBase`, `readCanaryState`, `canaryEvent`, `goldenReportEvent`, `runCanary`, `readSloReadings`, and `writeStateAtomically`, plus fixture/score/IO types; `scripts/docs-eval.ts` imports `loadGoldenCorpus`, `searchGoldenOffline`, `CORPUS_DIR`, `DEFAULT_CANARY_STATE`, `readSloReadings`, `runCanary`, and `writeStateAtomically` from it.

## Contracts

- `scripts/desktop-smoke.ts`: `parseSmokeArgs` throws `RehearsalRefused` on unknown options, unexpected arguments, or missing values; `main` throws the same when `consumer.env` is missing, lacks a URL or tokens directory, a token file is empty, `refuseSmokeUrl` rejects the URL, the Docker endpoint locality probe fails/times out/returns empty, or `/healthz` is not 200. Checks accumulate into `results` and `main` returns 0 only when all pass, otherwise 1. `findBand` counts exact-RGB pixels only and sets `solid` only when count equals bounding-box area; the band check requires `>= 1500` pixels, solid, and a zero baseline. `shouldRetryNonce` retries only when baseline is nonzero, the log is clean, and attempts remain below 3.
- `scripts/dispatcher-driver.py`: `main` returns 1 immediately if `--run-dir` is not under the system temp directory; each `check` appends failures to `FAILURES` and `main` returns 1 if any exist, else 0.
- `scripts/dispatcher-smoke.ts`: returns 2 when not run from the checkout root, when `python3` is missing, or when a fake target is refused; otherwise returns 1 if any recorded check failed, else 0.
- `scripts/docs-eval.ts`: `compareToBaseline` fails when recall@​5 falls more than `0.02`, MRR falls more than `0.03`, or the query count shrinks; `loadFixtureDocuments` throws when a fixture path escapes the fixture directory or a manifest entry lacks `repo`/`path`; `parseBaselines` returns null on malformed input and `main` then returns 1. `reportLive` returns 3 when any question failed, degraded, aborted, or none were answered, 1 on an SLO breach, else 0; `parseArgs` rejects malformed flag combinations with a usage error and `main` returns 2.
- `scripts/docs-golden.ts`: `loadFixtures`/`parseFixture` throw on missing `id`, empty `question`, empty `datasets`, malformed `expected`/`grades`/`thresholds`, or missing `corpus_manifest.sha256`. `scoreReply` adds a failure name per unmet threshold and for `reply.degraded === true`. `main` returns 2 on usage errors or missing live credentials, 3 on stale/unattested fixtures or failed live requests, and `runCanary` returns 2 when not configured or the base is not loopback, 3 on manifest/fixture/degraded/unpinned failures, 4 when the dedupe state cannot be cleared after a pass, 1 on any failing fixture or SLO breach, and 0 otherwise.

## Connections

- `scripts/desktop-smoke.ts` imports from `scripts/rehearsal.ts`, `packages/audit/src/record.ts` (`isAuditRecord`), and `packages/mcp-server/src/desktop/png.ts` (`decodePng`); it calls the twin's `/mcp`, `/events/query`, and `/healthz` endpoints, `[link removed]`, and local `docker`/`bash` subprocesses including `infra/desktop/substrate-desktop.sh`.
- `scripts/dispatcher-driver.py` inserts `packages/dispatcher/src` into `sys.path` and imports `substrate_dispatcher.dispatch`, `launcher`, `worktree`, `host`, `linear`, and `sessions`; it uses `httpx.MockTransport`, real `git` subprocesses, and a generated fake `hermes` shell script.
- `scripts/dispatcher-smoke.ts` imports `refuseTarget` from `scripts/vocabulary-smoke.ts`, serves fake Linear/MCP endpoints with `Bun.serve` on `127.0.0.1` port 0, and spawns the Python dispatcher and driver.
- `scripts/docs-eval.ts` imports from `packages/corpus/src/index.ts`, `packages/mcp-server/src/docs-eval-server.ts`, `packages/mcp-server/src/redact.ts`, `packages/cli/src/token.ts`, and `packages/mcp-server/src/docs-golden.ts`.
- `scripts/docs-golden.ts` imports from `packages/cli/src/token.ts`, `packages/mcp-server/src/docs-golden.ts`, `packages/mcp-server/src/redact.ts`, `packages/corpus/src/index.ts`, `packages/observability/src/index.ts`, and `scripts/docs-eval.ts`; it reads fixture/corpus files from `fixtures/docs-golden` and posts to `/docs/search` and `/events`.

## Review notes

- Check that exit-code mappings stay distinct per script, especially precondition refusal (2) versus check failure (1) and the canary's 3/4 cases in `scripts/docs-golden.ts`.
- In `scripts/desktop-smoke.ts`, verify any new output still passes through the hash/count-only reporting paths (`sha256Hex`, `dumpedHoldsTyped`) and that new subprocess calls keep the fixed-argv, restricted-env shape of `runArgv`; re-check timeout constants against the run ceiling.
- In `scripts/dispatcher-smoke.ts` and `scripts/dispatcher-driver.py`, confirm new scenarios still record requests in the fake worlds before asserting, and that bearer/key assertions compare recorded headers rather than printed output.
- In `scripts/docs-eval.ts`, watch the tolerance comparisons in `compareToBaseline` (rounded values plus `1e-9` epsilon) and the incomplete-scan propagation through `collectLocalDocuments`, `askLive`, and `reportLive`.
- In `scripts/docs-golden.ts`, verify `scoreReply` threshold additions, the attested-commit substitution in `runCanary`, and that `writeStateAtomically` failure handling still feeds the exit-4 and re-post paths.

<!-- openwiki:generated -->

## Files

- `scripts/desktop-smoke.ts`
- `scripts/dispatcher-driver.py`
- `scripts/dispatcher-smoke.ts`
- `scripts/docs-eval.ts`
- `scripts/docs-golden.ts`

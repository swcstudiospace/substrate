<!-- openwiki:v1 {"module":"scripts (4/13)","sourcesHash":"e8ea7d3a7551c62163ba3e513aef0afe0cab62415f69bbe16c3548d4b15c98fe","sourceSha":"35649fef7135daea1f76b8cfbca8c43ad10fc8fe","sources":["scripts/desktop-smoke.ts","scripts/dispatcher-driver.py","scripts/dispatcher-smoke.ts","scripts/docs-eval.ts","scripts/docs-golden.ts"]} -->
# scripts (4/13)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

These scripts are executable rehearsal, smoke, and evaluation harnesses that exercise desktop, dispatcher, and docs-search behaviour against faked or loopback-only targets without invoking production paths in the code shown.

## Interface

`scripts/desktop-smoke.ts` exports `parseSmokeArgs`, `sha256Hex`, `dumpedHoldsTyped`, `nonceRgb`, `markerText`, `findBand`, `parseRpcBody`, `shouldRetryNonce`, `probeTimeoutMs`, `refuseUnprovenDockerLocality`, and `main`; it runs as the entry point when `import.meta.main` is true. `scripts/dispatcher-driver.py` defines `World`, `make_clients`, `fresh_repo`, `write_fake_hermes`, `check`, and `main`, and is invoked directly with `--run-dir` or spawned by `scripts/dispatcher-smoke.ts`. `scripts/dispatcher-smoke.ts` exposes no exports in the shown code; its entry point runs fake Linear and MCP servers, spawns `python3 -m substrate_dispatcher`, then spawns `scripts/dispatcher-driver.py`. `scripts/docs-eval.ts` exports constants including `RECALL5_TOLERANCE`, `MRR_TOLERANCE`, `FIXTURE_DIR`, and `BASELINE_PATH`, plus `baselineOf`, `parseBaselines`, `compareToBaseline`, `loadFixtureDocuments`, `collectLocalDocuments`, `duplicateCollapseFailures`, `runOffline`, `runServer`, `runSource`, `precisionAtK`, `runComparison`, `parseArgs`, `main`, `askLive`, `measureGoldenRecall`, and `reportLive`. `scripts/docs-golden.ts` exports `loadFixtures`, `corpusManifest`, `scoreReply`, `formatScore`, `parseArgs`, `main`, `resolveSearchBearer`, `resolveEmitBearer`, `parseCanaryManifest`, `isLoopbackBase`, `readCanaryState`, `canaryEvent`, `goldenReportEvent`, `runCanary`, `readSloReadings`, and `writeStateAtomically`.

## Contracts

`scripts/desktop-smoke.ts` returns 0 only when every check passes, 1 on a failed check, and 2 when `RehearsalRefused` is thrown; unknown flags, missing flag values, missing `consumer.env`, missing tokens, failed health, or unproven local Docker locality refuse before the marker run. Its checks require a decoded band of at least 1500 exact-RGB pixels forming a solid rectangle with zero baseline pixels, matching block, file, reply, and event SHA-256 values, one `tool.call` per action with hash-only payloads, a refused unlisted surface with no new desktop event, 401 responses for missing token and unauthenticated 6081 access, unchanged `recruitment-desktop` inspect output, and specific `substrate-desktop.sh status` values. `shouldRetryNonce` retries only on a non-zero baseline, a clean log, and fewer than three attempts. `scripts/dispatcher-driver.py` returns 1 if the run directory is not under the system temporary directory or any scenario appends to `FAILURES`; its scenarios check launch, claim, give-up, restart, timeout, invalid-ID, refusal, double-launch, leak, and claude-code host behaviour. `scripts/dispatcher-smoke.ts` returns 2 for wrong working directory, missing `python3`, non-temporary run directory, or refused fake targets, and 1 when any recorded check fails. `scripts/docs-eval.ts` fails offline runs when recall@​5 falls by more than 0.02, MRR by more than 0.03, the golden set shrinks, or duplicate-collapse probes fail; live runs return 3 when questions fail, degrade, abort, are all held back by the redactor check, or none are answered. `scripts/docs-golden.ts` scores precision, recall, NDCG, provenance, commit match, redaction, citation cap, and degraded status against fixture thresholds; its canary returns 2 when not configured or non-loopback, 3 for stale or unusable setup or degraded replies, 4 when clearing dedupe state fails, 1 for failures or SLO breaches, and 0 otherwise.

## Connections

`scripts/desktop-smoke.ts` imports from `scripts/rehearsal.ts`, `packages/audit/src/record.ts`, and `packages/mcp-server/src/desktop/png.ts`, and calls the twin `/mcp`, `/events/query`, and `/healthz` endpoints plus local `docker` and `bash` subprocesses. `scripts/dispatcher-driver.py` inserts `packages/dispatcher/src` into `sys.path` and imports `substrate_dispatcher.dispatch`, `launcher`, `worktree`, `host`, `linear`, and `sessions`, using `httpx.MockTransport` for Linear and MCP. `scripts/dispatcher-smoke.ts` imports `refuseTarget` from `scripts/vocabulary-smoke.ts`, serves loopback fakes with `Bun.serve`, and spawns the Python dispatcher CLI and driver. `scripts/docs-eval.ts` imports from `packages/corpus/src/index.ts`, `packages/mcp-server/src/docs-eval-server.ts`, `packages/mcp-server/src/redact.ts`, `packages/cli/src/token.ts`, `packages/mcp-server/src/docs-golden.ts`, and `scripts/docs-golden.ts`. `scripts/docs-golden.ts` imports from `packages/cli/src/token.ts`, `packages/mcp-server/src/docs-golden.ts`, `packages/mcp-server/src/redact.ts`, `packages/corpus/src/index.ts`, `scripts/docs-eval.ts`, and `packages/observability/src/index.ts`.

## Review notes

Check that token, typed-text, and base64 content remain absent from printed reports, ledger assertions, audit assertions, and canary events; that refusal paths still occur before network or Docker side effects; that timeout arithmetic and retry conditions remain tied to action success, not only reply success; that new dispatcher scenarios preserve once-only comments and no-write dry-run assertions; that baseline comparisons still use rounded values and duplicate-collapse probes; and that live or canary changes preserve loopback checks, manifest pin checks, degraded-reply handling, dedupe-state writes, and exit-code meanings.

<!-- openwiki:generated -->

## Files

- `scripts/desktop-smoke.ts`
- `scripts/dispatcher-driver.py`
- `scripts/dispatcher-smoke.ts`
- `scripts/docs-eval.ts`
- `scripts/docs-golden.ts`

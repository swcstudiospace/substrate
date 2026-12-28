<!-- openwiki:v1 {"module":"scripts (12/14)","sourcesHash":"9d050e03630872703cf3ed620d7ee78f07313d900f2ce2acd551ff14bc75114f","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["scripts/rehearsal.ts","scripts/release-gate.ts","scripts/skills-doctor.ts"]} -->
# scripts (12/14)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides local, scratch-only rehearsal, release-gate, and skills-plane pre-flight tooling that starts or checks isolated copies of the server without invoking production stores by default in the code paths shown.

## Interface

`scripts/rehearsal.ts` is a CLI (`up|down|status|smoke|pause|unpause`) guarded by `import.meta.main`, and exports parsers and guards (`parseName`, `parseSurfaces`, `parseOperator`, `parseDesktopSurfaces`, `parseStore`, `refusePort`, `refuseDockerEnv`, `refuseDockerEndpoint`, `refuseCheckoutDir`, `refuseSmokeUrl`, `refuseLedgerUrl`, `refuseExtraArgs`, `flag`, `flagAll`), state and lifecycle helpers (`TwinState`, `runDirFor`, `ensurePrivateDir`, `clearDirectory`, `mayStop`, `confirmSpawnedTwin`, `killVerifiedSpawn`, `acquireNameLock`, `withNameLock`, `NameLock`, `installUpCleanup`, `pauseScratchStoreUnlocked`, `storeContainerName`, `resolveContainerRemoval`, `selectStoreContainer`, `parseDockerIds`, `parseDockerPortLine`, `pickFreePort`, `isPortFree`, `isTwinHealthy`, `pickSmokeToken`, `parseShellExports`, `smokeToolResult`, `gitOutput`, `readGhFixtureState`), constants (`REHEARSAL_LABEL`, `PRODUCTION_PORTS`, `DEFAULT_MCP_PORT`, `DISK_FLOOR_BYTES`, `RUN_DIR_FLOOR_BYTES`, `UNIT_WORKING_DIRECTORY`, image defaults), and opt-in hooks (`indexDrillEnabled`, `rehearsalHooksEnabled`, `refuseIndexDrillOutDir`, `refuseIndexDrillSource`, `indexDrillDatabaseName`, `indexArchiveRestoreDrill`, `runRehearsalHooks`). `scripts/release-gate.ts` imports several of those from `scripts/rehearsal.ts`, exports `parseArgs`, judges (`judgeLivez`, `judgeHealthz`, `judgeSlo`, `judgeBrief`, `judgeOutageBrief`, `judgeEmit`, `judgeProfileTypo`, `jsonObject`), plumbing (`childEnv`, `imageOverrides`, `refusalReason`, `summarizeProofOutput`, `isContention`, `GateInterrupted`, `GateDeps`), `runGate`, `formatReceipt`, `CHECK_IDS`, and `main`. `scripts/skills-doctor.ts` exports `defaultPaths`, `realDeps`, `gitArgv`, `dirtyPaths`, the per-area finding functions, `doctor`, `formatReport`, and `run`, also CLI-guarded.

## Contracts

`scripts/rehearsal.ts` refuses production ports `7410,7411,6420`, the production checkout path, non-local Docker hosts/contexts/endpoints, missing local images, and disk space below 2 GiB on Docker's root or 64 MiB for the run directory. Instance names must match lower-alnum/dash up to 31 chars; surfaces and operators are validated against `SURFACES`, with swarm surfaces rejected as operators. Token/state directories must be real, user-owned, mode `0700` directories and files are written mode `0600`. Per-instance `flock` locking serializes `up`/`down`/`status`/`smoke`/`pause`/`unpause`; stopping requires `mayStop` agreement on pid, start time, entry point, cwd, cgroup, and ports, and container removal fails closed on list/remove/verify errors. `pause`/`unpause` act only on exactly one labelled container with the deterministic store name and re-read `State.Paused`. Smoke and drill helpers refuse non-loopback targets and, for the drill, output under `/mnt/index-archive` or a non-loopback Postgres source. `scripts/release-gate.ts` maps verdicts to exits `pass=0`, `fail=1`, `unavailable=2`, requires `claude-code` and `grok-bot` surfaces, bounds `--window-ms` to 5000..300000, always runs cleanup in `finally`, and treats failed teardown/residue as failure. `scripts/skills-doctor.ts` returns 0 with no findings, 1 on any finding, 2 on usage or unexpected errors, and its library check ignores only untracked `__pycache__`/`.pyc` porcelain lines.

## Connections

`scripts/rehearsal.ts` depends on Docker CLI, `git`, `ss`, `/proc`, Bun `spawn`/`fetch`/`SQL`/`ffi` (`flock` via `libc.so.6`), and imports from `packages/mcp-server/src/index-archive.ts`, `packages/corpus/src/guards.ts`, `packages/mcp-server/src/index-store.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/rehearsal-env.ts`, `packages/mcp-server/src/rehearsal-skills.ts`, `packages/mcp-server/src/types.ts`, and `packages/worktree-snapshot/src/proc-stat.ts`; it dynamically imports `./chaos-planes.ts`. `scripts/release-gate.ts` depends on `scripts/rehearsal.ts` and spawns `rehearsal.ts`, `grok-connector-smoke.ts`, and `chaos-smoke.ts` with allowlisted child environments. `scripts/skills-doctor.ts` depends on `git`, `bun` running `packages/projector/src/skills.ts --check`, and filesystem reads under the library, HOME-based Hermes/Omp paths, and the bridge env file.

## Review notes

Check any change to refusal helpers, `mayStop`/`confirmSpawnedTwin`/`killVerifiedSpawn`, lock acquisition/release, private-dir modes, or container-label filters for weakened fail-closed behaviour. Verify new CLI flags are added to both parsing and unknown-argument rejection, that tokens and passwords stay out of stdout/stderr and receipt/detail strings, and that child environments remain allowlisted. For gate changes, preserve `CHECK_IDS` ordering, skip propagation, interruption handling, and cleanup ownership/contention logic. For doctor changes, preserve read-only behaviour, local-refs-only git calls, section-scoped Hermes parsing, and finding codes/details that name paths, variables, or counts rather than values.

<!-- openwiki:generated -->

## Files

- `scripts/rehearsal.ts`
- `scripts/release-gate.ts`
- `scripts/skills-doctor.ts`

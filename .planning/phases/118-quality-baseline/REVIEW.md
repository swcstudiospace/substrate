# Phase 118 REVIEW — whole-project quality baseline (QR1)

Reviewed tree: `origin/main` `e401f69c`, branch `gsd/v117-p118-quality-baseline`.
Method: five read-only reviewers in disjoint areas, a grep review of the Python packages, and integrator verification of every High candidate and every refuted candidate by reading the code.

## Summary

| Severity | Count | Status |
|---|---|---|
| Critical | 0 | No Critical finding in any area read. |
| High | 2 | Both fixed: TEI probe deadline (#356) and migration step 48 recovery (#358). |
| Medium | 21 | Open debt, listed below with evidence. |
| Low | 11 | Open debt, listed below with evidence. One further reviewer note is unlocated and unverified. |

**Coverage is partial.** The `mcp-server` core (`service.ts` is 12k lines, `memory-write.ts` and `mcp.ts` are large) and the planes were sampled, not read in full. Each area's Coverage line says what was read and what was grep-only. A clean area here means no finding in what was read, not a proof of absence.

## Planes and fabric

**Coverage:** read in part: `planes/tei.ts` 1–220, `planes/hindsight.ts` 1–220, `planes/lightrag.ts` 1–300, `planes/lightrag-bulk.ts` 1–300, `planes/doc-refresh.ts` in part. Grep only: `planes/databend.ts`, `planes/databend-sources.ts`, `planes/anda.ts`, `planes/nats.ts`, `planes/docs-wire.ts`, `planes/relations*.ts`, and every `fabric/*.ts`. Not read: most of `tei.ts`, `hindsight.ts`, `lightrag.ts` beyond those ranges.

| Severity | Location | Finding | Evidence | Suggested fix |
|---|---|---|---|---|
| Medium | `packages/mcp-server/src/planes/doc-refresh.ts:249-251` | Poll error reasons are written to stderr with no redaction; only the length is capped. Whether a credential can appear in them is unverified. | `function reasonOf(cause)` returns `cause.message` truncated to `REASON_MAX`; written by `process.stderr.write` at lines 153 and 188–189. | Pass the reason through the shared `redact` helper. |
| Low | `packages/mcp-server/src/planes/doc-refresh.ts:160-162` | `pollAgentEvents` interpolates `opts.since` into SQL as a number without an integer check at the SQL boundary. Input is validated upstream. | `... "ingested_at" > ${opts.since}`. | Assert `Number.isSafeInteger` before interpolating, or use the bound parameter. |

**Candidates refuted by integrator verification:**
- `databend-sources.ts:171` and `:532` (`fetch` without timeout). **Refuted.** Both calls carry `signal: AbortSignal.timeout(...)` at lines 175 and 535.
- `nats.ts:482` (`setInterval(() => void this.tick(), ...)` may leak a rejection). **Refuted.** `tick()` catches its own errors (`.catch` at lines 486–504) and returns `null`.
- `databend-sources.ts` `pgSelect` statements. **Refuted as injection.** Statements are fixed templates, and `limit`/`offset` are typed numbers.

## Core mcp-server surface

**Coverage:** read in part: `memory-write.ts` 440–885 and 1130–1160, `memory-receipts.ts` 90–125 and 180–190, excerpts of `config.ts`, `service.ts`, `mcp.ts`. Grep only: 35 files. Not read end to end: the middle of `memory-write.ts` decide (admission and conflict handling), most tool handlers in `mcp.ts`, `memory-forget.ts`, `memory-retain.ts`, `memory-search.ts`, `memory-recall.ts`, `flag-registry.ts`, `route-policy.ts`, `event*.ts`, `brief*.ts`, `admission.ts`.

| Severity | Location | Finding | Evidence | Suggested fix |
|---|---|---|---|---|
| Medium | `packages/mcp-server/src/service.ts:2528` | Live-audit failure is swallowed with no log. The request fails closed, but an operator cannot tell a broken sink from missing wiring. | `catch { outcome = { denials: new Map(... "audit unavailable") }; }` | Bind the cause and log a redacted line before denying. |
| Medium | `packages/mcp-server/src/service.ts:2799` (also `:3502`, `:4720`) | Three stderr lines print `String(cause)` unredacted, where sibling lines (`:2927`, `:3426`, `:3475`, `:4356`, `:4858`) redact. | `` `brief: profile metrics unavailable — ${String(cause).slice(0, 200)}` `` | Wrap in `redact(...)`. |
| Medium | `packages/mcp-server/src/config.ts:1375` | `SUBSTRATE_PORT` is parsed with `Number(env ?? 7410)`: an empty string gives 0 (random port), and a non-numeric value gives NaN, which fails later with a generic listen error. | `port: Number(env.SUBSTRATE_PORT ?? 7410),` | Treat blank as unset; reject non-integers outside 1–65535 with a named config error. |
| Medium | `packages/mcp-server/src/mcp.ts:3459` | The Railway write audit event is best-effort with a bare `catch`, so an applied or refused write can leave no audit trail and nothing is logged. | `.catch(() => undefined);` in `record`. | Log a redacted stderr warning in the catch. |
| Medium | `packages/mcp-server/src/memory-receipts.ts:106` | A receipt insert that times out and later lands is compensated only when the delete path runs. The retry path was not traced; it may report already-recorded. Candidate, not reproduced. | `if (insertSettled && insertOk && wiring.store.delete !== undefined) {` | Treat a pending insert at timeout as unresolved and re-check on retry. |
| Low | `packages/mcp-server/src/memory-write.ts:559` | A caller-supplied writer is interpolated unredacted into the RBAC remedy text. | `No grant lets ${writer} write a ${kind} ...` | Wrap `writer` in `redact`. |
| Low | `packages/mcp-server/src/service.ts:461` | `rowToEvent` casts parsed JSON to a record without a shape check. | `JSON.parse(String(row.payload)) as Record<string, unknown>` | Fall back to `{}` unless the value is a non-null, non-array object. |

## Data and cognition

**Coverage:** read in full or nearly: the migration splitter, step 48, the anchor catch blocks and the divergence enqueue path. Grep and sampled reads: the other `index-store*`, `cache*`, `recall-*`, `anda*`, `lessons`, `canary-golden`, `anomaly-ewma`, `memory-health` files. The reviewer found no `DELETE` on a ledger or event table; only memory and graph working tables are swept.

| Severity | Location | Finding | Evidence | Suggested fix |
|---|---|---|---|---|
| **High (fixed in #358)** | `packages/mcp-server/src/index-store.ts:2040-2041` | Migration step 48 creates an index concurrently under the migration statement timeout. If the timeout fires, an `INVALID` index remains, and step 48's guard raises on every later boot until an operator drops it by hand. Reachable on a large `memory_entries`. | Step 48 comment acknowledges the manual drop. | Fixed in #358: `migrate()` drops an INVALID copy of this index before the step runs (`recoverInvalidIndex`). The step SQL and its digest are unchanged. |
| Medium | `packages/mcp-server/src/index-store.ts:1671` | The migration splitter ignores `--` comments, `E''` strings and quoted identifiers, so a semicolon inside them would split a statement. Latent: only step 48 is non-transactional. | Splitter treats only `'...'` and `$tag$` bodies as opaque. | Tokenize comments and quoted identifiers before splitting. |
| Medium | `packages/mcp-server/src/anchor.ts:513-529` (and `:621`, `:673`, `:696`) | `catch {}` blocks log `store unreachable` with no cause, so a timeout and an auth failure look the same. | Sibling paths log `redact(String(cause))`. | Log the redacted cause. |
| Medium | `packages/mcp-server/src/anchor-divergence.ts:244-254` | An outbox enqueue failure returns `enqueue-failed` with no cause or log. The per-detector `emitted` set is never trimmed. | `deps.enqueue` error path. | Log the redacted cause; bound the set. |
| Low | (reviewer note, location not captured) | The sweep deletes spent `memory_writes` idempotency keys. Not located precisely; treated as unverified. | — | Confirm the retention rule and document it. |

## CLI, host, collectors, worktree-snapshot, fleet

**Coverage:** about 25 files read in part, about 85 grep only, of about 190 non-test source files. Not read in full: `cli/src/lessons.ts`, `skills.ts`, `capsule.ts`, `corpus/*`, `steer/*`, `collectors/src/spool.ts`, `worktree-snapshot/src/{tree,restore,apply,plan,pin}.ts`, `fleet/src/{inventory,conflicts,ignored,size}.ts`. The reviewer found no Critical or High; all subprocesses are argv-based (no shell); fetches are bounded; files are written 0600/0700 via temp and rename.

| Severity | Location | Finding | Evidence | Suggested fix |
|---|---|---|---|---|
| Medium | `packages/host/src/tasks.ts:233` | `TaskStore.list()` parses every record with no guard; one corrupt file breaks the whole listing. | `records.push(withRecordDefaults(JSON.parse(readFileSync(...))))` | Catch per file, log, skip. |
| Medium | `packages/host/src/substrate.ts:157` | The lease filename sanitizer maps every other character to `_`, so distinct ids can collide. | `part.replace(/[^A-Za-z0-9_-]/g, "_")` | Validate ids with the existing graph-id and node-id validators and throw. |
| Medium | `packages/host/src/vm.ts:324` | The guest relay `execFile` has no timeout, so a hung host call pins the request and a 64 MB buffer. | `execFile("agentos-substrate", [...], { maxBuffer: 64 * 1024 * 1024 }, ...)` | Add a timeout and answer 504. |
| Medium | `packages/host/src/audit.ts:246` (also `:252`) | `docker ps` and `docker inspect` run through `execFileSync` with no timeout. | `execFileSync("docker", ["ps", ...], { encoding: "utf8" })` | `timeout: 30_000`. |
| Medium | `packages/cli/src/index.ts:127` | The hook-path `git()` helper uses `spawnSync` with no timeout. | `spawnSync("git", args, { cwd, encoding: "utf8" })` | A short timeout, about 5 s. |
| Medium | `packages/collectors/src/git-context.ts:16` (also `:26`, `packages/collectors/src/muse.ts:312`, `:314`, `cursor-stop.ts:315`, `install-git-hook.ts:44`) | `spawnSync("git", ...)` with no timeout. | `spawnSync("git", ["-C", cwd, "remote", "get-url", "origin"], { encoding: "utf8" })` | One shared bounded helper. |
| Low | `packages/host/src/vm.ts:165` | The relay path guard rejects only a literal `..`, so `%2e%2e` passes. The host-side header allowlist limits the impact. | `input.path.includes("..")` | Parse with `URL`, require same origin and a path allowlist. |
| Low | `packages/cli/src/index.ts:177` | `brief --write` follows a symlinked `.substrate/BRIEF.md` in the working directory. | `writeFileSync(path, ...)` | `lstat` and refuse symlinks, or write to a temp file and rename. |
| Low | `packages/cli/src/index.ts:241` | `run <surface>` spawns whatever program the user names from PATH. User-typed; recorded as a design note. | `spawnSync(surface, argv.slice(1), { stdio: "inherit" })` | Optional allowlist. |

## Supporting packages and scripts

**Coverage:** the seven supporting packages (`corpus`, `projector`, `audit`, `ledger`, `graph`, `observability`, `evidence`) and the repo `scripts/*.ts`, read in part, with the scan greps run across all of them. `tools/**` was not scanned. Grep only: the remaining script files.

| Severity | Location | Finding | Evidence | Suggested fix |
|---|---|---|---|---|
| Medium | `packages/corpus/src/hints.ts:78` | Hint-lock steal race: a stale-lock check and `unlinkSync` are not atomic, so two processes can both steal the lock. | `if (!alive && ...) { try { unlinkSync(path); } catch { ...` | Steal with an atomic rename or an exclusive-create retry loop. |
| Medium | `packages/audit/src/log.ts:600` | Audit checkpoint write failure is swallowed (`catch {`), so a checkpoint can silently be missing. | `writeFileSync(temporary, ...); renameSync(temporary, target); } catch {` | Log the redacted cause, or surface the failure to the caller. |
| Medium | `packages/corpus/src/adapters/github.ts:51` | `gh` is spawned through `execFile` with no timeout. | `execFile("gh", args, { encoding: "utf8", maxBuffer: GH_MAX_BUFFER }, ...)` | Add a timeout. |
| Medium | `scripts/offbox-backup.ts:240` | `Bun.spawnSync(argv, ...)` (ssh and remote commands) has no timeout. A stuck remote holds the backup run. | `const out = Bun.spawnSync(argv, { stdout: "pipe", stderr: "pipe" });` | Pass `timeout`; add `ServerAliveInterval` to the ssh base args. |
| Medium | `packages/projector/src/cursor.ts:139-140` | The Cursor hooks file is rewritten in place. A crash mid-write leaves invalid JSON, and the `.substrate-backup` is a single slot overwritten on each run. | `copyFileSync(path, \`${path}.substrate-backup\`); writeFileSync(path, ...)` | Write to a temp file and rename. |
| Medium | `packages/projector/src/agent-plugins.ts:195` | `writeBundle` overwrites each file in place. A crash can leave a truncated file or a mixed old/new bundle. | `writeFileSync(path, content, "utf8");` | Write a temp sibling and rename. |
| Low | `scripts/offbox-backup.ts:280-281` | `[INFERENCE]` The remote prune removes every blob the plan returns, with no bound on the count. A wrong `nowMs` could remove most of the history. Not verified. | `for (const victim of plan.deleteOldestFirst) { remoteRun(spawn, \`rm -f ...\`) }` | Throw when a run would delete more than a small bound. |
| Low | `scripts/host-smoke.ts:584` | A smoke-script `fetch` has no signal. A hung loopback server stalls the run. | `await fetch(\`http://127.0.0.1:${bound.port}/tasks\`, {` | Add `signal: AbortSignal.timeout(10_000)`. |
| Low | `scripts/skills-propose-smoke.ts:310` | Same, on `/events/query`. This file also bounds another call, so the file-level R3 rule passes it. | `await fetch(\`${base}/events/query\`, {` | Add `signal: AbortSignal.timeout(10_000)`. |

**Dropped by the reviewer as unverifiable:** a `docs-eval` wrapper and a `databend-sync` prune row. `tools/**` was not scanned.

## Python packages: dispatcher, miner

**Coverage:** grep only. `dispatcher` has 22 Python files and `miner` has 8. No Critical or High pattern (no `shell=True`, no `os.system`, no `pickle`, no `yaml.load`). HTTP calls use `httpx` clients with timeouts. The launcher uses argv with `stdin=DEVNULL`.

| Severity | Location | Finding | Evidence | Suggested fix |
|---|---|---|---|---|
| Low | `packages/dispatcher/src/substrate_dispatcher/sessions.py:181` | Temp-file cleanup failure is swallowed (`pass`); the primary `OSError` is re-raised. | `try: os.unlink(tmp) except OSError: pass` then `raise`. | None needed; note only. |
| Low | `packages/dispatcher/src/substrate_dispatcher/sessions.py:254` | Same pattern; the primary failure is logged before the cleanup. | `self._log(...)` then `try: os.unlink(tmp) except OSError: pass`. | None needed; note only. |

## QR2 remediation log

| Finding | Action | Test |
|---|---|---|
| **High, fixed**: `packages/host/src/telemetry/tei-probe.ts:94` and `:105` (the two `probeTei` network calls had no deadline; a hung TEI endpoint hung the probe, although the function documents that it never rejects). | Added `TEI_PROBE_TIMEOUT_MS = 5_000` and a `timeoutMs` parameter (default the constant). Both calls pass `signal: AbortSignal.timeout(timeoutMs)`. | `tei-probe.test.ts`: "a hung endpoint settles as unreachable within the deadline and never hangs the probe" (20 ms budget). 8 of 8 pass. |
| **High, fixed in #358**: migration step 48 (see above). | Fixed in #358: `migrate()` drops an INVALID copy of the index before the step runs. Step SQL and digest unchanged. | Migration harness and live recovery test (`index-store.invalid-index.test.ts`). |

No Critical finding exists in the areas read.

## QR3 ratchets (`scripts/architecture-fitness.test.ts`)

- **R1** Planes do not import cognition modules. The allowlist holds only the Anda plane's port and FSM types (2 entries). Passes.
- **R2** The CLI does not import mcp-server internals. 34 existing violations are listed as debt, and a new one fails the test. The test also fails when a listed violation is fixed, so the list shrinks.
- **R3** Every source file that calls `fetch` bounds the call in the same file. 5 files are listed: 2 pass-through wrappers (`packages/cli/src/corpus/index.ts`, `packages/mcp-server/src/remote-tei-pool.ts`, whose caller supplies the bound) and 3 operator scripts (`scripts/docs-eval.ts`, `scripts/host-smoke.ts`, `scripts/ledger-read-eval/run.ts`).
- **Limit of R3:** it is file-level. A file that bounds one call passes even if another call in it is unbounded. `scripts/skills-propose-smoke.ts:310` is an example (see above). A call-level check is a follow-up.
- The test sees more than 500 source files, so an empty result cannot pass vacuously.

## QR4 dead-code sweep

| Measure | Count |
|---|---|
| Exported declarations with no reference in the TypeScript language service | 101 |
| Of these, in `scripts/` (entry-point scripts, not removed) | 9 |
| Candidates in `packages/` | 92 |
| Removed: identifier occurs nowhere else in the repo's code | 44 |
| Kept: identifier still occurs elsewhere (comments, docs, or barrel consumers) | 48 |
| Cascade removed with the dead class: `EnterpriseUnifiedResourceFabric` (193 lines in `fabric.ts`) and its two orphaned helpers and an import | — |

**Why the language service alone was not enough:** a first pass removed 36 `packages/corpus` exports that the `@substrate/corpus` barrel consumes, which produced 236 type errors. That pass was rolled back, and the rule became a repo-wide identifier check.

**Open:** the 48 kept candidates need a hand check (comments or barrels), and the 9 scripts need an owner decision.

## QR5 quality bar

`docs/engineering-quality.md` states each rule with its enforcement: Biome (`any`, non-null assertions, `import type`, unused code), `tsc` (strict flags), the architecture test (R1, R2, R3), or review (redaction, append-only ledger, single ledger writer, flag-off parity).

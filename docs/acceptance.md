# Acceptance Criteria — v1.8 closeout + v1.7 gaps (66-68) + 15-repo ingest + SOTA program

All criteria are Given/When/Then. Then clauses carry counts, codes or budgets. `check` names the verifier. `automated: false` marks criteria closed by human observation only.

## Phase 71 — Multi-session boundary

AC-1 story: US-1 Given a controlled database address is set via SUBSTRATE_TEST_PG_URL When the isolation, restart, authority and steering suites run Then all 4 suites execute with 0 failures and 0 skips for a missing database address check: test-run automated: true

AC-2 story: US-1 Given issued identities with 32-byte randomness When foreign, unknown, wrong-proof, expired and closed targets request private access Then every variant returns status 404 with one identical body and authority snapshots plus inbox state stay unchanged with 0 writes check: test-run automated: true

## Phase 74 — Cross-repo compensating actions

AC-3 story: US-2 Given 2 registered repositories and caller key K with fingerprint F When runBranchFanout executes Then operation and step rows persist before any git effect with 2 or more step rows and a retry with key K plus fingerprint F returns the stored operation with 0 extra git effects check: test-run automated: true

AC-4 story: US-2 Given the operation module has no production caller When the operator records the route decision and the step-43 rehearsal note Then 1 decision entry plus 1 rehearsal note with resume commands are recorded and no live Railway write occurs check: manual-verification automated: false

## Phase 78 — Cross-layer reconciliation

AC-5 story: US-3 Given ledger, index and cache in agreement When runScheduledReconcile performs 1 clean tick Then per-layer counts print for 3 or more layers, exit code is 0 and ledger, index and cache write lists are empty with 0 mutations check: test-run automated: true

AC-6 story: US-3 Given the staged unit pair is installed per operator instructions When the first live tick completes Then the journal shows per-layer counts with exit code 0 and before/after ledger note count, index forget markers and cache forget mark are unchanged with 0 mutations check: manual-verification automated: false

## Phase 66 — Docs reflect gaps

AC-7 story: US-4 Given telemetry enabled When docs_search completes Then 1 retrieval row persists with query text at most 200 chars, at most 10 returned keys, write budget 2000 ms and retention sweep deleting at most 1000 rows per batch check: test-run automated: true

AC-8 story: US-4 Given 1 active document with known tier, kind, recency and feedback When authority score and re-rank run in shadow mode Then score equals 0.35 tier plus 0.20 kind plus 0.15 recency plus 0.30 feedback and shadow returns citations unchanged with 1 rerank report check: test-run automated: true

## Phase 67 — Live steering GA gaps

AC-9 story: US-5 Given sessions, steering, handoffs and worktrees rendered beside a full cached brief When the compact profile renders Then output length is at most the compact cap at default and at MIN_COMPACT_BYTES with 1 omitted line naming dropped sections and deterministic bytes check: test-run automated: true

AC-10 story: US-5 Given an audit sink set to refuse fail-closed writes When operator queue and acknowledge calls execute Then both calls return 503 audit-unavailable, inbox stays unchanged with the directive still queued and allowed records written equal 0 check: test-run automated: true

AC-11 story: US-5 Given 1 live session on a real host When a directive is queued, acknowledged and delivered end to end Then the session receives the directive 1 time, writes exactly the named checkpoint 1 time and exits with code 0 check: manual-verification automated: false

## Phase 68 — Worktree fleet gaps

AC-12 story: US-6 Given 2 active worktrees of 1 repository When conflicts prediction runs Then it reports 1 merge order and names every pair sharing files with concrete branch names check: test-run automated: true

AC-13 story: US-6 Given a clean, pushed and merged worktree beside a dirty worktree and the primary checkout When prune executes Then it removes 1 stale worktree, records 1 removal event and leaves the dirty worktree plus the primary checkout in place with 0 removals check: test-run automated: true

## 15-repo LightRAG ingest

AC-14 story: US-7 Given the orchestrator state file after 1 dry-run over 15 repositories When per-repository graph presence is checked Then 15 of 15 repositories show completed state, 12 of 12 non-empty repositories expose sampled entities and relations and 3 of 3 empty repositories carry 1 recorded reason each check: test-run automated: true

AC-15 story: US-7 Given the same 15 repositories When the dry-run repeats Then 15 of 15 artifacts carry the dry-run marker with 0 live ingest submissions, 0 deletes and retry plus sample-query paths exercised 1 time each check: test-run automated: true

## Trackers (Linear SPE via Graphum/Notion mirrors)

AC-16 story: US-8 Given current phases 71, 74, 78 and gap phases 66, 67, 68 plus archived rows When the mirror sync runs Then every tracked phase has 1 Linear issue plus 1 Notion mirror row and every issue carries 1 evidence link with parity 100 percent check: tracker-sync automated: true

AC-17 story: US-8 Given a phase with verification status human_needed or gaps_found When the owner reviews the evidence link and the gate verdict Then 1 gate verdict is recorded and the issue reaches Done only after the gate passes with 0 premature Done flips check: manual-verification automated: false

## SOTA code-quality patterns

AC-18 story: US-9 Given 1 request carrying idempotency key K and payload P When the same request replays Then it returns the original result with 0 duplicate side effects and a changed payload under key K is refused with 1 refusal check: test-run automated: true

AC-19 story: US-9 Given the breaker threshold and open interval When the plane fails 5 consecutive times Then the breaker opens, 1 half-open probe is admitted after 30 s and callers receive BreakerOpenError with retryAfterMs above 0 check: test-run automated: true

## Deferred debt confirmation

AC-20 story: US-10 Given phases 16-45 owner-accepted and phases 46 and 61 deferred When the closeout audit reads STATE and ROADMAP Then verification statuses remain human_needed or gaps_found with 0 phases marked passed and 6 of 6 deferred items list 1 resume command each check: test-run automated: true

## Outstanding-milestone decomposition

AC-21 story: US-11 Given 10 outstanding phases 46, 61, 66, 67, 68, 71, 74, 76, 77, 78 When the decomposition proposal is reviewed Then 10 issue proposals plus at least 20 sub-issue proposals plus 10 Notion mirror proposals each carry 1 trace key and 0 external records exist before the operator confirms database identity, team and mapping approval check: tracker-sync automated: false

AC-22 story: US-11 Given the mapping spec with 1 stable trace key format and 1 canonical status enum of 8 values When 10 proposals are checked for identity and idempotency Then every proposal key is unique, every status is 1 of 8 enum values, payload hashes match canonical form and retries are bounded at 3 attempts with 1 ledger event per attempt check: tracker-sync automated: true

## Edge specialist features — TimescaleDB

AC-23 story: US-12 Given time-ordered graph history with 1000 rows older than 30 days at 1.0 GB When hyper-partitioned history is queried with compression enabled Then partition pruning returns 100 percent of matching rows, compressed segments hold 1000 of 1000 older rows and query p95 stays below 1500 ms check: test-run automated: true

AC-24 story: US-13 Given reconcile and freshness counters for 3 layers When the hourly rollup refreshes Then rollup counts for ledger, index and cache each equal source counts with 0 difference and rollup age stays below 60 s for 24 consecutive refreshes check: test-run automated: true

## Edge specialist features — GreptimeDB

AC-25 story: US-14 Given 180 days of telemetry with 100000 raw points When compressed storage plus hourly downsampled views are queried Then 1-hour bucket aggregates match raw aggregates within 1 percent for 100 percent of buckets and raw detail for the last 30 days stays at 100 percent fidelity check: test-run automated: true

AC-26 story: US-15 Given ledger events for 30 days When burn forecasting runs with analytics pushed into the ledger store Then forecast error is within 20 percent on the golden set of 30 days and forecast p95 stays below 2000 ms check: test-run automated: true

## Edge specialist features — DragonflyDB

AC-27 story: US-16 Given 1000 repeated reads across brief, memory and graph with lifetimes 300 s, 600 s and 60 s When the ordered event log serves reads with replay-safe delivery Then hit rate is at least 80 percent, replay applies 0 duplicate effects for 100 retries and degraded reads return authoritative data with 0 blocks check: test-run automated: true

## Edge specialist features — Hindsight

AC-28 story: US-17 Given 50 accepted memories across 3 surface banks When causal recall runs Then 50 of 50 recalled items carry 1 source plus 1 chain link each and a forget for 1 item propagates to 3 of 3 banks with 0 remaining copies check: test-run automated: true

## Edge specialist features — LightRAG plus TEI

AC-29 story: US-18 Given the fixed golden set of 100 queries over docs and planning content When hybrid retrieval with embeddings runs Then recall at 5 is at least 0.6, 100 of 100 answers carry 1 cited source each and ingest throughput is at least 0.2 doc/s check: test-run automated: true

## Quality posture and delivery gates

AC-30 story: US-19 Given a clean checkout with the controlled database address set When tsc --noEmit, bun test and bun run verify plus repository locks run Then typecheck passes with 0 errors, tests pass with 0 failures and the verify gate passes with 0 lock regressions against baselines of 31 verify-parity passes and 113 phase-group passes check: test-run automated: true

AC-31 story: US-19 Given a pull request changing owned artifacts When pre-merge gates run Then 1 draft pull request exists, 0 merges exist, 0 auto-merges exist and Greptile review shows 0 unaddressed findings with 0 failed or skipped reviews check: ci-gate automated: true

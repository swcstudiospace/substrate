---
phase: 32-lane-a-host-core
verified: 2026-11-28T00:00:00Z
status: human_needed
score: 3/3 truths verified (truth 1 carries a WARNING; truth 3 verified under the build_proxy decision)
covered_files: [".planning/milestones/v1.8-phases/32-lane-a-host-core/32-PLAN.md", ".planning/milestones/v1.8-phases/32-lane-a-host-core/32-CONTEXT.md", "docs/runbooks/lane-a-host.md", "infra/vps/substrate-host.service", "packages/host/src/hostfns.ts", "packages/host/src/main.ts", "packages/host/src/options.ts", "packages/host/src/seed.ts", "packages/host/src/substrate-proxy.ts", "packages/host/src/substrate.ts", "packages/host/src/sync.ts", "packages/host/src/tasks.ts"]
covered_digest: "v3:sha256:8d8f2bf35bf007721c647f2835c1131cae742b85a5fc4da01128ea753381cfd9"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: 3/3
  gaps_closed: []
  gaps_remaining:
    - "Criterion 1 (WARNING, latent): openTask catch after store.save now calls releaseOnce (released=true, so no resume replay), but turn_in_flight stays true and exit_code stays null. The record is released, not resumable — strictly better than the prior report — but still a stale in-flight marker."
  regressions: []
human_verification:
  - test: "L1: run one task end to end on an isolated graph with a throwaway repository, through the Phase 16 harness"
    expected: "Lease is held by claude-code for the whole turn, heartbeats are sent, a commit and push land on substrate/<gid>, one PR is opened and PR fields sync; the VM's substrate MCP calls succeed through the proxy"
    why_human: "Spends real Claude Code quota and Docker capacity; docs/runbooks/lane-a-host.md gates it behind an operator-approved window"
  - test: "L2: production unit install and restart of substrate-host.service with a single continuation pass"
    expected: "One resume:1 continuation is sent after the restart and no further replay on a third boot"
    why_human: "Changes the live host service; operator action"
  - test: "L3/L4: manifest flip dormant:31 to live, and any real claude-code quota spend outside L1"
    expected: "Not performed by this verification"
    why_human: "Live operator decisions; not required to close the code-level success criteria"
  - test: "P1: confirm the model relay on 127.0.0.1:3001 on the host holds the Anthropic key and answers the VM's /v1/messages"
    expected: "A session on a:loopback completes one model turn with ANTHROPIC_API_KEY=shunt inside the VM"
    why_human: "The relay is an external host service (docs/runbooks/lane-a-host.md, 'Never-type-secrets class'); nothing in packages/host starts it, so this repo cannot prove it is up"
audit_acknowledged:
  milestone: v1.8
  at: 2026-11-22
  status: human_needed
---

# Phase 32: Lane A host core Verification Report

**Phase Goal:** A host task works its node under the `claude-code` lease from start to finish, survives a host restart, and keeps every credential on the host.
**Status:** human_needed
**HEAD:** cafc58e6 (working tree clean for `packages/host`; only untracked v1.8 planning files present)
**Re-verification:** Yes. Code-level truths re-confirmed at HEAD; owner-gated live proofs (L1/L2/L3-L4/P1) remain unchecked by design.

## Scope of this pass

- One named invocation from `packages/host`: `bun test src/seed.test.ts src/options.test.ts src/substrate-proxy.test.ts --timeout 60000`. Result: **48 pass, 0 fail, 3538 expect() calls**, 3 files.
- Re-read `packages/host/src/tasks.ts` `openTask` (~line 765), `releaseOnce` (~line 624), `resumeInterrupted` (~line 973), `interruptedTasks` (~line 109); re-read `packages/host/src/main.ts` boot order (resume at lines 245-248 before `server.listen` at 301, proxy wiring at 253-258, shutdown close at 319).
- Grep of `packages/host/src` for `bearer`: no new VM bearer path. Hits are the host task-API bearer (`api.ts`, `main.ts:41-42`), the host-side proxy bearer (`substrate-proxy.ts`, `main.ts:254-258`, `substrate.ts` client order), and tests. No bearer flows into `seedFiles` or the VM.
- Not re-run (carried): `tasks.test.ts`, `scripts/host-restart.test.ts`, `scripts/host-smoke.ts`. Truth 2 carried forward; `git status` shows no `packages/host` diff, so the resume path is untouched since the prior pass.

## Goal Achievement

### Observable Truths

| # | Truth (ROADMAP success criterion) | Status | Evidence |
|---|---|---|---|
| 1 | `openTask(graphId)` reads the node, claims as `claude-code`, keeps the `lease_id` and heartbeats while turns run, seeds brief/skills/MCP with sha256 read-back, opens with permission policy "ask", releases the claim on any failure | ✓ VERIFIED, with a WARNING | `tasks.ts openTask` (~765): `graphGet`, node-claimed-by check, `claimAndPersist` as `claude-code`, persist-then-verify on `leases.load` (502 + `releaseOnce`), `seedFiles` with per-file write/readFile/sha256 compare (`seed read-back mismatch`), `sessions.open` with `permissionPolicy: "ask"` and `mcpServers` gated on `route.s === "mcp"` at `SUBSTRATE_PROXY_URL`; `startPrompt` arms the heartbeat and releases once on every non-shutdown settle. Both failure paths (pre-save persist check ~788, post-save catch ~869-872) now funnel through `releaseOnce`. |
| 2 | After a host restart mid-session, a continuation prompt keyed `<graph_id>:<node_id>:resume:<n>` resumes the same work | ✓ VERIFIED (carried forward, not re-run) | `resumeInterrupted()` selects `interruptedTasks()` (turn_in_flight && !released && exit_code === null), re-establishes the model route, heartbeat-or-reclaims the lease, bumps `resumes`, sends `RESUME_TEXT` with key `${gid}:${nid}:resume:${resumes}`. `main.ts` calls `service.resumeInterrupted()` before the API accepts requests. No working-tree diff touches this path; prior targeted run of `scripts/host-restart.test.ts`: 2 pass (carried with explicit note per plan). |
| 3 | The VM holds no tokens; host functions commit and push (never force, never `.substrate-*`), open the PR and sync PR fields through the substrate's Linear and Notion clients | ✓ VERIFIED (build_proxy) | `seed.ts seedFiles()` writes the substrate entry as `{ type: "http", url: SUBSTRATE_PROXY_URL }` with no headers; `seed.test.ts:416` asserts the bare URL and `:419` asserts no `Authorization` in `.claude.json`. Bearer grep finds no VM path. `options.ts loopbackPorts`: 7413 exempt on a:loopback only. |

**Score:** 3/3 truths verified (truth 1 carries a WARNING; truth 3 verified under build_proxy)

### Required Artifacts

| Artifact | Expected | Status | Details |
|---|---|---|---|
| `packages/host/src/substrate-proxy.ts` | Host MCP proxy, bearer attached host-side, VM header dropped, loopback-only bind | ✓ VERIFIED | 127.0.0.1:7413; `/mcp` only; `startSubstrateProxy` called from `main.ts` only when `substrate.bearer` resolves |
| `packages/host/src/seed.ts` | Seed with headerless substrate entry pointing at the proxy | ✓ VERIFIED | Bearer parameter removed; default URL is `SUBSTRATE_PROXY_URL` |
| `packages/host/src/options.ts` | Five-key session env; loopback port and network rules for the proxy | ✓ VERIFIED | `loopbackPorts`: proxy 7413 only on a:loopback |
| `packages/host/src/tasks.ts` | openTask, lease heartbeat, release, resume | ✓ VERIFIED (WARNING) | `mcpServers` uses `SUBSTRATE_PROXY_URL` on `s:mcp`; see W2 |
| `packages/host/src/main.ts` | Proxy started with the host bearer; closed on shutdown | ✓ VERIFIED | Upstream `${mcpBase}/mcp`; `substrateProxy?.close()` on SIGINT/SIGTERM; resume-before-listen preserved |
| `scripts/host-smoke.ts` | Smoke checks that the entry is at the proxy with no bearer | ✓ VERIFIED (not run) | Not executed this pass, per plan |
| `packages/host/src/hostfns.ts`, `sync.ts`, `substrate.ts` | Host functions and tracker writes stay host-side | ✓ VERIFIED (carried) | No working-tree diff |

### Key Link Verification

| From | To | Via | Status | Details |
|---|---|---|---|---|
| `seed.ts` substrate entry | `substrate-proxy.ts` | `SUBSTRATE_PROXY_URL` | ✓ WIRED | Same constant in `seed.ts`, `tasks.ts`, `scripts/host-smoke.ts` |
| `tasks.ts` session `mcpServers` | `substrate-proxy.ts` | `SUBSTRATE_PROXY_URL` on `s:mcp` | ✓ WIRED | |
| `main.ts` | `substrate-proxy.ts` | `startSubstrateProxy` with `substrate.bearer` | ✓ WIRED | Proxy off when no bearer resolves; VM substrate entry refused |
| `options.ts` `loopbackPorts` | VM egress | 7413 exempted on a:loopback only | ✓ WIRED on a:loopback | Not exempted on a:anthropic_key or a:hostfn_proxy |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|---|---|---|---|
| Entry is headerless and at the proxy; session env has no real key; proxy attaches bearer and drops the VM's | `bun test src/seed.test.ts src/options.test.ts src/substrate-proxy.test.ts --timeout 60000` (in `packages/host`) | 48 pass, 0 fail | ✓ PASS |

### Probe Execution

Not declared for this phase. Skipped.

### Requirements Coverage

LANEA-02, LANEA-03, LANEA-07 as cited by the prior record (meaning not re-read in `.planning/REQUIREMENTS.md` this pass). Criterion 3 (LANEA-07) satisfied under build_proxy; LANEA-02/03 covered by truths 1 and 2.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|---|---|---|---|---|
| `packages/host/src/main.ts` | 7-8 | Header comment describes pre-proxy key-copy behavior ("on route a:anthropic_key only ... SUBSTRATE_VM_ANTHROPIC_API_KEY as the session's model auth") | ⚠️ Warning | Stale: `sessionEnv` no longer carries the key |
| `infra/vps/substrate-host.service` | 33-35 | Comment says the key is copied into a VM on a:anthropic_key | ⚠️ Warning | Stale, same as above |
| `packages/host/src/tasks.ts` | ~863-872 | Catch after `store.save` calls `releaseOnce` (sets `released=true`) but never clears `turn_in_flight` / sets `exit_code` / records `last_error` | ⚠️ Warning | See W2 |

Debt-marker grep scope per prior record found none re-checked; unchanged files.

### Human Verification Required

See the frontmatter `human_verification` block: L1 (real VM run), L2 (production restart), L3/L4 (operator decisions), and P1 (host relay on 127.0.0.1:3001 holds the key; not provable from this repo). None were run — operator-gated by `docs/runbooks/lane-a-host.md`.

### Warnings and Consequences

**W1. VM graph calls depend on the host proxy (owner-acknowledged consequence).**
- Live route (`SUBSTRATE_HOST_ROUTE=a:loopback,...`): `seedFiles()` always writes the substrate entry into `/home/agentos/.claude.json`, and on a:loopback 7413 is exempt, so the VM reaches substrate MCP through the proxy with the host bearer attached.
- No host bearer → proxy off → entry refused (`main.ts` logs `substrate calls refused`); VM substrate calls fail.
- On a:anthropic_key and a:hostfn_proxy, 7413 is not exempt, so the same entry is dead there.
- Capability note unchanged: the proxy forwards every `/mcp` request without the `substrate:*` host-function allowlist. Bearer no longer sits in a file, but capability is unchanged from the pre-proxy bearer-in-VM posture. Seeded-entry gating on `route.s === "mcp"` remains an open owner question.

**W2. Criterion 1 latent record marker (improved since the prior report, still a WARNING).**
- Prior report: catch called `graphRelease` directly, leaving `turn_in_flight: true, released: false, exit_code: null` — restart-resumable after a caller-visible failure.
- Current code (`tasks.ts:869-872`): catch calls `releaseOnce`, which releases the transport claim AND sets `released = true` on the stored record. `interruptedTasks()` requires `!released`, so the failed task is no longer resume-selected: no replay. Strict improvement, confirmed by reading `releaseOnce` (624-636).
- Residual: the catch still never sets `turn_in_flight = false`, `exit_code = 1`, or `last_error`. The stored record keeps a stale in-flight marker (`turn_in_flight: true, exit_code: null, released: true`) — inconsistent with every other failure path (`startPrompt` catch at 904-908, resume pre-prompt catch at 985-989). Fix: in the `openTask` catch, `update` the record to `turn_in_flight = false, exit_code = 1, last_error` (or extend `releaseOnce` callers), plus a test throwing on the second `ensureModelRoute` asserting the stored record.
- Reachability unchanged: latent on live a:loopback (`ensureModelRoute` returns at once); reachable on a:hostfn_proxy.

**W3. Stale comments.** `main.ts` lines 7-8 and `infra/vps/substrate-host.service` lines 33-35 still describe the Anthropic key reaching a VM. Code says otherwise. Docs-only; not changed in this pass per plan scope.

### Gaps Summary

No FAILED truth and no missing or stub artifact. Status is `human_needed` because operator-gated live items (L1/L2/L3-L4/P1) remain unchecked — they require an owner-approved live window, never an agent run. Warnings W1-W3 do not block the code-level criteria. W2 should be fixed before the resume path is treated as closed.

---

_Verified: 2026-11-28_
_Verifier: Claude (gsd-verifier)_
_HEAD: cafc58e6_

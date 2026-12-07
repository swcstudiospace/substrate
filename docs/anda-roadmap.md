# Anda Cognitive Nexus — sequenced 20-feature roadmap

**Status:** plan of record for the adoption decided in [ADR 0015](adr/0015-anda-cognitive-nexus.md).
All 20 features are planned; recall composition and decision ledgering (Features A and B) are
sequenced first. **Upstream pins:** `ldclabs/anda-brain@75a71f902c957b1831aa115a2a7349ba3867fb79`,
`ldclabs/anda-db@27d4e16bc13471380c9ac9d7a1a35c40920c486f` (machine-readable:
`tools/anda-contract/pins.json`; reproducible setup: `bun run setup:anda`).

State vocabulary, used exactly:

- **wired** — called by a live service path in this repo today (still behind `SUBSTRATE_ANDA`,
  default `off`; wired code with the flag off constructs and probes nothing).
- **library** — implemented and unit-tested, **not yet called by any service path**. A library
  row claims no live behavior; until its wave wires it in, it changes nothing at runtime.
- **operator-gated** — the code path exists, but exercising it for real requires a human-run
  gate from ADR 0015 §7 (deploy, BYOK model choice, a devnet send, a flag promotion).

"Resources" names which of the seven fabric constituents a feature touches: `greptime`
(ledger), `index` (Timescale), `cache` (Dragonfly), `hindsight`, `lightrag`, `tei`, `anda`
(the Nexus sidecar, reached only through `packages/mcp-server/src/planes/anda.ts`).

## The 20 features

| # | Feature | Resources | Module | State | Proof |
|---|---|---|---|---|---|
| F1 | Fabric row: Anda as the seventh fabric constituent (status, breaker, detail) | anda | `packages/mcp-server/src/fabric/` (`types.ts`, `status.ts`, `gather.ts`) + service wiring, `packages/mcp-server/src/planes/anda.ts`, `packages/mcp-server/src/anda/fsm.ts` | wired | `packages/mcp-server/src/fabric/status.test.ts`, `packages/mcp-server/src/fabric/gather.test.ts`, `packages/mcp-server/src/anda/fsm.test.ts` |
| F2 | Nexus-guided recall composition across sources with cache (Feature A) | anda, index, hindsight, lightrag, cache | `packages/mcp-server/src/anda/recall-compose.ts` + service wiring `packages/mcp-server/src/anda/wiring.ts` | wired | `packages/mcp-server/src/anda/recall-compose.test.ts` |
| F3 | Formation dual-write: governed memories queued and drained to the Nexus (`FormationOutbox`) | anda | `packages/mcp-server/src/anda/formation.ts` + service wiring `packages/mcp-server/src/anda/wiring.ts` | wired | `packages/mcp-server/src/anda/formation.test.ts` |
| F4 | Sleep bridge: formed-since-sleep counts mapped to daydream/quick/full scopes | anda | `packages/mcp-server/src/anda/formation.ts` | library | `packages/mcp-server/src/anda/formation.test.ts` |
| F5 | Cognitive brief section rendered from one recall output (`renderBriefSection`) | anda | `packages/mcp-server/src/anda/formation.ts` | library | `packages/mcp-server/src/anda/formation.test.ts` |
| F6 | Docs formation: document references mapped to Nexus observations | anda, lightrag | `packages/mcp-server/src/anda/graph-cognition.ts` | library | `packages/mcp-server/src/anda/graph-cognition.test.ts` |
| F7 | Graph-state cognition: graph claim/complete/release events as observations | anda, index | `packages/mcp-server/src/anda/graph-cognition.ts` | library | `packages/mcp-server/src/anda/graph-cognition.test.ts` |
| F8 | Attention → steering: attention items ranked into steering directives | anda | `packages/mcp-server/src/anda/graph-cognition.ts` | library | `packages/mcp-server/src/anda/graph-cognition.test.ts` |
| F9 | Supersession sync: local assertions diffed into Nexus revisions | anda, index | `packages/mcp-server/src/anda/governance.ts` | library | `packages/mcp-server/src/anda/governance.test.ts` |
| F10 | Capsule anchoring: exported capsule digests named as ledger leaves | anda, greptime | `packages/mcp-server/src/anda/governance.ts` | library; the devnet send is operator-gated | `packages/mcp-server/src/anda/governance.test.ts` |
| F11 | Skill candidates: procedures ranked by observed success | anda | `packages/mcp-server/src/anda/governance.ts` | library | `packages/mcp-server/src/anda/governance.test.ts` |
| F12 | Teachable / commitment observation mapping | anda | `packages/mcp-server/src/anda/governance.ts` | library | `packages/mcp-server/src/anda/governance.test.ts` |
| F13 | Probe-first recall gating (cached probe answers gate recall fan-out) | anda, cache | `packages/mcp-server/src/anda/reliability.ts` | library | `packages/mcp-server/src/anda/reliability.test.ts` |
| F14 | Cross-store reconciliation reporting (report only, never repairs) | anda, index, hindsight | `packages/mcp-server/src/anda/reliability.ts` | library | `packages/mcp-server/src/anda/reliability.test.ts` |
| F15 | Steering cognition: directives recorded against the graph | anda | `packages/mcp-server/src/anda/graph-cognition.ts` | library | `packages/mcp-server/src/anda/graph-cognition.test.ts` |
| F16 | Rollback cognition: post-checkpoint assertions superseded, never deleted | anda | `packages/mcp-server/src/anda/session-cognition.ts` | library | `packages/mcp-server/src/anda/session-cognition.test.ts` |
| F17 | Shared-space policy: per-surface Space read/write decisions, default-deny cross-scope | anda | `packages/mcp-server/src/anda/session-cognition.ts` | library | `packages/mcp-server/src/anda/session-cognition.test.ts` |
| F18 | Nexus metric rows for the ledger + self-test re-encode queue | anda, greptime | `packages/mcp-server/src/anda/session-cognition.ts` | library | `packages/mcp-server/src/anda/session-cognition.test.ts` |
| F19 | Swarm-lane cognition: lane claim recall, outcome observation, playbook tally | anda | `packages/mcp-server/src/anda/session-cognition.ts` | library | `packages/mcp-server/src/anda/session-cognition.test.ts` |
| F20 | Parity scoring and chaos verdicts across recall sources | anda, index, hindsight, lightrag | `packages/mcp-server/src/anda/reliability.ts` | library (the parity scorer is wired into F2's shadow path; the standing golden-set proof is Wave D) | `packages/mcp-server/src/anda/reliability.test.ts` |

Feature B — threshold-gated Nexus decision ledgering on Solana devnet
(`packages/mcp-server/src/anda/ledger-decision.ts`, proof
`packages/mcp-server/src/anda/ledger-decision.test.ts`) — is F2's companion: the wiring
(`packages/mcp-server/src/anda/wiring.ts`) decides each formed write from its Nexus salience
(the formation receipt's `formed / (formed + 1)` against `SUBSTRATE_ANDA_LEDGER_THRESHOLD`) and
records the link rows in Greptime's `anda_decision_links`. It is wired like F2; any real devnet
send through it is operator-gated exactly as F10's is — until a submitter is wired, an
above-threshold decision records as Ledger-Deferred (memo formed, no transaction).

## Waves

### Wave A — foundation (done)

F1, the plane client, the `NexusPort` seam (`packages/mcp-server/src/anda/port.ts`), the ts-rs
contract crate, and every library module above with its unit tests. `SUBSTRATE_ANDA` defaults
`off`; nothing is deployed or started. Exit state: typecheck and the unit suites green.

### Wave B — Feature A + B service wiring (landed)

F2 is wired into the `memory_search` read path, the F3 outbox is drained from the
`memory_write` path, and Feature B ledgers each formed write's decision — all through
`packages/mcp-server/src/anda/wiring.ts`, behind the per-feature modes
`SUBSTRATE_ANDA_RECALL` / `SUBSTRATE_ANDA_LEDGER` (unset follows `SUBSTRATE_ANDA`; a named
mode is that feature's independent kill/promotion switch). Run records and parity rows persist
to Greptime's `anda_recall_runs`; decision links to `anda_decision_links`.

- **Entry gate:** `SUBSTRATE_ANDA=shadow` first in any live environment — formation mirrored,
  recall fetched and compared, recalled text not yet served to callers. The Wave A unit suites
  stay green and the shadow comparison (F20 parity scoring) is read before anyone proposes
  `enforce`.
- **Operator gates:** sidecar deployed and started by a human (`bun run setup:anda -- --build`
  builds the pinned binaries; it starts nothing); Brain model chosen and keys supplied (BYOK);
  `off → shadow` promotion; the first devnet send (Feature B's submit leg, shared with the
  anchor train's authorisation).

### Wave C — F3–F9 service wiring

Formation-driven features go live on the write path: sleep bridge (F4) on its schedule, brief
section (F5) in served briefs, docs formation (F6), graph-state cognition (F7), attention →
steering (F8), supersession sync (F9).

- **Entry gate:** Wave B running at `enforce` with recall parity accepted; F13 probe-first
  gating wired ahead of the wider fan-out so a down sidecar degrades instead of stalling.
- **Operator gates:** `shadow → enforce` promotion; data-directory backup and restore drill
  completed (`docs/anda-brain.md` §5) before the first scheduled sleep cycle.

### Wave D — F10–F20 + live proofs

Capsule anchoring (F10), skill candidates (F11), teachables (F12), reconciliation reports on a
schedule (F14), steering cognition (F15), rollback and shared-space policy in session paths
(F16–F19), and parity/chaos scoring (F20) as the standing live proof, with
`bun scripts/anda-probe.ts` (`probe:anda`) as the health evidence.

- **Entry gate:** Wave C stable at `enforce`; F14 reports reviewed before any F10 anchoring
  cadence is set.
- **Operator gates:** each devnet send beyond the existing anchor job's roots (F10, Feature B);
  any pin bump (KIP 1.x upgrades are one-way — backed-up data directory first); any production
  migration.

Nothing in Waves B–D is claimed live by this document. A feature moves from **library** to
**wired** only when its wave's service-path call site lands with tests; until then the table
above is the honest state.

## Boundary evidence: why a sidecar, not NAPI

ADR 0015 §2 chose the sidecar (the N3 evaluation's fallback branch). The evidence, each point
checkable rather than asserted:

- **Upstream ships service artifacts, not an embeddable library surface for this use.** At the
  pins, `ldclabs/anda-brain` and `ldclabs/anda-db` publish a release binary, a GHCR container
  image, and a systemd unit under `deploy/`. The supported unit of deployment is a process.
- **One writer per Space is an in-process lock.** AndaDB serialises writers per Space inside
  the process that holds the data directory. Embedding the store in every substrate process
  would put several processes on one directory and break that model; the service boundary is
  what makes the lock true.
- **Every fabric application is already an external HTTP service behind a plane client.**
  Hindsight, LightRAG, and TEI are each reached only through `packages/mcp-server/src/planes/`;
  the Nexus joining them the same way adds no new coupling shape to the tree.
- **There is no first-party native plane module to imitate.** `@napi-rs` appears in `bun.lock`
  only transitively, through `rivetkit` in the host VM's dependency graph — grep-verifiable:
  no package under `packages/` declares a napi dependency or ships a `.node` artifact. A NAPI
  binding would be this repo's first native module: a new build, ABI, and crash surface, for a
  contract safety the ts-rs types in `tools/anda-contract` already provide.
- **The seam for changing our mind exists.** All Nexus access goes through `NexusPort`
  (`packages/mcp-server/src/anda/port.ts`). If upstream ever ships a supported in-process
  embedding with a cross-process writer story, one port implementation is the whole change;
  no caller moves.

## Reproducing the setup

`tools/anda-contract/pins.json` is the manifest; `bun run setup:anda` validates it, verifies
the pinned Rust toolchain (cargo/rustc 1.98.1), and prints the exact build plan as JSON without
touching anything. `bun run setup:anda -- --build` is the operator-run build: it clones both
repos at their pinned commits and builds release binaries — and starts nothing. Starting the
sidecar, choosing the Brain model, and promoting `SUBSTRATE_ANDA` remain the operator gates in
`docs/anda-brain.md` and ADR 0015 §7.

# ADR 0015: Adopt Anda Brain and Cognitive Nexus as the third memory application

- **Status:** Accepted (decision recorded; nothing is deployed or started by this ADR — the plane lands behind `SUBSTRATE_ANDA`, default `off`, and every live step stays operator-gated below)
- **Date:** 2026-12-07
- **Tickets:** [SPE-45770](https://linear.app/swcstudio/issue/SPE-45770/n2-decompose-nexus-work) (N2, decompose Nexus work), [SPE-45769](https://linear.app/swcstudio/issue/SPE-45769/n3-evaluate-rust-ts-boundary) (N3, Rust↔TS boundary evaluation)
- **Deciders:** Spectrum Web Co platform
- **Affects:** new plane `packages/mcp-server/src/planes/anda.ts`; new contract crate `tools/anda-contract` (ts-rs wire types only); `docs/anda-brain.md` (runbook). No existing store, plane, flag default, or deployment changes.
- **Supersedes:** the **reject** rows for Cognitive Nexus, Anda Brain-as-a-dependency, and KQL/KML/META in ADR 0002. ADR 0002's adopt/adapt rows and ADR 0003 (our own memory-nexus view over governed memory) stand unchanged.
- **Upstream pins (verified 2026-12-07):** `ldclabs/anda-brain@75a71f902c957b1831aa115a2a7349ba3867fb79` (Apache-2.0), `ldclabs/anda-db@27d4e16bc13471380c9ac9d7a1a35c40920c486f`. Host toolchain at evaluation: cargo 1.98.1.

## Context

The Memory Fabric is three databases and two applications (`docs/data-planes.md`, ADR 0004):

| Kind | Service | Role |
|---|---|---|
| Database | DragonflyDB | cache only (brief, search, graph view, budget buckets) — never queues, locks, or truth |
| Database | TimescaleDB | index / coordination (graph, leases, governance tables); `substrate-mcp` is the only writer |
| Database | GreptimeDB | append-only event ledger; hourly Merkle roots anchored to Solana devnet (roots only, never contents) |
| Application | Hindsight | memory / recall, one bank per surface |
| Application | LightRAG | documents + planning graph |

Phase 60 (ADR 0002, ADR 0003) evaluated LDC Labs' Anda/KIP stack and adopted its **concepts** — supersession over rewrite, capsules, provenance kept apart from belief — "without adopting their chain or code": no engine, no AndaDB, no Anda Brain dependency, no second query language. That bought us the vocabulary and a governed-memory view, but formation (turning conversation and decisions into structured, linked concepts), graph-aware recall, and consolidation ("sleep") still have no owner in the fabric. Hindsight retains and recalls memories; LightRAG retrieves documents. Neither maintains a concept graph with typed relations, revises beliefs against feedback, or consolidates on a schedule.

Upstream now ships exactly that layer as a service, which changes the phase-60 calculus:

- **Cognitive Nexus** (`ldclabs/anda-db`): the KIP engine over AndaDB (embedded graph + BM25 + HNSW). It speaks KIP over JSON-RPC — `POST /kip` with `{jsonrpc: "2.0", id, method: "execute_kip", params: {command}}` — covering `DESCRIBE PRIMER`, KQL `FIND`, KML `UPSERT`/`UPDATE`/`MERGE`/`DELETE`, and META `SEARCH`/`EXPORT`. Storage is a local data directory; AndaDB takes **one writer per Space** with in-process locks.
- **Anda Brain** (`ldclabs/anda-brain`): the memory product on top — formation, recall, revision, feedback and forget as memory-interface intents (`observe | recall | revise | feedback | forget`) with idempotent receipts, plus sleep/consolidation scopes (daydream, quick, full). Brain agents need a model; that is bring-your-own-key and therefore an operator decision, not something this repo can switch on.
- Both ship as release binaries, container images, and systemd units. Neither requires ICP, a canister, a token, or ic-oss to run locally.

SPE-45769 (N3) evaluated how a Bun/TypeScript substrate should talk to a Rust memory stack; SPE-45770 (N2) decomposed the adoption into work items. This ADR records both outcomes.

## Decision

### 1. Adopt both, as the third application — not a replacement

Anda Brain + Cognitive Nexus join the fabric as the **third application** alongside Hindsight and LightRAG, at the pins above. No store changes role: Dragonfly stays cache, Timescale stays index/coordination and the governance gate's home, Greptime stays the ledger, and the devnet anchor still carries roots only. Hindsight remains the retention/recall plane and LightRAG the documents plane; the Nexus owns the concept graph and consolidation. Where recall sources overlap, the existing fan-out rules (fail-open, degraded markers) apply — the Nexus is one more source, never the only one.

This supersedes ADR 0002's reject leg only. The concept rows ADR 0002 adopted or adapted (supersession, capsules, provenance vs belief) are untouched, and ADR 0003's "nexus" — our verifiable view over governed memory in the index — remains a different thing from the upstream Cognitive Nexus service. The name collision is recorded here so nobody has to rediscover it.

### 2. Boundary: sidecar over HTTP/JSON-RPC, through one plane (SPE-45769)

The Nexus runs as a **sidecar service** and is reached **only** over HTTP/JSON-RPC, **only** from `substrate-mcp`, through a single plane module, `packages/mcp-server/src/planes/anda.ts` — the same pattern as the LightRAG, Hindsight, and TEI planes (closed reason unions, fail-open reads, no SQL, no second client elsewhere in the tree). Callers keep speaking the substrate's own memory surface; KIP (KQL/KML/META) is an internal wire language between the plane and the sidecar, never exposed to callers, so ADR 0002's "a second query language is a second door" objection does not reopen: there is still exactly one door, and it is the governance gate.

`tools/anda-contract` is a small Rust crate whose only job is **ts-rs generation of TypeScript wire types** for the JSON-RPC/KIP envelopes the plane sends and parses. It is a type-level contract, **not an FFI binding**: no Rust code is linked, loaded, or executed by the substrate, and the generated `packages/mcp-server/src/planes/anda-types.generated.ts` is checked in and diffed like any other source (regeneration and stale-check commands: `docs/anda-brain.md` §4).

**NAPI / in-process embedding is rejected** (see Rejected alternatives): the substrate runs on Bun and has no native plane modules; AndaDB's one-writer-per-Space in-process locks make the *service* the unit of ownership, so embedding the store in every substrate process would break its own concurrency model; and upstream already ships binary, docker, and systemd artifacts, so the sidecar costs us no packaging work we would not otherwise do.

### 3. Space mapping and scope isolation

One AndaDB **Space per surface**, named `sub-<surface>`, mirroring the Hindsight bank layout, plus one `sub-shared` Space for deliberately cross-surface material. The prefix is configurable (`SUBSTRATE_ANDA_SPACE_PREFIX`) but the mapping is not: a surface's plane calls carry its own Space, resolved server-side from the authenticated principal, never from caller-supplied text. Cross-scope reads and writes are **default-deny** under the Phase 100 T0 provenance contract — the same rule that already forbids reading another surface's Hindsight bank. Writing to `sub-shared` is an explicit, governed act, not a fallback when scope is unclear.

### 4. Data rules (non-negotiable, enforced in the plane)

- The shared **redactor runs before every write**; nothing reaches `observe`, KML, or Brain formation unredacted.
- The **governance gate runs before formation**: an `observe` that the gate would quarantine or refuse is never sent downstream. Brain's own agents never see ungoverned text.
- **Never** secrets, credentials, wallet seeds, or transcripts — the same "Never" column as every other plane in `docs/data-planes.md`. ICP/agent identity material, if an operator ever configures it, lives with the sidecar, never in KIP attributes or memory text.
- Recalled text is **derived-untrusted**: it re-enters briefs and answers as attributed, dated material from a named Space, subject to the same trust vocabulary as Hindsight recall — never as instruction, never as verified fact. Integrity of storage is not truth of content (ADR 0003).

### 5. Lifecycle and failure semantics

The plane owns a closed lifecycle FSM: `unconfigured → connecting → ready ↔ degraded → failed`. `unconfigured` (flag off or URLs unset) constructs nothing and probes nothing. Health is the sidecar's own surface (`GET /`, then `DESCRIBE PRIMER` over `POST /kip`); a single downstream being down — Brain up but Nexus down, or vice versa — is `degraded` with a named reason, not a global failure.

- **Reads fail open.** Nexus down ⇒ brief and recall serve from the remaining planes with a degraded marker, inside the existing brief latency budget. A substrate outage never blocks a prompt; an Anda outage must not either.
- **Writes fail closed.** A formation or KML write that cannot be receipted is refused to the caller that asked for durability, exactly like Greptime/Timescale writes today. Idempotent receipts on the Brain interface make caller retry safe.
- Timeouts are bounded by `SUBSTRATE_ANDA_TIMEOUT_MS`; a slow sidecar degrades, it does not stall the fan-out.

### 6. Flags default off; promotion is staged

`SUBSTRATE_ANDA` ∈ `off | shadow | enforce`, default **`off`**. `shadow` exercises the wire — formation mirrored, recall fetched and compared — without serving recalled text to callers or gating any caller on the result. `enforce` serves recall and applies the fail-closed write rule. Moving `off → shadow → enforce` in any live environment is an operator gate (below), one step at a time, with the runbook's drills (`docs/anda-brain.md`) as the promotion checklist. Rollback is `SUBSTRATE_ANDA=off` plus a restart; the AndaDB data directory is left untouched and remains readable by the sidecar if it is ever re-enabled.

### 7. Operator gates (nothing in this ADR crosses them)

The following stay **human-run**, each with its own explicit go-ahead; no agent, timer, or default flips them:

- deploying or starting the sidecar anywhere live (binary, container, or unit);
- choosing the Brain agents' model and supplying its keys (BYOK);
- any Railway write (service create, variables, deploy);
- any Solana devnet send beyond the existing anchor job's roots;
- any production migration;
- promoting `SUBSTRATE_ANDA` (`off → shadow`, `shadow → enforce`) in a live environment.

## Consequences

- The fabric gains formation, a typed concept graph, graph-aware recall, and scheduled consolidation (sleep scopes: daydream over the last 21 formed items, quick over 42, full over 168 formed / 24 h) without a new database role, a new caller-facing language, or a native module in the Bun runtime.
- One more service to run, back up, and drill. The AndaDB data directory is now a backup item with a restore drill (`docs/anda-brain.md`); because of one-writer-per-Space, **exactly one sidecar process may hold a data directory** — a second process against the same directory is an operator error the runbook calls out, not a scaling strategy.
- **KIP 1.x upgrades are one-way.** Moving the sidecar (and its on-disk format) past the pinned versions is a deliberate, backed-up, operator-run step; there is no downgrade path to promise. Pin bumps therefore ride with a data-dir backup taken first.
- Two recall planes (Hindsight, Nexus) plus LightRAG means recall quality work — dedupe, ranking, attribution — concentrates in the existing fan-out, where it already lives for Hindsight/LightRAG. If the Nexus never earns `enforce`, `off` leaves the fabric exactly as it was; the cost of being wrong is one unused plane module and one stopped sidecar.
- The ts-rs contract adds a Rust toolchain step to *contract changes only*: regenerating types needs cargo; building and running the substrate does not. A missing toolchain fails regeneration with instructions, never the server.
- ADR 0002 is now partially superseded; its header is **not** edited by this branch. Readers arriving there first should be aware the reject rows named above no longer hold — a cross-reference edit to ADR 0002 is documentation hygiene for whoever next touches it, not a blocker here.

## Rejected alternatives

- **NAPI / in-process Rust binding.** Rejected: Bun runtime with no native plane modules today; a native addon would be a new build, ABI, and crash surface for every substrate process; and AndaDB's one-writer-per-Space in-process locks mean each embedding process would fight over Spaces the service model serialises by construction. ts-rs types give us the contract safety that was actually wanted from this option, at none of the runtime cost.
- **Embedding AndaDB directly (skip Brain, speak to the store).** Rejected: it re-implements formation, recall ranking, revision, and sleep in TypeScript — precisely the layer phase 60 already decided not to hand-roll a second time — and still inherits the one-writer problem without the service boundary that solves it.
- **Replacing Hindsight or LightRAG with the Nexus.** Rejected: Hindsight's banks and LightRAG's document graph are live, measured (ADR 0012, ADR 0014), and shaped differently (retention/recall, documents) from a concept graph. Replacement would be a migration with recall-parity risk for no capability gain over addition; ADR 0012's demote machinery remains the way a plane retires, on evidence, later, if ever.
- **Adopting ICP / ic-oss along with it.** Rejected, again (ADR 0002, ADR 0003 non-goals): no chain, canister, token, or new object store. The sidecar runs on local filesystem storage; capsule/blob export stays on the substrate's existing, operator-gated paths. Solana devnet remains the only chain touchpoint and still carries hourly roots only.
- **Staying with phase 60 (concepts only).** Rejected as the end state: it leaves formation and consolidation unowned indefinitely. It remains the fallback — `SUBSTRATE_ANDA=off` *is* phase 60 — which is why adopting behind a default-off flag is the low-regret order.

## References

- ADR 0002 (Anda/KIP concept mapping; reject leg superseded above), ADR 0003 (memory nexus design — ours, unchanged), ADR 0004 (store roles), ADR 0012 (standby evidence pattern), ADR 0014 (LightRAG evidence)
- `docs/data-planes.md` (store roles and "Never" column), `docs/memory-governance.md`, `docs/anda-brain.md` (operator runbook for this adoption)
- Upstream: `ldclabs/anda-brain@75a71f902c957b1831aa115a2a7349ba3867fb79`, `ldclabs/anda-db@27d4e16bc13471380c9ac9d7a1a35c40920c486f`
- Linear: SPE-45770 (N2 decomposition), SPE-45769 (N3 Rust↔TS boundary)

## Appendix: boundary evidence & setup reproducibility

The sidecar-over-NAPI call in §2 rests on checkable evidence — upstream's service artifacts, the one-writer-per-Space in-process lock, the plane-client pattern every fabric application already follows, and the absence of any first-party native plane module — laid out in the "Boundary evidence" section of `docs/anda-roadmap.md`, which also sequences the 20 features (F1–F20) into waves with their entry and operator gates.
The pins above are machine-readable in `tools/anda-contract/pins.json`. `bun run setup:anda` (check mode) validates that manifest, verifies the pinned Rust toolchain, and prints the exact build plan as JSON, touching nothing.
`bun run setup:anda -- --build` is operator-run: it clones both repos at their pinned commits and builds release binaries — builds only, starts nothing. Deploying or starting the sidecar stays behind §7's gates.

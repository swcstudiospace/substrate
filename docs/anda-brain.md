# Anda Brain + Cognitive Nexus — operator runbook

**Decision:** ADR 0015 (`docs/adr/0015-anda-cognitive-nexus.md`). **Tickets:** SPE-45770, SPE-45769.
**Upstream pins (verified 2026-12-07):** `ldclabs/anda-brain@75a71f902c957b1831aa115a2a7349ba3867fb79` (Apache-2.0), `ldclabs/anda-db@27d4e16bc13471380c9ac9d7a1a35c40920c486f`. Contract toolchain: cargo 1.98.1.

> **Nothing in this document deploys anything.** Every step that installs, starts, stops, configures, writes environment, promotes a flag, backs up, or restores is **operator-run**, and is marked as such. The only agent-safe steps are the read-only health probes in §3 against an already-running sidecar, and the bindings regeneration in §4 inside a checkout. Reading this file changes no service, flag, or data.

The substrate reaches the sidecar only through `substrate-mcp` (`packages/mcp-server/src/planes/anda.ts`), over HTTP/JSON-RPC. There is no native module, no FFI, and no second client. Reach below is placeholder, not a machine name:

| Piece | What it is | Placeholder reach |
|---|---|---|
| Cognitive Nexus | KIP engine over AndaDB (graph + BM25 + HNSW); the store | `http://<anda-forwarder>:<nexus-port>` |
| Anda Brain | formation / recall / revise / feedback / forget + sleep, on top of the Nexus | `http://<anda-forwarder>:<brain-port>` |
| `substrate-mcp` plane | the only caller; redactor + governance gate run here before any write | in-process |

Spaces: one per surface, `sub-<surface>` (mirroring Hindsight banks), plus `sub-shared`. Cross-scope access is default-deny (Phase 100 T0 provenance contract); the plane resolves the Space from the authenticated principal, never from caller text.

## 1. Setup (operator-run)

Pick **one** install route. All three must land on the pinned commits above; record which route and artifact digest you used in the change log for the service.

1. **Release binary** — download the upstream release artifact matching the pin, verify its published checksum, install it where your service manager expects it.
2. **Container** — `ghcr.io/ldclabs/anda_brain_amd64`, pinned by digest (not a floating tag) at deploy time.
3. **From pinned source** — in a checkout of `ldclabs/anda-brain` at `75a71f902c957b1831aa115a2a7349ba3867fb79` (with `ldclabs/anda-db` at `27d4e16bc13471380c9ac9d7a1a35c40920c486f` as its dependency pin resolves):

```bash
cargo build -p anda_brain --release --features mcp,wiki
```

Build from the pinned checkout; do not `cargo install` an unpinned crate and call it this version.

**Storage.** AndaDB keeps everything in one local filesystem data directory, `<anda-data-dir>`, chosen by the operator at first start. Put it on durable disk, owned by the service account, and add it to the backup inventory (§5) **before** first formation. No ICP, ic-oss, or object-store configuration is used or wanted (ADR 0015 rejected alternatives).

> ⚠ **One writer per Space.** AndaDB locks are in-process: exactly **one** sidecar process may open a given `<anda-data-dir>`. Never start a second Brain/Nexus process against the same directory "just to check something" — stop the writer first, or copy the directory and open the copy (§5 restore drill does exactly this).

> ⚠ **KIP 1.x upgrades are one-way.** A newer sidecar may migrate the on-disk format forward with no downgrade path. Treat every pin bump as: stop writer → back up `<anda-data-dir>` (§5) → upgrade → probe (§3) → only then re-enable. Never upgrade a data directory you have not just backed up.

**Brain model (BYOK, operator-run).** Brain's formation/sleep agents need a model and its keys, configured on the **sidecar** side by the operator. The substrate never receives, stores, or logs those keys, and they never appear in memory text or KIP attributes. Choosing the model and supplying keys is an operator gate (ADR 0015 §7); until it is done, expect the Nexus probes to pass and Brain formation to be the degraded leg.

**Starting it** (binary, container, or the upstream systemd units) is operator-run and is **not** part of landing the substrate plane: with `SUBSTRATE_ANDA=off` (the default) the substrate constructs nothing and probes nothing, whether or not a sidecar exists.

## 2. Substrate environment (names only)

Set by the operator in the service environment; **values are never committed, documented, or logged**. This repo records names and purpose only.

| Name | Purpose |
|---|---|
| `ANDA_NEXUS_URL` | Base URL the plane uses for Cognitive Nexus (`/kip`) calls |
| `ANDA_BRAIN_URL` | Base URL the plane uses for Anda Brain memory-interface calls |
| `ANDA_API_KEY` | Credential the plane presents to the sidecar; operator-supplied, rotatable, never printed |
| `SUBSTRATE_ANDA` | Master flag: `off` (default) \| `shadow` \| `enforce` — see ADR 0015 §6; promotion is operator-gated |
| `SUBSTRATE_ANDA_RECALL` | Feature A (F2) mode: unset follows `SUBSTRATE_ANDA`; a named mode wins for recall composition alone — the feature's independent kill/promotion switch |
| `SUBSTRATE_ANDA_LEDGER` | Feature B mode: unset follows `SUBSTRATE_ANDA`; a named mode wins for decision ledgering alone. The devnet send itself stays operator-gated — until a submitter is wired, above-threshold decisions record as Ledger-Deferred |
| `SUBSTRATE_ANDA_LEDGER_THRESHOLD` | Feature B's salience threshold, 0..1 (default 0.5): a formed write scoring at or above it is ledgered |
| `SUBSTRATE_ANDA_TIMEOUT_MS` | Optional per-call timeout bound for plane calls; leave unset unless tuning |
| `SUBSTRATE_ANDA_SPACE_PREFIX` | Optional override for the `sub-` Space prefix; leave unset for the standard mapping |

With `SUBSTRATE_ANDA=off`, or the URLs unset, the plane is `unconfigured`: no client, no probes, no caller-visible change. `shadow` mirrors formation and fetches recall for comparison without serving it; `enforce` serves recall and fails writes closed. Lifecycle: `unconfigured → connecting → ready ↔ degraded → failed`.

## 3. Health probes (read-only)

Against an already-running sidecar. Placeholders only; the key is referenced by name from your shell environment, never pasted into a command that lands in history or logs — prefer your secret manager's run-wrapper if you have one.

```bash
# Liveness — expect HTTP 200 with the service's own status body
curl -sS "http://<anda-forwarder>:<nexus-port>/"

# KIP round-trip — DESCRIBE PRIMER returns the engine's self-description
curl -sS -X POST "http://<anda-forwarder>:<nexus-port>/kip" \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $ANDA_API_KEY" \
  -d '{"jsonrpc":"2.0","id":1,"method":"execute_kip","params":{"command":"DESCRIBE PRIMER"}}'
```

Reading the result:

- `GET /` fails ⇒ the process is down or unreachable; the plane reports `degraded`/`failed` with a connection reason. This is a sidecar problem, not a substrate problem.
- `GET /` ok but `/kip` errors ⇒ process up, engine unhappy (auth, Space, or store). Check the sidecar's own logs; do not restart the substrate at it.
- Both ok but Brain calls fail ⇒ single-downstream `degraded` (§6): usually the BYOK model leg (§1) still unconfigured.

The substrate-side view is the plane's health in `/healthz`, same as every other plane: `ready`, or `degraded`/`failed` with a closed reason. Brief and recall keep serving from Hindsight/LightRAG regardless (§6).

## 4. Contract bindings — regeneration and stale check (checkout-only)

`tools/anda-contract` (crate package `anda-contract`) generates **TypeScript wire types only** via ts-rs — it is not an FFI binding and nothing Rust is linked into the substrate. Toolchain is pinned to cargo 1.98.1 by `tools/anda-contract/rust-toolchain.toml`; ts-rs is pinned in the checked-in `Cargo.lock`.

Regenerate after any change to the contract crate's types, from the worktree root:

```bash
cargo test --manifest-path tools/anda-contract/Cargo.toml export_bindings
```

Output: `packages/mcp-server/src/planes/anda-types.generated.ts` (checked in; never hand-edit it).

Stale check — regenerate, then require a clean diff:

```bash
cargo test --manifest-path tools/anda-contract/Cargo.toml export_bindings
git diff --exit-code -- packages/mcp-server/src/planes/anda-types.generated.ts
```

A non-zero diff means the committed types were stale (or the crate changed): commit the regenerated file together with the crate change that caused it. **Missing toolchain:** if `cargo` is absent or the pinned toolchain cannot be fetched, regeneration fails before touching the generated file — that is the intended failure. Install Rust via `rustup` (the `rust-toolchain.toml` pin selects 1.98.1), then re-run. The substrate build and server do not need cargo; only contract changes do.

## 5. Backup and restore drill (operator-run)

The backup unit is the whole `<anda-data-dir>`. There is no supported hot-copy: the writer must be stopped so the copy is a consistent, closed store.

**Backup:**

1. Stop the writer (operator-run): your service manager's stop for the Brain/Nexus units, e.g. `systemctl stop <anda-brain-unit> <anda-nexus-unit>`. Confirm the process is gone before copying — a live writer is the §1 one-writer violation.
2. Copy the directory to dated backup storage, preserving ownership and permissions, e.g. `cp -a <anda-data-dir> <backup-root>/anda-data-<YYYYMMDD-HHMMSS>` (or your filesystem snapshot equivalent, taken while stopped).
3. Restart the writer (operator-run) and re-probe (§3). Record: timestamp, pin versions in service, backup path, size.

**Restore drill** (to scratch — never over the live directory as a first resort):

1. Copy the backup to a scratch location: `cp -a <backup-root>/anda-data-<stamp> <scratch-dir>/anda-data-restore`.
2. Start a throwaway sidecar instance pointed at the scratch copy, on scratch ports, **not** the live `<anda-data-dir>` and not the live reach (operator-run; the one-writer rule is per directory, so scratch and live may coexist only because they are different directories — when in doubt, drill while live is stopped).
3. Probe the scratch instance: `GET /`, then `POST /kip` with `DESCRIBE PRIMER` (§3 shapes, scratch placeholders). Expect the primer to answer and the Spaces from backup time to be visible.
4. Spot-check one known concept with a read-only META `SEARCH` for a string you know was formed before the backup.
5. Stop the scratch instance and delete the scratch copy. Record drill date and result next to the backup entry.

A backup that has never passed step 3 is a hope, not a backup. Drill after every pin bump and on the same cadence as the other planes' drills.

## 6. Failure drills

Each drill is operator-run against a live or staging sidecar; expected substrate behaviour is the pass criterion. Nothing here requires touching production data.

| Drill | Do this | Pass looks like |
|---|---|---|
| Nexus down | Stop the Nexus leg (or point a staging plane at a dead placeholder port) | Fabric degrades, does not fail: `/healthz` shows the Anda plane `degraded`/`failed` with a connection reason, other planes `ok`; brief and recall still answer from Hindsight/LightRAG inside their latency budgets (**reads fail open**); formation/KML writes are refused to the caller (**writes fail closed**), never silently dropped |
| Single downstream down | Leave Nexus up, take Brain down (or leave its BYOK model unconfigured) | Plane is `degraded` with the Brain leg named, not a global failure; KIP-level reads that don't need Brain still work; brief/recall unaffected beyond the degraded marker |
| Slow sidecar | Throttle or pause the sidecar briefly | Plane calls bound by `SUBSTRATE_ANDA_TIMEOUT_MS`; brief fan-out does not stall waiting on Anda |
| Missing Rust toolchain | On a machine without cargo, run the §4 regeneration | Fails immediately with the toolchain missing; generated file untouched; substrate build/run unaffected. Fix is install `rustup` (pin selects 1.98.1) and re-run — on the machine doing contract work, never as a server prerequisite |

If a drill fails — a read blocks, a write is silently dropped, another plane flips `ok:false` — stop, roll back (§7), and treat it as a plane bug to fix in the repo, not something to tune around on the host.

## 7. Rollback (operator-run)

1. Set `SUBSTRATE_ANDA=off` in the substrate service environment.
2. Restart `substrate-mcp`.

That is the whole rollback. The plane returns to `unconfigured`, constructs nothing, and the fabric behaves exactly as it did before adoption (this is the phase-60 posture). The AndaDB `<anda-data-dir>` is **left untouched** — do not delete or "clean" it as part of rollback; stopping the sidecar process itself is a separate, optional operator decision. Re-enabling later is the same flag in reverse (`off → shadow` first, §3 probes, then `enforce`), against the same data directory, subject to the §5 backup-first rule if versions changed in between.

## What this runbook deliberately refuses

- No deploy, start, stop, Railway write, devnet send, production migration, or flag promotion is performed or authorised by this document; each is an operator gate (ADR 0015 §7).
- No secret value, hostname, token, or key appears here — env **names** and placeholders only, as everywhere in `docs/`.
- No secrets, wallet seeds, credentials, or transcripts ever enter a Space: the shared redactor and the governance gate run in the plane before every write and before formation (ADR 0015 §4). Recalled text is derived-untrusted and is served attributed, never as instruction.
- No second writer against a live `<anda-data-dir>`, ever (§1).

## References

- ADR 0015 (decision, boundary, gates), ADR 0002 / ADR 0003 (phase-60 concepts this builds on), ADR 0004 (store roles)
- `docs/data-planes.md` (where this application sits), `docs/memory-governance.md` (the gate every write passes)
- Upstream: `ldclabs/anda-brain@75a71f902c957b1831aa115a2a7349ba3867fb79`, `ldclabs/anda-db@27d4e16bc13471380c9ac9d7a1a35c40920c486f`

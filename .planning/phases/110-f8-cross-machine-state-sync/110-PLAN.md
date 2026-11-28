# Phase 110: F8 cross-machine state sync — Plan

**Context:** 110-CONTEXT.md (F8). Implements the Wave 9 F8 deferral: state snapshots replicate across linked machines over the link layer. Pairwise links only; multi-primary mesh stays out of scope.
**Strategy:** Tracer-first — Task 1 lands the push → pull round-trip over a linked peer end-to-end; Tasks 2–3 harden it (deterministic conflicts, offline outbox + replay). Outbound-only transport; no sockets opened here.

## Task 1 — Tracer slice: snapshot push/pull over a linked peer

**Files:**
- NEW `tools/substrate-link/sync.sh` — `push --peer NAME --snapshot FILE --version N` / `pull --peer NAME` / `--self-test`. Follows `link.sh` store conventions: same `$SUBSTRATE_LINK_DIR` root, `flock` + `jq → tmp → mv` atomic writes, `SUBSTRATE_LINK_NOW` override for deterministic tests. Push fails closed unless the peer row is `linked` (unlinked → exit 2 `CONFLICT`, revoked → exit 3 `REVOKED`, unknown → exit 5 `NOT_FOUND`); revocation deny-list (`revocations.json` via `revoke.sh`) is checked on BOTH push and pull, so a revoked peer can neither send nor receive. Same-version push dedupes (byte-identical snapshot for the same version = no-op success, no duplicate store row). Payload contract is the `SessionRegistrySnapshot` shape from `packages/mcp-server/src/session-registry.ts` (opaque JSON here — `sync.sh` takes a snapshot FILE, never imports TS); transport is an injected drop (fixture dir / caller-provided outbound channel in production), so `sync.sh` itself opens no sockets, mirroring `link.sh` "never touches the network".
- EDIT `tools/substrate-link/SPEC.md` — append sync section: push/pull interface, exit codes (reuse 0/2/3/5 + expired-code path), snapshot versioning rule, deny-list-both-ends rule, outbound-only statement.
- NEW `tools/substrate-link/sync.test.sh` (or `--self-test` cases inside `sync.sh` if that stays the established pattern) — fake-only: temp-dir stores, `SUBSTRATE_LINK_NOW` fixed clock, fixture snapshot files, no network.

**Done when:** a fake push of version N from machine A → pull on machine B yields the identical snapshot, a re-push of the same version is a dedupe no-op, and push/pull against a revoked peer both fail exit 3.

## Task 2 — Deterministic conflicts: LWW + lineage note + visible record

**Files:**
- EDIT `tools/substrate-link/sync.sh` (from Task 1) — divergent-version rule: pull of a version that forks local history resolves last-writer-wins by `(version, timestamp, machine-id)` ordering with a deterministic tiebreak (machine-id lexical, no randomness); the losing snapshot is NOT dropped silently — append a conflict record `{peer, local_version, remote_version, winner, lineage_note, at}` to a `conflicts.json` array in the store root (same atomic-write pattern) and surface it in output (`CONFLICT_RESOLVED winner=…` line). Never silent overwrite: every LWW decision leaves exactly one conflict row.
- EDIT `tools/substrate-link/sync.sh` `status`/`list` surface (or a `sync.sh conflicts --peer NAME` reader) — human-visible conflict history per peer, machine-readable (`--json`).
- EDIT sync tests (Task 1 file) — add: forked versions converge deterministically (run twice → same winner); loser preserved as a conflict row with lineage note; tie (same version, different bytes — must not happen via dedupe, but if forced in) resolves by machine-id tiebreak and still records.

**Done when:** two forked snapshots converge to the same winner on repeat runs, and each resolution leaves one inspectable conflict record — zero silent overwrites.

## Task 3 — Offline outbox: durable per-peer queue + ordered replay + disconnected mode

**Files:**
- NEW `tools/substrate-link/outbox.sh` — per-peer durable outbox modeled on `tools/substrate-sync/queue.sh` (dedupe on `(peer, version)`, `flock` + atomic `jq → tmp → mv`, corrupt-file backup to `<file>.corrupt.<ts>.bak`, exponential backoff via `next_retry_at`, payloads carry snapshot content only — never codes, keys, or PII). CLI mirrors the queue pattern: `enqueue --peer NAME --snapshot FILE --version N` / `due` / `ack` / `fail` / `list --peer NAME`. Reuse, do not re-derive: same entry shape conventions, same `SUBSTRATE_LINK_NOW` deterministic clock.
- EDIT `tools/substrate-link/sync.sh` — push against an unreachable peer (transport drop unavailable) enqueues to the outbox instead of failing; `replay --peer NAME` drains due entries in version order on reconnect (reuses the Task 1 push path per entry, so link/revocation/dedupe checks apply unchanged); `status --peer NAME` reports `disconnected` explicitly with pending-outbox count when the peer is unreachable.
- EDIT sync tests — add: offline push enqueues (exit 0 `queued`, store unchanged); replay after reconnect delivers in version order with dedupe intact; `status` shows disconnected + count; retry budget exhausted → entry held (never silently dropped).

**Done when:** a simulated outage leaves pushes `queued` (never lost, never applied), replay drains them in order, and disconnected state is explicit in status output.

## Verification harness (fake-only, no gates/formatters here)

- `tools/substrate-link/sync.sh --self-test` — the ONLY required harness. Temp-dir stores, fixed `SUBSTRATE_LINK_NOW` clock, fixture snapshot JSON, fixture transport drop; no network, no sockets, no host PII (self-test asserts the no-PII scan per `link.sh` precedent).
- Out of scope for this phase: live two-machine drill proof (recorded evidence follows the established pattern post-merge, not in this plan's harness); `shellcheck` / `tsc` / lint / gates run by the main agent at merge time, not by implementers.

## SUMMARY spec (110-SUMMARY.md)

Must record: push/pull interface (flags, exit codes, version argument); payload contract (opaque `SessionRegistrySnapshot` file, schema owner `session-registry.ts`); link-gating rule (linked-only, both-ends revocation check, exit codes); dedupe rule (same version + identical bytes = no-op); conflict rule (LWW ordering fields, machine-id tiebreak, `conflicts.json` row shape with lineage note, reader command); outbox semantics (per-peer queue, dedupe key, backoff shape, ordered replay, disconnected status line); fake-harness command + result; explicit non-goal restated (pairwise links only, no multi-primary mesh; outbound-only, no sockets in these scripts).

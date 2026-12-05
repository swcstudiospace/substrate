# Token inventory (T9)

Registry of every bearer token and held credential the fabric issues or
holds — surface, collector, projector and gateway — by class, scope,
holder, location and age. Code: `packages/mcp-server/src/token-inventory.ts`
(with `token-inventory.test.ts` as the acceptance suite). This page is the
human view of that registry; `TOKEN_INVENTORY_JSON` in the module is the
machine-readable one, kept in the repo so CI diffs it like any other
checked-in JSON.

## PD-4 discipline

The inventory records **names and paths only, never values**. An entry has
no field that could carry a token value, and `TOKEN_INVENTORY_JSON` —
presence, not secrets — is proved by test ("the JSON form audits presence,
never values"). Reviews, logs and this doc never print a Surrogate line;
they reference tokens by name or path.

## What is registered

| Class | What | Holder (reader) |
|---|---|---|
| `surface` | One `SUBSTRATE_TOKEN_<SURFACE>` per `SURFACES` entry (43, derived from the vocabulary — see lockstep below) | `mcp-server/config.ts` |
| `gateway` | `SUBSTRATE_OPERATOR_TOKENS`, `SUBSTRATE_MEMORY_REVIEW_TOKENS`, `SUBSTRATE_HANDOFF_KEY`, `SUBSTRATE_HANDOFF_KEY_PREV`, `SUBSTRATE_TOKEN`, `SUBSTRATE_REPO_CREDENTIAL`, plus third-party keys the fabric holds (`LINEAR_API_KEY`, `NOTION_API_KEY`) | `mcp-server/config.ts`, `cli/token.ts, host/substrate.ts`, `mcp-server/repo-executor.ts`, `host/sync.ts` |
| `collector` | `SUBSTRATE_TOKEN_FILE`, `SUBSTRATE_TOKENS_DIR` (default `/etc/substrate/tokens`) | `cli/token.ts, host/substrate.ts` |
| `projector` | `SUBSTRATE_MUSE_TOKEN_FILE` (default `/etc/substrate/substrate-collector-muse.env`) | `projector/muse.ts` |

Each row carries `scope`, `holder`, `location` (the env var name or file
path where the value lives) and `issuedAtMs` (`null` until the first
recorded rotation). Out of scope by design: ledger/host URLs, and every
harness/test key (`EVAL_*`, rehearsal tokens) — the production inventory
must not bless them.

## Lockstep with the closed vocabulary

Surface rows are **derived from `SURFACES`** (`packages/mcp-server/src/types.ts`),
the same way the flag family `SUBSTRATE_TOKEN_<SURFACE>` derives
`TOKEN_NAMES` in `flag-registry.ts`. Admitting a surface means editing the
vocabulary — reviewed, and named by `check:phase-close`
(`scripts/phase-close-check.ts`) and the lock in `vocabulary-lock.test.ts` —
and its token row arrives in the same diff. `tokenForSurface(surface)`
refuses with a typed `UnadmittedSurfaceError` for any surface not in
`SURFACES`, so the auth estate cannot gain a surface the vocabulary has
not admitted.

## Completeness (CI and the nightly canary)

`inventoryCompleteness(registered, runningConfigs)` fails when a token in
force is unregistered: names in `runningConfigs` (an env-like record's
keys with non-empty values, or a list of names — names only, never values)
are matched against every row's name and location, and any miss is
reported sorted in `unregistered`. `assertInventoryComplete` throws
`UnregisteredTokensError` with those names for gates that prefer a throw.
The test "a token in force but unregistered fails the completeness
check" covers the failure; the passing case is pinned alongside it.

## Rotation as code

`planRotation(tokenClass)` emits `issue-new` → `dual-accept` →
`revoke-old` with one window: `windowStartMs = nowMs`,
`windowEndMs = nowMs + dualAcceptWindowMs` (default 24 h). The new token
is issued, both refs are accepted across the window, then the old is
revoked. `isTokenAccepted` / `acceptedRefs` / `hasAuthGap` model the
accept set (start inclusive, end exclusive), and the drill test
("no auth gap at any sampled instant") samples before, inside, and after
the window: inside, new and old are both accepted; at or after the end,
the old is refused; at every sampled instant at least one ref stands.

Rotations are audited as events; this module only **shapes** them, it
never writes audit code:

- Audit: `rotationAuditInput` builds an `AuditRecordInput` —
  `surface: "substrate"`, `tool: "token_rotate"`, `decision: "allowed"`,
  `mode: "fail-closed"`, `transport: "internal"`, `reason` naming the
  step and class, `args` with class, step, window bounds, registry
  version and reason (keys only; the audit package digests them).
  The audit package records them (`@substrate/audit`).
- Ledger: `rotationNotePayload` builds the `note` payload —
  `{ action: "token.rotate", token_class, step, window_start_ms,
  window_end_ms, registry_version }` — mirroring `anchor.signer.rotate`
  in `event-sources.ts` (names and times only, never key material).

## Age and freshness

`tokenAgeDays` reports whole days since `issuedAtMs`, or `null` when no
rotation has recorded the issue time yet. `staleTokens` lists entries
with unknown age or age over the caller's `maxAgeDays`; unknown age
fails until a rotation records it. The nightly canary runs completeness
plus this freshness list.

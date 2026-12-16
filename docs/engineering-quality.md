# Engineering quality bar

This file states the rules every new change follows, and what enforces each rule. A rule marked **enforced** fails the build when broken. A rule marked **review** is checked by a reviewer, and the phase 118 review (`.planning/phases/118-quality-baseline/REVIEW.md`) lists the existing exceptions.

## Rules

| Rule | Enforcement |
|---|---|
| No `any` in new code. | **Enforced**: Biome `suspicious/noExplicitAny` is an error (`biome.json`). |
| No non-null assertion (`!`). | **Enforced**: Biome `style/noNonNullAssertion` is an error. |
| Type-only imports use `import type`. | **Enforced**: Biome `style/useImportType` is an error. |
| No unused imports, variables, or parameters. | **Enforced**: Biome `correctness/*` errors, plus TypeScript `noUnusedLocals`. |
| `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` hold. | **Enforced**: `tsc --noEmit` in the repo's strict config. |
| Planes do not import cognition modules (`anda/`, `anda-*`, `memory-*`, `brief*`), except the Anda plane's port and FSM types. | **Enforced**: `scripts/architecture-fitness.test.ts`, rule R1. |
| The CLI does not import mcp-server internals. | **Ratchet**: `scripts/architecture-fitness.test.ts`, rule R2. Listed debt may only shrink. |
| Every source file that calls `fetch` bounds the call in the same file (`AbortSignal.timeout`, `AbortController`, or `withDeadline`). Pass-through wrappers name their bound in the allowlist. | **Ratchet**: `scripts/architecture-fitness.test.ts`, rule R3. |
| Every network call has a deadline. | **Ratchet** for `fetch` (rule R3); **review** for other transports (NATS, Postgres, subprocesses). |
| Plane calls return typed results (`state` plus `reason`) and do not throw to the caller. | **Review**. A plane's public call settles to a result object on failure. |
| Logs and stderr redact tokens, passwords, and credentials, through the shared `redact` helper. | **Review**. Error text that can carry a URL or header passes through `redact` before it is written. |
| The ledger is append-only: no `DELETE` on event or ledger tables. | **Review**. The data review checked every `DELETE`. Only memory and graph working tables are swept. |
| Dragonfly is a cache only. Greptime is the single ledger writer. | **Review** (architecture decision, see `docs/greptime-ledger.md`). |
| Every new behavior sits behind a flag that defaults to `off`, and flag-off output is byte-identical. | **Review**, with a parity test per flag. |
| Solana runs on devnet only. Boot refuses any other cluster. | **Enforced** by the boot guard and its tests. |

## Adding an exception

A ratchet list in `scripts/architecture-fitness.test.ts` is the only place an exception is recorded. Adding an entry needs a reason in the review. Removing the violation requires removing its entry, and the test fails until you do.

## Phase 118 baseline

- The import-boundary and deadline ratchets hold the current debt, which is listed in the test file.
- Review findings with severity Medium and Low, and the unverified candidates, are listed in `REVIEW.md` as open debt.

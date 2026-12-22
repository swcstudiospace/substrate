## What

<!-- One or two sentences: the change and why. -->

## Verification

<!-- Commands you ran and what they printed, or "CI is the authority". See docs/ci.md. -->

One phase = one PR (XFD-96): list the exact proof commands run for this phase and their results. Baseline for every phase, plus the row for this phase's kind:

| Phase kind | Proof commands (in addition to the baseline) |
|---|---|
| Every phase | `bunx tsc --noEmit`; focused `bun test <suites>`; `bun run verify`; `bun run check:phase-close`; `bunx biome lint` on touched files |
| Plane / live suite | The plane's focused suite both ways: with its gate env var(s) set the live tests run; unset they skip and `bun run verify`'s skip note names the unset gate(s) — a skip is never reported as a pass |
| Registry / config | `bun test packages/mcp-server/src/flag-registry.test.ts scripts/config-reference.test.ts`; `bun scripts/config-reference.ts --check` clean after regenerating |
| Docs | `bun test scripts/docs-golden.test.ts scripts/docs-lint.test.ts` (suites for the touched docs) |
| CI / gates | `bun test scripts/verify.test.ts` ("the gate matches the CI workflow"); pinned versions in `.github/workflows/ci.yml` unchanged or called out under Risk |

## Risk

<!-- What could break, what is irreversible, what an operator must do after merge. "None" is an answer. -->

Tracked: <!-- Linear, Notion or phase link -->

## Checklist

- [ ] Cloud agents: this PR merges to main only at Muse Review 5/5 with every required CI check green, and is never force-pushed or merged past branch protection ([AGENTS.md](../AGENTS.md)).
- [ ] The diff contains no secrets, tokens, keys, tailnet names or internal hostnames; environment variables are referenced by name only.
- [ ] Greptile review is 5/5 with no open threads, and CI is green ([AGENTS.md](../AGENTS.md), [docs/ci.md](../docs/ci.md)). A failed, skipped or unavailable review is a blocker.
- [ ] `bun run verify` passes locally, or CI is the authority ([docs/ci.md](../docs/ci.md)).
- [ ] Files under `.planning/` changed only through a GSD workflow.
- [ ] A deliberate change to a baseline or lock (for example `scripts/code-ratchet.baseline.json`, the `check:phase-close` baseline, `.github/audit-accepted-risk.json`) is called out under Risk.

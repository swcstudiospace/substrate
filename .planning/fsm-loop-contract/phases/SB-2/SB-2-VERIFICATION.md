# SB-2 VERIFICATION — The Dual Embedding Plane (F2) · SPE-45215

All commands run in `/root/wt/fsm-substrate` on the VPS on the final
tree (unless a step says otherwise). Exit codes are the receipts.

## New behaviour

- `bun test packages/mcp-server/src/tailnet-tei.test.ts` (with the
  flag suites below) → the parse matrix holds: disabled, one-of-two
  refusal, unparsable/scheme refusal, http refused to a DNS name and
  outside 100.64.0.0/10 (range edges 100.63.255.255 / 100.128.0.0),
  http accepted across the range (100.64.0.0 / 100.127.255.255),
  https accepted, loopback:8080 `refused-overlap`, pin parsing, and
  the `tailnetToTeiConfig` verdict chain (own pins → local pins →
  discovery constants).
- `bun test packages/mcp-server/src/embed-router.test.ts
  packages/mcp-server/src/embed.test.ts
  packages/mcp-server/src/remote-tei.test.ts
  packages/mcp-server/src/planes/tei.test.ts` → 175 pass, 0 fail:
  preference, fall-over per plane-level reason, no fall-over on
  `input-refused`/`bad-response`, down-window skip and retry, the
  all-down attempt, all-fail = first plane's failure, single-member
  delegation, probe fan-out with per-plane health, and the service
  provenance (`local` / `tailnet` via `clientPlane` and via a
  client's own stamp, `cache`, `mixed`, `planes()` passthrough).
- `bun test packages/mcp-server/src/embed-kill-proof.test.ts` →
  6 pass, 0 fail (real loopback servers; both kills answered,
  marked, on the survivor; both down = honest failure; wrong
  bearer never serves; wrong model excluded at probe; wrong width
  `dim-mismatch`, never served).
- Wider affected set — `service.test.ts`, `config.test.ts`,
  `fabric/status.test.ts`, `fabric-mcp.test.ts`,
  `corpus/routes.test.ts`, `store-lock.test.ts` → 508 pass, 0 fail.

## Gate steps (the `bun run verify` set)

- First run: FAIL at Typecheck (one error, kill-proof test —
  see SUMMARY incidents). Fixed at the root; the gate was re-run
  in full on the final tree:
- `bun run verify` → **VERIFY_EXIT=0**: frozen-lockfile install ok;
  typecheck ok (29.3s; standalone `bunx tsc --noEmit` also exit 0,
  via the `/tmp/sb2-bin/bunx` shim — this host has `bun` but no
  `bunx`); lint ok (0 warnings, 1 info — the same single info as
  the pre-change tree); **test suite 14,252 pass, 307 skip,
  0 fail** (460.0s; skips are the PG-gated suites, which CI runs
  against a scratch Postgres); Python suites ok; repo locks ok.
- `bun run check:phase-close` → PC_EXIT=0: "4 lock files green;
  EVENT_KINDS unchanged at 12; SURFACES equals baseline plus
  reviewed additions plus substrate at 43." (Run before the
  kill-proof type fix, which touched only a test file's typing;
  the verify run's repo-locks step re-covers the locks on the
  final tree.)
- Redaction hygiene on the final tree (byte counts, computed on
  the VPS): zero `<redacted>` literals in `tailnet-tei-config.ts`,
  `flag-registry.ts`, `docs/embedding-fabric.md`,
  `docs/config-reference.md`.

## Not verified here

- The live Mac standby: no authorized call was made to it in this
  phase (its routes answer 401 without the bearer <redacted>, which is
  not provisioned in any VPS substrate env). The live kill-proof
  and the authorized `/info` verdict confirmation are the carried
  HITL item on SPE-45215.
- Production behaviour: the plane is not enrolled in the live
  server's env; boot-log lines and wiring are covered by the
  service suites and the config tests, not by a production restart
  (deployment flow owns that step).

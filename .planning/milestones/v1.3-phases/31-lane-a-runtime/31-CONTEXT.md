# Phase 31: Lane A runtime: spike, packaging and VM host - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Phase 31 ports September's `substrate-host` (LANEA-01 + LANEA-05) onto main's
v1.2 lease model and Phase 20 identity: loopback-only `POST /tasks` on port
7411, one rivet-agentos VM per Graph ID with a Docker sandbox each, and a
10 GiB disk floor refusing image builds/pulls in code. Spike-first (31-01),
packaging second (31-02), wiring third (31-03). Live VM boots, npm install,
image builds, and unit install/restart are OPERATOR-GATED by design.
</domain>

<decisions>
- Port the fourteen host modules, Dockerfile, and unit whole; rewrite only auth/lease call sites (September's anonymous `substrate.ts` is dead on main).
- Node 24 runs the host via `npm ci` in `packages/host`; Bun never touches its deps (native `better-sqlite3`, `engines.node >= 22`).
- Share the existing loopback rivet engine on 6420; never spawn a second engine on the same port (spike D31-04; G2 confirms).
- Gate every image build/pull behind `checkDiskFloor` (10 GiB, fail-closed) at the top of the sandbox path.
- Prove two-Graph-ID isolation with fakes in-repo; real boots wait on the operator (rehearsal-first, never faked passes).

### Claude's Discretion
- Keep September's `packages/host/src/` file split; no reorganization during the port.
- Pin `@rivet-dev/agentos` 0.2.21 for the port; version bumps are separate tasks.
</decisions>

<code_context>
- Reusable: `packages/host/src/sandbox-provider.ts` (disk gate `DISK_FLOOR_BYTES`, `ensureImagePulled`), `main.ts` (127.0.0.1 bind, `RIVET_RUN_ENGINE` refusal), `api.ts` (bearer + Host check), `vm.ts` (per-VM sidecar `vm-<gid>`, dispose hooks).
- Patterns: gated spike runner exiting 3 at operator gates; read-only `--check` step-0 asserts; injected-fake unit tests; `ConditionPathExists` + `Restart=always` unit conventions.
- Integration: Phase 24 dispatcher `HostClient` on 127.0.0.1:7411 (`host-unreachable` until gated install); Phase 20 `clients.json` `dormant:31` row flips to `live` only after restart; runbook `docs/runbooks/lane-a-host.md`.
</code_context>

<specifics>
- SC3 (disk gate) is VERIFIED in code + tests; SC1/SC2 are `human_needed` pending operator gates G1 (npm ci footprint), G2 (shared-engine session), G3 (no-KVM boot), G4 (unit install/restart).
- Verification evidence: `bun test packages/host/` 314 pass, `bun run smoke:host` 38 green (fakes), spike `--check` exit 0; no live runs without operator approval.
- LANEA-05 code-verified; LANEA-01 stays open until G1–G4 clear.
</specifics>

<deferred>
- G1–G4 live gates (operator with host access only); Phase 32 items (LANEA-02/03/07 lease choreography); Phase 33 items (LANEA-04/06 dispatch route); unprivileged-user cutover (D-16 carried).
</deferred>

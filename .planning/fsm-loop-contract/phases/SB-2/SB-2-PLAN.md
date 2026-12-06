# SB-2 PLAN — The Dual Embedding Plane (F2) · SPE-45215

Branch: `fsm/sb-2-dual-embedding-plane` · Playbook: feature (poteto-mode)
Sub-issues: SB-2.1 SPE-45243 · SB-2.2 SPE-45245 · SB-2.3 SPE-45247

## Wave 1 — tailnet plane class (SB-2.1)

1. `packages/mcp-server/src/tailnet-tei-config.ts` (new): the tailnet
   plane class on the `remote-tei-config.ts` pattern —
   `parseTailnetTeiConfig(env)` with the closed refusal vocabulary
   (`disabled | refused | refused-overlap`) and the CONTEXT rules
   (http only to IPv4 literals in 100.64.0.0/10; https accepted;
   loopback:8080 overlap refused; exactly-one-of URL/key refused;
   bad model/dim pins absent, never a refusal). Exports
   `TAILNET_EMBED_MODEL` / `TAILNET_EMBED_DIM` (the discovery facts)
   and `tailnetToTeiConfig(tailnet, fallbackPins)` implementing the
   pin chain (tailnet pins → local pins → discovery constants) with
   the standard timeout/batch defaults.
2. Tests `packages/mcp-server/src/tailnet-tei.test.ts`: the full
   refusal matrix (disabled, one-of-two, unparsable, http to DNS
   name, http outside 100.64.0.0/10, range edges 100.63.255.255 /
   100.64.0.0 / 100.127.255.255 / 100.128.0.0, https accepted,
   loopback:8080 overlap, https on tailnet IP), pin parsing, and the
   `tailnetToTeiConfig` fallback chain. Fixture keys in the
   remote-tei.test.ts style (`test-key`, example hosts); no real
   endpoint or key anywhere (store-lock scans stay green).
3. Flag registry: register `SUBSTRATE_TEI_TAILNET_URL`,
   `SUBSTRATE_TEI_TAILNET_API_KEY`, `SUBSTRATE_TEI_TAILNET_MODEL`,
   `SUBSTRATE_TEI_TAILNET_DIM` in `flag-registry.ts` beside the
   `SUBSTRATE_TEI_REMOTE_*` entries (documented: true, doc
   `docs/embedding-fabric.md`); add the four rows to the fabric doc's
   Flags table; regenerate `docs/config-reference.md`
   (`bun scripts/config-reference.ts`) and commit the result.

## Wave 2 — selection + provenance (SB-2.2)

4. `packages/mcp-server/src/planes/tei.ts`: `TEI_PLANES` /
   `TeiPlane` (`local | tailnet`) beside the other closed
   vocabularies; `TeiEmbedResult`'s ok variant gains optional
   `plane?: TeiPlane` (documented: set by the dual-plane router; a
   bare client leaves it unset). No behaviour change in the client.
5. `packages/mcp-server/src/embed-router.ts` (new):
   `createEmbedRouter({ members, now?, healthTtlMs? })` implementing
   `TeiClient` over `{ plane, client }` members in preference order,
   per CONTEXT decision 4: health state per plane
   (`unknown | up | down` + reason + at, 30 s freshness), fall-over
   only on plane-level reasons, request-level refusals returned at
   once, all-fail answers with the first attempted plane's failure,
   single-member delegation with plane stamping, `probe()` fanning
   out to all configured members (ok iff any is ok) and refreshing
   health, `info`/`health`/`snapshot` from the preferred healthy
   member, and `planesSnapshot()` for the health surface.
6. `packages/mcp-server/src/embed.ts`: the service's embed answers
   gain required provenance — `EmbeddingResult` (ok variant:
   `plane: EmbedAnswerPlane` = `TeiPlane | "cache" | "mixed"`;
   failure variant byte-identical). Passthrough path stamps the
   client's plane (or the new `clientPlane` dep, default `local`);
   cache path computes `cache` / `mixed` / the serving plane.
   `EmbeddingService.planes()` exposes the router's per-plane
   snapshot (empty for a bare client). `corpus/neardup.ts` keeps
   compiling unchanged (it reads only ok/vectors).
7. `service.ts` wiring: the remote-profile branch is untouched.
   Otherwise build the local client exactly as today, parse the
   tailnet config, and when it is ok build the tailnet client on the
   plain fetch seam (`stores?.teiFetch ?? fetch` — never the shared
   `tei` breaker) with `tailnetToTeiConfig(tailnet, config.tei pins)`;
   the router over [local, tailnet?] becomes `this.teiClient`.
   Boot logs: tailnet ok → the dual-plane policy line; tailnet
   refused → one line naming the reason, local serving alone;
   tailnet configured while the remote profile owns the door → one
   line saying it does not enrol. Disabled → silent, as today.
8. Tests: `embed-router.test.ts` (scripted fake clients + fake
   clock: preference, fall-over per plane-level reason, no fall-over
   on `input-refused`/`bad-response`, down-fresh skip and TTL
   re-try, all-down answers, single-member passthrough, probe
   aggregation, planesSnapshot) and a new provenance describe in
   `embed.test.ts` (miss → plane, all-hit → `cache`, partial →
   `mixed`, bare client → `local`). Existing suites stay green
   unmodified except where a success shape assertion must learn the
   new field.

## Wave 3 — kill-proof + verdict verification (SB-2.3)

9. `packages/mcp-server/src/embed-kill-proof.test.ts` (new): the
   mechanism proof over real loopback HTTP servers (`Bun.serve`):
   a local TEI-shaped server and a standby-shaped server (bearer-gated
   `/health` + `/info` + `/embed`, the EmbedStandby contract) behind
   real `createTeiClient`s and the real router + service. Kill the
   local server → answers arrive marked `tailnet`; kill the standby
   → answers arrive marked `local`; a standby naming another model
   is excluded (`model-mismatch` recorded, local serves); a standby
   answering another width is excluded (`dim-mismatch`); both up →
   local preferred. This is the done-when proof for the mechanism.
10. The live half, recorded not faked: a comment on SPE-45215 filing
    the carried HITL item (provision `SUBSTRATE_TEI_TAILNET_URL` +
    `SUBSTRATE_TEI_TAILNET_API_KEY` into `/etc/substrate/tei-local.env`;
    then: authorized `/info` read confirming model/dim against the
    live service, and the kill-each-plane proof against the real
    Mac). SUMMARY + RUNLOG state it as pending, with the mechanism
    receipts from step 9.

## Verify (phase gate)

- `bun test` on the new suites + `embed.test.ts`, `remote-tei.test.ts`,
  `planes/tei.test.ts`, `flag-registry.test.ts`,
  `store-lock.test.ts`, `service.test.ts`, `config.test.ts`,
  `scripts/config-reference.test.ts`.
- `bunx tsc --noEmit` via the repo's typecheck path (bunx shim in
  /tmp/sb2-bin if needed — the host has `bun` but no `bunx`).
- `bun run verify` detached + polled (the SSH proxy drops long
  foreground sessions); `bun run check:phase-close` (EVENT_KINDS /
  SURFACES unchanged → expect pass).
- Revert `docs/backup-drill-timings.md` if a test run rewrote it.
- VERIFICATION.md + SUMMARY.md written; RUNLOG updated with receipts.

## Ship

PR via `gh` on the VPS → all CI green → merge (Greptile skipped,
recorded) → Linear SPE-45215 + subs updated with the PR link → Notion
mirror pages updated (Linear State / PR fields). If everything except
the live-Mac proof is done, the phase closes with that item carried
on SPE-45215 + RUNLOG (per the phase brief), not stalled.

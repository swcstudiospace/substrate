# SB-2 CONTEXT — The Dual Embedding Plane (F2) · SPE-45215

## Locked decisions (discuss step, from UPLIFT.xml + repo evidence)

1. **What already exists is not rebuilt.** The TEI-Mac W1 machinery
   (`remote-tei-config.ts`, `remote-tei-route.ts`, `remote-tei-pool.ts`,
   `remote-tei-faults.ts`, SPE-44274/44276/44277/44310/44311) stays as it
   is: an https remote profile that, when its gate is on, owns the whole
   embedding door. SB-2 adds the *tailnet* plane beside the local plane;
   it does not modify the remote profile's behaviour. When the remote
   gate routes, today's wiring stands byte-identical and the tailnet
   plane does not enrol (named in the boot log if configured).
2. **Tailnet plane class** (Q1 default, implemented): a new config
   reader `tailnet-tei-config.ts` on the remote reader's pattern —
   own `SUBSTRATE_TEI_TAILNET_*` variables, same closed refusal
   vocabulary (`disabled | refused | refused-overlap`), reasons name
   the variable at fault, never its value. Rules:
   - both URL and key unset → `disabled` (quiet; local serves alone);
   - exactly one of URL/key set → `refused` (the missing half is named);
   - `http` is permitted ONLY when the host is an IPv4 literal inside
     100.64.0.0/10 (the tailnet CGNAT range); an `http` URL naming a
     DNS name or a non-tailnet address is `refused`;
   - `https` is accepted (the Omp leg may land Tailscale Serve first),
     with the same loopback-overlap refusal as the remote reader
     (loopback host on port 8080 → `refused-overlap`);
   - model/dim pins parse like the remote reader's: a bad pin is
     absent (learned/held), never a boot refusal.
3. **No endpoint default in code.** Q2's shorthand named only the key,
   but repo law is explicit (`docs/embedding-fabric.md`: the endpoint
   "is not recorded in this repository"; the store-lock credential scan
   enforces the posture). The discovered endpoint is therefore NOT a
   code default: enrolment is `SUBSTRATE_TEI_TAILNET_URL` +
   `SUBSTRATE_TEI_TAILNET_API_KEY` in `/etc/substrate/tei-local.env`,
   provisioned by the owner/Omp leg. The deviation from Q2's letter is
   recorded in the phase SUMMARY; the HITL item on SPE-45215 names both
   variables. The key is never guessed, fabricated or committed (PD-4).
4. **Selection is a router, not a switch.** New `embed-router.ts`
   implements the `TeiClient` interface over plane members in
   preference order **local, then tailnet** (local RTT is milliseconds;
   the Mac leg measured 263–295 ms). Each plane carries health state
   (`unknown | up | down` + the closing reason + when), refreshed by
   `probe()` and by embed outcomes, with a 30 s freshness window:
   a down-fresh plane is skipped unless every configured plane is
   down-fresh (then preference order is attempted anyway — a request
   is itself a probe). Fall-over happens ONLY on plane-level reasons
   (`timeout`, `unavailable`, `breaker-open`, `not-configured`,
   `model-mismatch`, `dim-mismatch`): the plane is marked down and the
   next plane serves. Request-level refusals (`input-refused`,
   `bad-response`) return at once — another plane would refuse the
   same input, and serving it elsewhere would hide a data problem.
   If every candidate fails, the answer is the first attempted plane's
   failure (the primary's reason is the operator's signal). A
   single-member router delegates everything and stamps the plane, so
   the default wiring's behaviour is unchanged.
5. **Provenance on every answer.** `TeiEmbedResult`'s ok variant gains
   an optional `plane` (set by the router on every answer it serves; a
   bare client leaves it unset). The embedding service's answers make
   it required and widen the vocabulary honestly: `local | tailnet`
   (served by that plane), `cache` (every vector from the `emb`
   cache — a cached vector's origin plane is not recorded, and the
   cache key stays model-keyed: plane joins the provenance, never the
   truth), `mixed` (part cache, part plane). Failure answers keep
   their exact `{ ok: false, reason }` shape. The service also exposes
   the per-plane health snapshot the router holds (`planes()`), for
   SB-9's health surface to consume.
6. **The dimension verdict is single-store, enforced by pins.** By
   design both planes serve `BAAI/bge-small-en-v1.5` at 384 (standby
   README/runbook; the local TEI's `/info` confirms the same model).
   Implemented as the tailnet client's pin chain: tailnet env pins →
   the local plane's configured pins → the discovery constants
   (`TAILNET_EMBED_MODEL`, `TAILNET_EMBED_DIM`). The client's existing
   pin machinery then refuses a plane that names another model or
   width (`model-mismatch` / `dim-mismatch`) — the router excludes
   that plane and the other serves. Vectors of two models are never
   mixed into one store silently. The verdict stays *provisional*
   until an authorized `/info` read against the live Mac service
   confirms it; that read is part of the carried HITL item.
7. **Breaker isolation is the router's health state, for now.** The
   fabric breaker registry is a closed plane set (`tei` is one
   plane); the local client keeps the shared `tei` gated fetch
   exactly as today, and the tailnet client is built on the plain
   fetch seam so one plane's outage cannot open the other's breaker.
   A dedicated `tei-tailnet` breaker is a fabric-registry change and
   is deferred to SB-9 (named in the SUMMARY, not silently dropped).
8. **A refused tailnet config never refuses boot.** The tailnet plane
   is additive: a `refused`/`refused-overlap` parse is logged once at
   boot (reason named, value never) and the local plane serves alone,
   marked in the log. This mirrors how the service already treats a
   gate-on-but-unusable remote config.

## Gray areas deferred by default

- The live kill-proof against the real Mac service (kill each plane
  in turn) and the authorized `/info` model/dim confirmation wait on
  the provisioning in decision 3. The mechanism is proven against a
  local standby-shaped instance (SB-2.3); the live half is a carried
  HITL item on SPE-45215, not a silent gap.
- Per-plane economics, utilisation and the tuned selection policy are
  SB-9; SB-2 ships the telemetry surface (`planes()`) it will read.
- The Omp session is stabilising the Mac leg's transport concurrently
  (branch `ph68-wire-caller`): SB-2 completes the enrolment/selection/
  provenance layer and touches neither the Mac-side service nor the
  leg's transport work.

## Done when (from the program prompt)

An embed outage on either plane alone leaves the reach answering,
marked, on the other — proven by killing each in turn. The local half
and the mechanism proof land in this phase; the live-Mac half is
carried as the named HITL item above until the token is provisioned.

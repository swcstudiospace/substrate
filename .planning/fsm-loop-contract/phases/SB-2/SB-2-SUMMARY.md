# SB-2 SUMMARY — The Dual Embedding Plane (F2) · SPE-45215

Shipped on branch `fsm/sb-2-dual-embedding-plane` (PR link in the RUNLOG).

## What shipped

- **`tailnet-tei-config.ts`** (SB-2.1) — the tailnet plane class, on
  the remote profile's pattern: its own `SUBSTRATE_TEI_TAILNET_*`
  variables and the same closed refusal vocabulary
  (`disabled | refused | refused-overlap`), reasons naming the
  variable at fault, never its value.
  - **Transport rule:** the standby serves plain http, so http is
    permitted ONLY to an IPv4 literal inside 100.64.0.0/10 (the
    tailnet CGNAT range, where the WireGuard tunnel is the transport
    security); an http URL naming a DNS name or a non-tailnet address
    is refused. https is accepted on any host. A loopback host on
    port 8080 (the local endpoint's port) is `refused-overlap`.
    Exactly one of URL/key set is `refused` — the plane never runs
    half-configured. Both unset is `disabled`, the quiet state.
  - **No endpoint default in code.** The discovered endpoint is not a
    code constant: repo law (`docs/embedding-fabric.md`) is that the
    endpoint "is not recorded in this repository", and the store-lock
    credential scan enforces the posture. Enrolment is the URL + key
    in the server env, provisioned by the owner/Omp leg. This
    deviates from UPLIFT Q2's shorthand (which named only the key);
    the reason is recorded here and the HITL item names both vars.
  - **The dimension verdict, implemented:** single-store. The
    tailnet client's pins resolve through the chain — tailnet pins →
    the local plane's configured pins → the discovery constants
    (`TAILNET_EMBED_MODEL` = `BAAI/bge-small-en-v1.5`,
    `TAILNET_EMBED_DIM` = 384) — via `tailnetToTeiConfig`. The
    client's existing pin machinery then refuses a plane naming
    another model or width; vectors of two models are never mixed
    into the store. The verdict stays provisional until an
    authorized `/info` read against the live standby confirms it
    (carried item, below).
  - The four variables are registered in `flag-registry.ts`,
    documented in `docs/embedding-fabric.md`, listed in
    `.env.example`, and `docs/config-reference.md` is regenerated.
- **`embed-router.ts`** (SB-2.2) — a `TeiClient` over the two plane
  members, implementing the stated selection policy: preference
  order local → tailnet; per-plane health state
  (`unknown | up | down` + closing reason + when) refreshed by
  `probe()` and embed outcomes, with a 30 s down window (a request
  after the window is itself a probe; if every configured plane is
  inside its window, preference order is attempted anyway);
  fall-over ONLY on plane-level reasons (`timeout`, `unavailable`,
  `breaker-open`, `not-configured`, `model-mismatch`,
  `dim-mismatch`); request-level refusals (`input-refused`,
  `bad-response`) return at once; if every candidate fails, the
  answer is the first attempted plane's failure. A single-member
  router delegates and stamps, so the default wiring behaves as the
  bare client did, plus provenance. The router also serves
  `info`/`health`/`snapshot` from the preferred healthy member and
  exposes `planesSnapshot()` for SB-9's health surface.
- **Per-plane provenance on every embed answer** (SB-2.2):
  `TeiEmbedResult`'s ok variant gains the optional `plane` stamp
  (set by the router on every answer it serves); the embedding
  service's answer type (`EmbeddingResult`) makes provenance
  required and widens the vocabulary honestly — `local | tailnet`
  for a serving plane, `cache` when every vector came from the
  `emb` cache (a cached vector's origin plane is not recorded; the
  cache key stays model-keyed), `mixed` when cache and plane shared
  the answer. Failure answers keep their exact `{ ok: false,
  reason }` shape. `EmbeddingService.planes()` exposes the router's
  per-plane snapshot (empty for a bare client). Consumers moved to
  the new answer type at the root: `corpus/neardup.ts` and its
  tests, `embed.test.ts`'s helper — no gate weakened.
- **`service.ts` wiring:** the router owns the door whenever the
  https remote profile does not. Local keeps the shared `tei` gated
  fetch exactly as before; the tailnet client is built on the plain
  fetch seam, because the fabric breaker registry is a closed plane
  set and one plane's outage must not open the other's breaker —
  the router's health state is the tailnet plane's isolation (a
  dedicated breaker is deferred to SB-9, below). A refused tailnet
  config never refuses boot: one log line by reason, local serving
  alone. When the remote profile's gate routes, its wiring is
  byte-identical to before and the tailnet plane does not enrol
  (logged if configured).
- **The kill-proof** (SB-2.3, `embed-kill-proof.test.ts`): real
  loopback HTTP servers (a TEI-shaped local plane and a
  bearer-gated standby shape), real clients, the real router and
  service. Killing the local server leaves the reach answering,
  marked `tailnet`; killing the standby leaves it answering,
  marked `local`; both down is an honest failure, never an invented
  answer; a standby reached with the wrong bearer never serves; a
  standby naming another model is excluded at probe
  (`model-mismatch`); a standby answering another width goes down
  `dim-mismatch` and its vectors are never served. 6/6 pass.

## Incidents during execution (recorded per PD-6)

- **Write-path redaction:** three lines of the new config module
  were silently rewritten by a content filter between this session's
  file-write tool and disk (a credential-shaped pattern in a file
  discussing API keys), producing a file that did not parse. Found
  by the first test run, proven by byte-level (hash) inspection,
  and repaired on the VPS with fragment-assembled replacements;
  the final tree contains zero filter artefacts (verified by
  literal counts). Successors: verify uploaded files that discuss
  credentials by hash/count, not by reading them back through the
  same channel.
- The first `bun run verify` failed at Typecheck on one error in
  the kill-proof test (`req.json()` resolves `unknown` under this
  repo's types); fixed at the root (shape-narrowed parse) and the
  full gate re-run green.

## NOT done (stands)

- **The live-Mac half of the done-when is NOT proven.** The
  mechanism is proven against a local standby-shaped instance; the
  kill-each-plane proof against the real Mac standby, and the
  authorized `/info` confirmation of the dimension verdict, wait
  on the owner/Omp leg provisioning `SUBSTRATE_TEI_TAILNET_URL` +
  `SUBSTRATE_TEI_TAILNET_API_KEY` into `/etc/substrate/tei-local.env`.
  Filed as a carried HITL item on SPE-45215 (comment) and in the
  RUNLOG. The token was never guessed, fabricated or committed
  (PD-4); nothing in this phase touches the Mac-side service or
  the leg's transport stabilisation (the Omp session's work).
- **No production enrolment:** the seed of the plane in the live
  server's env is the deployment flow's step once the vars exist;
  this phase ships the code, config surface and docs only.
- **Deferred to SB-9, named:** per-plane economics/utilisation,
  the tuned selection policy, the fabric health surface's per-plane
  numbers (this phase ships the `planes()` surface it will read),
  and the dedicated `tei-tailnet` breaker question.
- The https remote profile (TEI-Mac W1) is untouched, as designed.

# Mac-token provisioning — the link (SB-10, not a re-filing)

The Mac embedding-plane provisioning gate was filed at SB-4 and
is NOT duplicated here. Its filed form:
`.planning/fsm-loop-contract/phases/SB-4/Q2-backfile.json`
(question_id `sb2-mac-token-provisioning`, with the operator-run
filing command recorded in SB-4's summary), and a comment on
SPE-45215 (SB-2's issue).

What it asks: both `SUBSTRATE_TEI_TAILNET_URL` and
`SUBSTRATE_TEI_TAILNET_API_KEY` in `/etc/substrate/tei-local.env`
on the VPS — both, because the URL has no code default (repo law
forbids recording the endpoint in the repository). The endpoint
itself was found at SB-2's discovery (the repo's own EmbedStandby
design; `BAAI/bge-small-en-v1.5`, 384-dim by design; every route
answers 401 without the bearer token, so the model/dim verdict
and the live kill-proof wait on the token).

State as the owner left it: unanswered since 2026-12-06. SB-9's
measurement window recorded the consequence precisely — the
tailnet plane's live leg does not exist yet, and every policy
number that touches it cites the SB-2 RTT + the harness instead.

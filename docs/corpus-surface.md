# The corpus surface

`corpus` is the reviewed system surface for the corpus pipeline
(`substrate-corpus-sync.service`, timer-driven on the host). It exists so the
pipeline presents a bearer of its own instead of the `omp` agent bearer, which
it had been issued because the corpus routes require an operator surface.

## Why operator

`corpus_ingest` is fail-closed and gated on `isOperator`; `corpus_status` is
fail-open. A non-operator credential was trialled for the pipeline on
2026-12-25 and refused in seconds (403: the corpus routes need an operator
surface), so `SUBSTRATE_TOKEN_CORPUS` is carried in
`SUBSTRATE_OPERATOR_TOKENS` alongside its own surface entry. Unlike the swarm
surfaces and the `substrate` host-job surface, `corpus` is an ordinary surface
for `isOperator`: listed means operator.

## Scoping (FR-19)

Holding operator authority for everything was the remaining excess: the
pipeline needs exactly one operator-gated operation, `corpus_ingest` (the
`/corpus/ingest` route; `/corpus/reflect` maps to the same operation).
`/corpus/reconcile` is not operator-gated and keeps its own fabric operation,
`rest:/corpus/reconcile`, so a scope does not change it: a dry run is audited
under `corpus_status` and `execute` under `corpus_ingest`.
`SUBSTRATE_OPERATOR_SCOPES=corpus=corpus_ingest` narrows the credential to it:
on the REST surface — the pipeline's transport — a scoped operator holds
authority only for its named operations (`isOperatorFor` in config.ts), and a
scope naming a non-operator surface warns at boot. On the MCP surface a scoped
credential is a plain surface token: its operations are REST routes, and no
MCP tool inherits operator authority from it. Unscoped operator surfaces are
unchanged. The scope census is the read-back: corpus presents as operator for
`corpus_ingest` and as a non-operator everywhere else.

## Wiring

- Server: `SUBSTRATE_TOKEN_CORPUS` in `/etc/substrate/substrate.env`, with the
  same value listed in `SUBSTRATE_OPERATOR_TOKENS`.
- Client: the same value as `SUBSTRATE_TOKEN` in
  `/etc/substrate/substrate-corpus.env`, which `substrate-corpus-sync.service`
  presents. No agent account holds this token; `enable-agents.sh` never hands
  it out (it serves `omp`, `claude-code` and `codex` only).
- Attribution: corpus calls audit to surface `corpus`, not `omp`.

## History

Rooms & huddles close-out W2 (owner ruling, 2026-12-25): the omp token audit
found the pipeline presenting the omp operator bearer (475 corpus calls since
2026-12-20). This surface was added first; only once the pipeline was verified
ingesting as `corpus` was `SUBSTRATE_TOKEN_OMP` rotated to a fresh
non-operator value and the old value struck from `SUBSTRATE_OPERATOR_TOKENS`.

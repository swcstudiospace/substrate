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

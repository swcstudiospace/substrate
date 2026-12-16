# Phase 114: Cognition wiring (library to flagged production wiring)

Goal: connect the Anda library (F4 to F8, F19) to production paths behind flags. Catalog items MF12 to MF16 (`local://V117-CATALOG.md`).

Flags, all default off: `SUBSTRATE_ANDA_SLEEP`, `SUBSTRATE_ANDA_BRIEF`, `SUBSTRATE_ANDA_DOCS`, `SUBSTRATE_ANDA_ATTENTION`, `SUBSTRATE_ANDA_PLAYBOOK` (each on|off).

Migrations: none. The Greptime table `anda_sleep_runs` is created in the Greptime migrate step, additive, and listed in the rollback runbook.

Recorded deviations:
- MF12: the formed count is the number of accepted formation writes read from the formation journal (bounded tail, 2000 lines, capped at 169). It counts writes, not concepts, so it undercounts concepts. The sleep job is an unref'd interval, stopped on the shutdown drain path.
- MF13: the F5 section query is repo and branch, not a task question. The section reuses the existing `anda` section id. `brief-budget.ts` is a time and graph budget, so it is not used. The brief reads recall without persisting a run row. Golden: `fixtures/brief-golden-flag-off.txt`, byte-identical with the flag off.
- MF14: the consumer runs inside the MF3 fabric transaction, so the Nexus observe cannot leave it (debt). The observe key `doc:<joinKey>` is keyed, and replay is verified against the fake only. The doc-refresh producer (`DocRefresher`, `pollAgentEvents`) has no production caller and is operator-gated: it needs a Greptime query binding, a writable cursor path, and a corpus ingest adapter.
- MF15: graph claim, release, and complete observations are written from the service handlers. Refused writes log one line with a named reason and are not retried. Attention items are merged server-side when the flag is on, and their acknowledgement is refused with a named reason. The CLI attention ordering is not used, because the wire carries no score.
- MF16: the playbook tally is blocked by the Nexus port, which has no exact read by key or filter. Each settlement writes one outcome observation under a keyed name, and no hint is rendered. `failed` and `blocked` are not mapped, because `NodeState` has no such values.

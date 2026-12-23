# FSM contract registry: publish pipeline and run gate (F22)

Substrate 40, SPE-51540. The contract registry and the conformance store already exist and are seeded. This adds the path between them and a loop running: a publish pipeline, a status that joins a pin to its evidence, and an opt-in `allowed to run` check at `graph_claim`. Off by default; no Postgres migration.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_FSM_CONTRACT` | off | `shadow`: a claim in a bound repository whose table is not conformant is granted and carries `fsm_contract_advisory`. `enforce`: it is refused before the lease is taken. Off: the tools answer `fsm-contract.disabled` and `graph_claim` is unchanged. |
| `SUBSTRATE_FSM_CONTRACT_BINDINGS` | none | JSON object keyed by repository to `{project, table_name, contract_id?}` (up to 100; `contract_id` defaults to `loop-contract`). A repository with no binding, and a graph with no repository, are never gated. A malformed value refuses the boot. |

## `fsm_contract_publish` (operator-only)

`{ project, table_name, table_version, table, contract_id?, notes? }`. In order: the **version policy** (a published version is immutable: the same version with a different artefact is `version_immutable`; versions only move forward: `version_not_forward`; a dotted non-negative version such as `1` or `1.2` is required: `version_invalid`; republishing the same artefact is allowed); the table is **submitted** (its publisher digest recomputed, nothing stored on a mismatch); **evaluated** against the newest registered corpus; and **pinned** (the canonical artefact under its digest, at the newest admitted contract version) **only when the verdict passes**. A failing table keeps its submission and verdict as evidence, pins nothing and returns the failing walk ids. A `fsm.contract.published` ledger note records the outcome.

## `fsm_contract_status`

`{ project, table_name }` or `{ repo }` (a bound repository). Returns `status`, `allowed_to_run` (only `conformant`), the pin, the newest contract major and corpus version, and each stored submission of the table with whether it is the pinned artefact and its latest verdict. Ids, digests and counts only. Statuses, in the order they are decided: `unpublished` (no pin), `contract-stale` (the pin is on an older contract major than the newest admitted), `unverified-pin` (no stored submission of the pinned version whose canonical digest is the pin's: nothing shows it was ever evaluated, which is correct for a seeded pin in another dialect, so an operator who enforces on such a project must publish first), `unevaluated`, `corpus-stale` (the latest verdict ran against an older corpus than the newest), `non-conformant`, `conformant`.

## The gate

At `graph_claim`, after the prerequisite check, for the graph's repository when it is bound: shadow reports and refuses nothing; enforce refuses a table that is not `conformant` (`fsm-contract-not-conformant`, naming the status) before any lease is taken, and an evidence read that fails refuses (`fsm-contract-unreadable`) rather than running blind; shadow fails open and logs. Counters by outcome are in process and shown by `fsm_contract_status`. Gating the claim rather than the graph registration keeps registration idempotent bookkeeping and leaves a refused claim with no lease behind.

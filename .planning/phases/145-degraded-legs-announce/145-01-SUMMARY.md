# 145-01 summary: degraded legs announce themselves

Status: **NOT DELIVERED** (F-57). The code in this PR makes every docs answer
(`docs_search`, `docs_lightrag_query` on both transports, and the `/healthz`
docs object) name its serving `backend` and carry a `degraded` boolean, per
[145-01-PLAN.md](145-01-PLAN.md).

The plan's acceptance evidence is still owed and is **not** in this PR: the
live payloads quoted verbatim for both cases —

- FALLBACK: a controlled real timeout of the primary index leg against the
  deployed release (search budget forced so the index step genuinely times
  out, Hindsight serves, `degraded: true`, production config untouched); and
- healthy: primary index serving, `degraded: false`.

Until those payloads are captured live and quoted here, do not mark Phase 145
delivered (see `.planning/ROADMAP.md`). No payloads are fabricated in this
file; this summary exists so the missing-evidence gate is visible in-tree
rather than only in the roadmap.

Split (F-140): Phase 145 is split into (a) this PR's code tranche — the
required-`boolean` wire shape, unverified live — and (b) the live-proof
tranche above, which still blocks any delivery claim. Merging this PR must
not be recorded, deployed, or announced as Phase 145 delivered behaviour;
the breaking wire change does not ship claiming Phase 145 until the
verbatim FALLBACK and healthy payloads are captured against the deployed
release and quoted here (or an explicit owner waiver of the live proof is
recorded here instead).

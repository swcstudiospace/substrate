# 139-01 summary: degraded docs legs announce themselves

- Every `docs_search` reply names `backend` (`index`, `lightrag`, `hindsight`, `none`); lexical-only and fallback
  replies are `degraded` with a reason; cache answers carry `cached: true`.
- The RAG machine counts a failure only when the configured backend did not serve, so lexical-only answers under load
  cannot close admission.
- `docs_lightrag_query` fallbacks name `hindsight` (or `none`).
- `/healthz.docs` reports the last search: `state`, `served_by` and a closed `reason` category (`/healthz` is
  unauthenticated; the full reason stays in the reply). No probe, no new roster row.
- Checks: docs-search, docs-index service, service, mcp, http and steering-wiring tests; `tsc --noEmit`.
- Live acceptance (a docs query under load naming its backend) needs a release of this build.

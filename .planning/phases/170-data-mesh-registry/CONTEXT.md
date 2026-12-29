# Phase 170: Data mesh registry and Continuum rules

One declared owner per dataset and event current; agents can discover them; ad-hoc loops cannot grow.

## Requirements

- **MS-170-01** A data product registry names each dataset/current: domain, authority (writer), store, tables/views/topics/subjects, contract version, readers, the tool that reads it.
- **MS-170-02** A test fails when a Redpanda topic (topics-as-code), ClickHouse table (migrations), warehouse table/view (WH_TABLES/WH_VIEWS) or fabric subject family is not claimed by exactly one product.
- **MS-170-03** `mesh_describe(domain?)` returns the registry.
- **MS-170-04** The code ratchet counts raw timer loops (`setInterval`, recursive `setTimeout`, `while (true)`) outside the Continuum kernel and the dataplane engine's timers; the baseline only falls.

# Traceability Matrix — SOTA program (task T413b-req)

Coverage verified by req_traceability_coverage: 26 of 26 requirements covered, 31 linked artifacts, meets target 1.0.
Requirement ids: US-1..US-19 plus NFR-P1, NFR-P2, NFR-S1, NFR-S2, NFR-A1, NFR-I1, NFR-C1.
Artifact ids: AC-1..AC-31.

| Requirement | Artifacts |
|---|---|
| US-1 | AC-1, AC-2 |
| US-2 | AC-3, AC-4 |
| US-3 | AC-5, AC-6 |
| US-4 | AC-7, AC-8 |
| US-5 | AC-9, AC-10, AC-11 |
| US-6 | AC-12, AC-13 |
| US-7 | AC-14, AC-15 |
| US-8 | AC-16, AC-17 |
| US-9 | AC-18, AC-19 |
| US-10 | AC-20 |
| US-11 | AC-21, AC-22 |
| US-12 | AC-23 |
| US-13 | AC-24 |
| US-14 | AC-25 |
| US-15 | AC-26 |
| US-16 | AC-27 |
| US-17 | AC-28 |
| US-18 | AC-29 |
| US-19 | AC-30, AC-31 |
| NFR-P1 | AC-1 |
| NFR-P2 | AC-29 |
| NFR-S1 | AC-2 |
| NFR-S2 | AC-18 |
| NFR-A1 | AC-16 |
| NFR-I1 | AC-16 |
| NFR-C1 | AC-7 |

Edge feature map (hand-in-hand): F1 hyper-partitioned history to US-12/AC-23 serves phases 71,77,78; F2 continuous rollups to US-13/AC-24 serves phases 66,78; F3 compression/downsampling to US-14/AC-25 serves phases 46,66,76; F4 analytics pushdown to US-15/AC-26 serves phases 76,78; F5 ordered event log to US-16/AC-27 serves phases 66,67,75; F6 causal recall to US-17/AC-28 serves phases 61,66; F7 hybrid retrieval to US-18/AC-29 serves phases 46,63-66,70. Decomposition US-11/AC-21,AC-22 proposes 10 Linear issues (phases 46,61,66,67,68,71,74,76,77,78) with 20+ sub-issues and 10 Notion mirror rows under trace key substrate:m<ver>:p<num>, 0 external creates before approval.

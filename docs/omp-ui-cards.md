# Omp UI cards: substrate feature usage, inline in the stream

Substrate 50 cross-cutting programme (Linear UI1–UI12 under P-SPE-39 parent SPE-53154). Goal: as a session streams in Omp, substrate features announce themselves where they act — steering a session, halting a loop, applying precedent — instead of only in JSON tool results nobody reads.

## Mechanism (what Omp actually offers)

Verified against Omega-Prime `docs/build-aesthetics.md` (§ Extension contract): extensions are trusted Python callables on a `before_model` hook seam; there is no substrate-side native component API and no plugin loader to call. Tool results, however, render inline in the Omp stream (markdown included). The card contract is therefore **additive markdown in tool replies**: a reply may carry a `card` string beside its structured fields, formatted by `packages/mcp-server/src/ui-cards.ts`, gated by `SUBSTRATE_UI_CARDS=on` (default off; off is byte-identical replies). Native components, if the extension seam grows UI hooks, replace the formatter output without changing tool shapes.

Cards carry ids, states, counts and reasons only — never payload/summary text (same display rule as the dashboard panel contract).

## Rollout

| Card | Tool reply | Issue | State |
| --- | --- | --- | --- |
| Loop health | `loop_health` (`card` when flag on) | UI2 | **This slice** |
| LSS steering | `steering_receipts` / steering guidance | UI1 | Programmed; needs receipts-shape slice |
| Loop budget | `loop_budget` | UI3 | Programmed |
| Verdict trail | `verdict_trace` | UI4 | Programmed |
| Gate precedent | `gate_precedent` | UI5 | Programmed |
| Failure pre-flight | `failure_preflight` | UI6 | Programmed |
| Diff-risk | `diff_risk` | UI7 | Programmed |
| Replay digest | `loop_replay` | UI8 | Programmed |
| Dependency hold | `loop_dependencies` | UI9 | Programmed |
| Programme frontier | `programme_frontier` | UI10 | Programmed |
| Subgraph compose | `subgraph_list` / instantiate replies | UI11 | Programmed |
| Session usage digest | new rollup read | UI12 | Programmed |

Each follows this slice's pattern exactly: pure formatter in `ui-cards.ts`, additive `card` behind the same flag, pure formatter tests plus a service flag on/off test.

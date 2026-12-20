# Phase-aware steering (F24)

Substrate 40, SPE-51542. A steering directive can be addressed to a loop-phase boundary ("when you leave `execute`") instead of to "now". It is held out of the inbox until the target session declares that seam itself, then handed to the inbox as an ordinary, acknowledgeable directive.

Off by default: `SUBSTRATE_STEERING_PHASES=on` (it also needs `SUBSTRATE_PLANNING_STEERING`). With the flag off the four tools are not registered and the steering queue and directives read are unchanged. `SUBSTRATE_STEERING_PHASES_TTL_S` (default 86400, clamped to 60..604800) is how long a staged directive waits for a seam. No migration.

## Tools

| Tool | Who | What |
|---|---|---|
| `steering_phase_queue` | an agent author (proves its own live session) or an operator (names `repo_id`) | Stage a directive for `at: {phase, edge}`, `phase` one of `discuss plan execute verify ship any`, `edge` `enter` or `exit`. Optional `requires` holds delivery until a loop-graph node is in a state (`node_state_in`, with `graph_id` and `node_id`) or the session is in a steering state (`session_state_in`). Returns `staged_id`, which becomes the directive id. |
| `steering_phase_seam` | the target session only (own binding) | Declare a boundary. Due items whose preconditions hold are enqueued, once each. Reply: `delivered`, `held` (reason codes only), `cancelled`, `expired`. |
| `steering_phase_list` | the target's owner, or an operator | Metadata only: staged id, boundary, kind, priority, the keys of `requires`, author, expiry. Never a body. |
| `steering_phase_cancel` | the agent author (own session) or an operator | Withdraw a staged directive before its seam. |

## Rules

- **Never mid-step.** Before the seam the directive is in no inbox, directive overlay, `steering_list`, `steering_wait` or `steering_phase_list` body. Nothing detects a seam automatically: the session declares it, so a harness (or skill) must call `steering_phase_seam` at loop transitions, or staged items expire by TTL.
- **The inbox stays the authority.** Delivery re-enqueues as the stored author under the staged id, so the principal allowlist, agent kinds (annotate and redirect only; pause is human-only), the 1,024-byte agent cap, the hazard filter, the per-session rate limit and the audit all apply at that moment. A second hand-over is the inbox's own `duplicate-directive`, treated as delivered. A rate-limited item stays held; any other refusal cancels it with a note.
- **Holds.** A PAUSED or CONTEXT_REFRESH session never takes a directive. A node state the ledger cannot give (read failed or truncated) counts as unmet: held, never delivered on a guess.
- **Uniform not-found.** An unproven author session, a target not live in the same repository, an unknown target, oneself, a graph in another repository and a stranger's seam, list or cancel all answer the same `not-found`.
- **Caps.** 10 staged items per target session, 500 per process. The framed body (`[phase <edge>:<phase>] ` + redacted body) is checked against the size cap and, for an agent, the hazard filter when staged, so delivery cannot fail on either. A per-author cap is not built; the per-target cap bounds one author against one session.

## Storage

The ledger notes are the truth (`steering.phase.staged`, `.delivered`, `.cancelled`, `.expired` on the chain `steering-phase:<target>`; see `docs/event-vocabulary.md`); the in-process board is a cache. The staged note is stored before anything is staged (503 `steering-phases.unavailable` otherwise). After a restart the first seam, list or cancel for a target rebuilds its board from the newest 200 notes. If the ledger cannot answer, those calls answer 503 rather than act on a board they could not rebuild. A delivered note that cannot be stored leaves the item staged: the next seam's inbox `duplicate-directive` is treated as delivered and the note retried.

## Not built

An operator principal that has since left the steering allowlist is refused by the inbox at the seam (a `cancelled` note), not at stage. Automatic seam detection from `loop.transition` needs a session-to-node link that does not exist.

# Event vocabulary (Phase 17)

Every event source v1.3 adds maps onto the existing 12 `EVENT_KINDS` and onto
`SURFACES` — which gains the reviewed `zcode` agent surface (after
`rivet-agentos`), the `duet` agent surface (Claude Duet, see
[duet-surface.md](duet-surface.md)), the reviewed system surface `corpus`
for the corpus pipeline (see [corpus-surface.md](corpus-surface.md)) and
exactly one reviewed system surface, `substrate`, for host jobs, and the
reviewed `muse-agent` agent surface for Muse's F2 agent-authored steering
(see [muse-agent-surface.md](muse-agent-surface.md)) and the reserved
`anonymous` surface of an untokened live-steering caller
([ADR 0036](adr/0036-anonymous-live-steering.md)) — instead
of inventing kinds. This document is the reviewed mapping;
`packages/mcp-server/src/event-sources.ts` encodes the same mapping as the
typed `EVENT_SOURCES` table, and `event-sources.test.ts` asserts the two name
the same sources, kinds and actions, so they cannot drift. Later phases
implement against that table and add no kind and no surface (FOUND-02).

## Mapping rules

These apply to every source:

- **Closed vocabulary, both enums.** No kind is added; the only surfaces added since v1.2
  are `zcode` (reviewed agent surface after `rivet-agentos`, v1.10 phase 87),
  `duet` (reviewed agent surface after the swarm block),
  `corpus` (reviewed system surface for the corpus pipeline, owner ruling
  2026-12-25), `substrate` (host jobs, operator decision 2026-10-08),
  `muse-agent` (reviewed agent surface for Muse's F2 agent authorship, owner
  commission 2026-12-29), `anonymous` (an agent with no token, admitted to live
  steering only; it has no token and is never an operator, ADR 0036), the guest
  seats `guest-01` … `guest-16` after it (see [guest-tenants.md](guest-tenants.md))
  and the 15 reviewed swarm
  surfaces `swarm-a16-cloud` … `swarm-a30-custody` (`REVIEWED_SURFACE_ADDITIONS` in
  `scripts/phase-close-check.ts`). `normalizeEvent`
  keeps refusing anything else. A source with no fitting surface is not
  emitted under a wrong one: it is dropped and counted by its emitter.
- **Host jobs emit as `substrate`.** The hourly anchor, the skills sync, the
  dispatcher, the session provider and any other non-agent host job emit under surface `substrate`,
  with `payload.runtime` naming the job (`anchor`, `skills-sync`,
  `dispatcher`, `session-provider`, …). A `substrate` token is bound to its surface exactly like a
  swarm token. `attributedSurface` refuses it naming any other surface.
- **`payload.action` is the discriminator** for events a component records
  about itself, following the existing use (`action: "expired"` on the reap
  event, `"released"` / `"stolen"` on lease events). New concepts become
  `payload.action` values, never kinds: `skill.propose`, `skill.approve`,
  `skill.decline`, `skill.retire`, `skill.approve.refused`, `docs.ingest`,
  `docs.search`, `teachable`, `anchor`, `mirror`, `dispatch`, `approval`,
  `skills.sync`, `dod`, `doctor`, `slo.transition`, `docs.freshness`, `docs.canary`,
  `index.archive`, `alert`, and the v1.6 actions `session.checkpoint`, `session.rollback`,
  `session.rollback.refused`, `memory.forget`, `memory.capsule.export`,
  `memory.capsule.redact`, `anchor.signer.rotate`, `anchor.reanchor`, and the v1.7 actions `docs.corpus.ingest`, `docs.corpus.refused`,
  `docs.corpus.root`, `worktrees.report`, `worktree.prune`, `docs.sync` and `docs.planning` (the server's own
  planning refresh, `docs.planning`, had no row until phase 65).
- **Reserved actions are not writable through `events_emit` or `POST /events`.** A reader trusts `anchor.signer.rotate`, `anchor.reanchor`, `session.checkpoint`, `session.rollback`,
  `session.rollback.refused`, `session.rollback.forget_batch`, `memory.forget` and `docs.corpus.root` by their action alone, and the event carries no proof of its writer, so both
  doors refuse them with a `reserved-action` error (nothing written) unless the caller is an operator emitting as its own surface; the server's own emits do not
  pass those doors (`RESERVED_NOTE_ACTIONS` in `packages/mcp-server/src/reserved-actions.ts` is the one list). `docs.canary` is the one host-job action in it: the docs canary's
  report feeds the recall gauge and the `corpus` fabric row, so only the `substrate` token acting as itself may write it, and an operator's token is refused too. The data plane's own `court.ruled`, `loops.checkpoint.segment` and `loops.dependency.notice` notes are reserved the same way.
- **`consistency.finding`** (v1.19 phase 132) is a `warning` from the operator-run consistency checks and the daily cross-layer reconcile, stored
  only with `SUBSTRATE_CONSISTENCY_EVENTS=on`. Its payload names `check`, `plane`, `code`, `count` and at most 20 `ids` or `hashes`, never text. No reader
  treats it as authoritative, so it is not reserved. See [cross-resource-consistency.md](runbooks/cross-resource-consistency.md#events).
- **`payload.runtime` names a non-agent producer** acting for an agent or for
  the host (`herdr`, `agentos`, `anchor`, `dispatcher`, `skills-sync`,
  `doctor` — the runtime doctor, uplift-3 N1, one `warning` per drift class
  with `payload.class` and `payload.checks[{check, expected, actual}]`; never
  a value from an env file; `slo` — the SLO notifier, uplift-3 N2, one
  `warning` per sustained breach or open breaker and one `note` per sustained
  recovery, with `payload.objective`, `state`, `observed`, `target`, deduped
  through the SLO checkpoint so a restart never repeats a transition;
  `docs-freshness` — uplift-4 S7, one `warning` per dataset per breach when an
  accepted merge-trigger has no recorded ingest after
  `SUBSTRATE_DOCS_TRIGGER_LAG_MIN` and one `note` when it clears, with
  `payload.state`, `dataset`, `commit`, `lag_seconds`, deduped through the
  docs state file (v1.7 phase 65 judges the corpus under the same action, with
  `payload.dataset` `corpus`, when `SUBSTRATE_CORPUS=on` and its last ingest is older than
  `SUBSTRATE_CORPUS_FRESH_MAX_AGE_S`: `payload.lag_seconds` and `threshold_seconds`, no `commit`);
  `corpus-sync` — v1.7 phase 65, one `note` per `substrate corpus` sync with
  `payload.repo`, `trigger` (`manual`, `watch`, `hook`, `sweep`, `reconcile`), `outcome`
  (`ok`, `partial`, `failed`, `skipped`), `lag_s`, the counts (`added`, `changed`, `updated`,
  `tombstoned`, `refused`, `failed`) and `duration_ms`, never a path or text; the server reads only `lag_s`;
  `docs-canary` — the opt-in live golden canary, one
  `warning` per changed failing set, with `payload.failing[{fixture, failed}]`, and (v1.7 phase 70) one `note` per
  run that measured the golden set, with `payload.golden_recall5` and `golden_asked`, which the warning also carries
  as `golden_recall5` when it was measured;
  `index-archive` — uplift-4 S2, one `note` per finished index snapshot with
  `payload.snapshot`, `createdAt`, `serverVersion`, `schemaHash` and per-table
  `rows`, `bytes`, `sha256`, never rows or a path; `alert` — uplift-4 S3, one
  `warning` from `substrate-alert@.service` when a watched unit fails, with
  `payload.unit` and `payload.result`).
- **The original type always travels.** Where a source has its own event type
  (herdr's `pane.*`), the exact type is kept in a payload field
  (`payload.herdr_type`), the v1.1 swarm precedent (`payload.swarm_type`). An
  unmapped type is a test failure in that source's mapper, not a silent
  `note`; at runtime an unknown herdr type still becomes a `note` carrying
  `herdr_type`.
- **Success is `note`, refusal or failure is `warning`.** Work an agent does
  is the work kind (`tool.call`, `session.start`, `session.end`). A refusal
  records rule names, reasons and hashes only, never the refused value.
- **Never content, only hashes and lengths** for anything sensitive: typed
  desktop text (length plus sha256), screenshots (sha256 plus dimensions,
  never bytes), teachables and skills (`content_sha256`), docs pages
  (`content_sha256`, source URL).
- **Desktop action payloads (`desktop.action`)** name hashes, never values:
  `type` carries `text_len` plus `text_sha256`; `screenshot` carries `sha256`
  plus `width` and `height`; `click` carries `x`, `y`, `button`, `double`;
  `key` carries `keys` verbatim only for modifier chords and fixed
  non-printing keys, otherwise `keys_len` plus `keys_sha256`. The active-window
  title and screenshot path travel in the tool reply, never in the event.
- **`repo` is set only where the event is work in that repo.** The brief
  lists recent actions per repo, so any periodic event carrying `repo` would
  crowd a repo's brief. No periodic row carries `repo`.

## The mapping

<!-- event-sources:start -->

| id | phase | kind | surface | action | runtime | repo | periodic |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `herdr.agent_detected` | 19 | `session.start` | `herdr-agent` | — | `herdr` | pane cwd slug | no |
| `herdr.status_changed` | 19 | `note` | `herdr-agent` | — | `herdr` | pane cwd slug | no |
| `herdr.pane_exited` | 19 | `session.end` | `herdr-agent` | — | `herdr` | pane cwd slug | no |
| `herdr.other` | 19 | `note` | `herdr-agent` | — | `herdr` | — | no |
| `muse.tool_call` | 19 | `tool.call` | `muse` | — | — | pane cwd slug, plus branch | no |
| `cursor.stop` | 19 | `session.end` | `cursor` | — | — | — | no |
| `skills.propose` | 21 | `note` | `caller` | `skill.propose` | — | `swcstudiospace/agent-skills` | no |
| `skills.propose.refused` | 21 | `warning` | `caller` | `skill.propose` | — | — | no |
| `skills.propose.failed` | 21 | `warning` | `caller` | `skill.propose` | — | — | no |
| `skills.approve` | 21 | `note` | `caller` | `skill.approve` | — | `swcstudiospace/agent-skills` | no |
| `skills.decline` | 21 | `note` | `caller` | `skill.decline` | — | `swcstudiospace/agent-skills` | no |
| `skills.retire` | 21 | `note` | `caller` | `skill.retire` | — | `swcstudiospace/agent-skills` | no |
| `skills.approve.refused` | 21 | `warning` | `caller` | `skill.approve.refused` | — | — | no |
| `skills.sync.refused` | 22 | `warning` | `substrate` | `skills.sync` | `skills-sync` | — | yes |
| `docs.search` | 25 | `note` | `caller` | `docs.search` | — | — | no |
| `docs.search.failed` | 25 | `warning` | `caller` | `docs.search` | — | — | no |
| `docs.ingest` | 25 | `note` | `caller` | `docs.ingest` | — | — | no |
| `docs.ingest.refused` | 25 | `warning` | `caller` | `docs.ingest` | — | — | no |
| `docs.corpus.ingest` | 63 | `note` | `caller` | `docs.corpus.ingest` | — | — | no |
| `docs.corpus.refused` | 63 | `warning` | `caller` | `docs.corpus.refused` | — | — | no |
| `docs.corpus.root` | 69 | `note` | `substrate` | `docs.corpus.root` | — | — | no |
| `docs.sync` | 65 | `note` | `caller` | `docs.sync` | `corpus-sync` | — | no |
| `docs.planning` | 65 | `note` | `substrate` | `docs.planning` | — | — | yes |
| `memory.retain.failed` | 26 | `warning` | `memory-writer` | `memory.retain` | — | — | no |
| `memory.write.accepted` | 26 | `note` | `memory-writer` | — | — | — | no |
| `memory.write.conflict` | 26 | `note` | `memory-writer` | — | — | — | no |
| `memory.write.quarantined` | 26 | `warning` | `memory-writer` | — | — | — | no |
| `memory.write.denied` | 26 | `warning` | `memory-writer` | — | — | — | no |
| `desktop.action` | 30 | `tool.call` | `caller` | `click`, `type`, `key`, `screenshot` | — | — | no |
| `anchor.written` | 28 | `note` | `substrate` | `anchor` | `anchor` | — | yes |
| `anchor.failed` | 28 | `warning` | `substrate` | `anchor` | `anchor` | — | yes |
| `doctor.drift` | 33 | `warning` | `substrate` | `doctor` | `doctor` | — | yes |
| `slo.transition` | 33 | `warning` | `substrate` | `slo.transition` | `slo` | — | yes |
| `slo.recovered` | 33 | `note` | `substrate` | `slo.transition` | `slo` | — | yes |
| `docs.freshness` | 25 | `warning` | `substrate` | `docs.freshness` | `docs-freshness` | — | yes |
| `docs.freshness.recovered` | 25 | `note` | `substrate` | `docs.freshness` | `docs-freshness` | — | yes |
| `docs.canary` | 25 | `warning` | `substrate` | `docs.canary` | `docs-canary` | — | yes |
| `docs.canary.report` | 70 | `note` | `substrate` | `docs.canary` | `docs-canary` | — | yes |
| `index.archive` | 28 | `note` | `substrate` | `index.archive` | `index-archive` | — | yes |
| `alert` | 33 | `warning` | `substrate` | `alert` | `alert` | — | yes |
| `teachable.accepted` | 29 | `note` | `memory-writer` | `teachable` | — | — | no |
| `mirror.failed` | 23 | `warning` | `lease-holder` | `mirror` | — | — | no |
| `mirror.ok` | 38 | `note` | `lease-holder` | `mirror` | — | — | no |
| `mirror.relation.ok` | 38 | `note` | `substrate` | `mirror` | — | — | no |
| `mirror.relation.failed` | 38 | `warning` | `substrate` | `mirror` | — | — | no |
| `lease.release.dod` | 23 | `note` | `lease-holder` | `released` | — | graph repo via placeOf | no |
| `dod.refused` | 23 | `warning` | `lease-holder` | `dod` | — | — | no |
| `dod.approved` | 38 | `note` | `lease-holder` | `dod` | — | graph repo via placeOf | no |
| `memory.mental_model.refresh` | 40 | `note` | `substrate` | `memory.mental_model.refresh` | — | — | yes |
| `memory.mental_model.refresh.failed` | 40 | `warning` | `substrate` | `memory.mental_model.refresh` | — | — | yes |
| `dispatch.outcome` | 24 | `note` | `substrate` | `dispatch` | `dispatcher` | — | yes |
| `dispatch.failed` | 24 | `warning` | `substrate` | `dispatch` | `dispatcher` | — | yes |
| `lanea.session_start` | 32 | `session.start` | `claude-code` | — | `agentos` | — | no |
| `lanea.session_end` | 32 | `session.end` | `claude-code` | — | `agentos` | — | no |
 | `lanea.approval` | 33 | `note` | `claude-code` | `approval` | `agentos` | — | no |
 | `lanea.approval.denied` | 33 | `warning` | `claude-code` | `approval` | `agentos` | — | no |
| `railway.scale.applied` | 45 | `note` | `substrate` | `railway.scale` | `railway` | — | no |
| `railway.scale.refused` | 45 | `warning` | `substrate` | `railway.scale` | `railway` | — | no |
| `railway.deploy.applied` | 45 | `note` | `substrate` | `railway.deploy` | `railway` | — | no |
| `railway.deploy.refused` | 45 | `warning` | `substrate` | `railway.deploy` | `railway` | — | no |
| `db.endpoint` | 48 | `note` | `substrate` | `db.endpoint` | `mcp-server` | — | no |
| `session.checkpoint` | 55 | `note` | `caller` | `session.checkpoint` | — | — | no |
| `session.rollback` | 55 | `note` | `caller` | `session.rollback` | — | — | no |
| `session.rollback.refused` | 55 | `warning` | `caller` | `session.rollback.refused` | — | — | no |
| `memory.forget` | 57 | `note` | `caller` | `memory.forget` | — | — | no |
| `memory.capsule.export` | 60 | `note` | `caller` | `memory.capsule.export` | — | — | no |
| `memory.capsule.redact` | 60 | `note` | `caller` | `memory.capsule.redact` | — | — | no |
| `anchor.signer.rotate` | 59 | `note` | `caller` | `anchor.signer.rotate` | — | — | no |
| `anchor.reanchor` | 59 | `note` | `caller` | `anchor.reanchor` | — | — | no |
| `planning.changed` | 52 | `note` | `substrate` | — | — | origin remote of the planning checkout | no |
| `steering.queued` | 58 | `note` | `substrate` | `steering.queued` | — | — | no |
| `worktrees.report` | 68 | `note` | `caller` | `worktrees.report` | — | — | no |
| `worktree.prune` | 68 | `note` | `caller` | `worktree.prune` | — | the pruned worktree's repository (omitted for a local-only one) | no |
| `worktree.merge_back` | 68 | `note` | `caller` | `worktree.merge_back` | — | the merged-back worktree's repository (omitted for a local-only one) | no |
| `steering.session_ended` | 71 | `note` | `caller` | `steering.session_ended` | — | closed live session's repository | no |
| `steering.refused` | 71 | `warning` | `caller` | `steering.refused` | — | — | no |
| `muse.brief_writer` | 19 | — | — | — | — | — | no |
| `memory.retain` | 26 | — | — | — | — | — | no |
| `memory.recall` | 26 | — | — | — | — | — | no |
| `agent_card` | 29 | — | — | — | — | — | no |
| `verify` | 28 | — | — | — | — | — | no |
| `issue_get` | 23 | — | — | — | — | — | no |
| `graph_find` | 23 | — | — | — | — | — | no |
| `skills.sync` | 22 | — | — | — | — | — | no |
| `railway.list` | 45 | — | — | — | — | — | no |
| `railway.monitor` | 45 | — | — | — | — | — | no |
| `railway.scale_suggest` | 45 | — | — | — | — | — | no |
| `railway.cost` | 45 | — | — | — | — | — | no |
| `session-provider.dispatched` | 129 | `note` | `substrate` | `dispatch` | `session-provider` | — | no |
| `session-provider.claimed` | 129 | `note` | `substrate` | `claim` | `session-provider` | — | no |
| `session-provider.completed` | 129 | `note` | `substrate` | `complete` | `session-provider` | — | no |
| `session-provider.failed` | 129 | `warning` | `substrate` | `fail, cancel` | `session-provider` | — | no |

<!-- event-sources:end -->

Surface rule names: `herdr-agent` is the agent herdr detected, mapped onto
`SURFACES` by Phase 19's fixed table; `caller` is the authenticated caller,
never body-supplied; `memory-writer` is the memory's writer; `lease-holder`
is the lease holder. A fixed name is always that surface.

The four `memory.write.*` rows share one emitter (`auditMemoryWrite`) and no `payload.action`; the payload keys
are `outcome`, `reason` (`accepted` on a plain acceptance), `scope`, `kind`, `strategy`, `review_id` and
`quarantine_id`. An accepted write adds `entry_id`: the id of the entry the gate stored, read from the gate's
result and never from the request, so a caller cannot choose it. It is a payload key on the existing `note`
(or, for an accepted write the read-back could not verify, `warning`), not a new kind or surface. Refused,
quarantined and conflicting writes stored nothing and carry no `entry_id`. Events written before the key
existed lack it; the consistency verifier pairs those by writer, scope, kind and time
([consistency-verify.md](runbooks/consistency-verify.md#limits-stated-plainly)).

The three `skills.propose` rows share `payload.action: "skill.propose"` and are told
apart by kind and `payload.status`: a `note` for an outcome, a `warning` with status
`refused` for a guard's refusal, a `warning` with status `failed` for a git or `gh`
step that failed. Their payloads carry hashes, names and rule names, never skill
content; the detail is in [skills-propose.md](skills-propose.md).

The four `skills.approve`, `skills.decline`, `skills.retire` and `skills.approve.refused`
rows are the operator's decisions on the skills registry (`skills_approve`, uplift-5 S5a):
a `note` carrying `name`, `pr_number`, `pr_url`, `decided_by` and, for approve and retire,
the `merge_sha` the decision is about; a `warning` for an attempt the rules refused,
carrying `decision`, `name` when it was a valid one, and `rule` from a closed list and no
free text. A decision that changed nothing (`exists`) emits nothing. See
[skills-propose.md](skills-propose.md#approving-a-skill).

The Railway write rows (Phase 45, D45-f) are `railway.scale` and `railway.deploy`, both
from the fixed `substrate` surface with `runtime` `railway`. An applied write is a `note`;
a write the gate refused, or that failed at Railway, is a `warning`. Their payloads carry
`action`, `runtime`, `status`, `environment_id`, `service_id`, the refusal code when there
is one, and the approval reference when one was valid. They never carry the token or a
request body. The four Railway reads emit nothing (D45-b).

## Live-session events and shared history (phase 71)

This is the implemented producer contract, not a deployment or passing-test claim. It adds no event kind or surface. Live public handles are metadata, never authorization credentials; generic event queries keep their existing historical authorization and `include_payload` behavior.

- **Refused target:** `warning`, `payload.action: "steering.refused"`, from the authenticated caller (or fixed system fallback). Payload is exactly the fixed action/operation, trusted `caller_surface`, `operator`, and `target_sha256`. The hash is SHA-256 of `substrate.live-session-refusal.v1`, a NUL separator and the bounded requested identifier. Neither summary, payload nor top-level `session_id` contains that raw target, proof, ownership/existence reason or private body. Refusal auditing is best-effort; failure never adds `audit: unrecorded` or changes the common not-found response. Mandatory principal 429 does no refusal audit or target lookup.
- **New live state transitions:** existing `note` / `warning` (PAUSED), public session/repo/state/time and optional previous state. Acknowledgement extras are restricted to public `directive_id` and fixed `via: "steering_acknowledge"`. No snapshot spread, steering text, planning hash, proof/hash or private command count is published.
- **Queue wake hint:** existing `note`, fixed `substrate` surface, `action: "steering.queued"`, public `directive_id`, `session_id`, `non_blocking: true`. It carries no directive action/priority/body/count.
- **Explicit committed close:** existing `note`, `action: "steering.session_ended"`, public `session_id`, `repo_id`, SQL `closed_at`, `non_blocking: true`; top-level session/repo are public metadata. Older events may carry legacy removal-decision fields; they are historical records, not the new close contract. Generic `session.end` remains historical append and never revokes a live handle.
- **New private docs-search notes:** fixed public summary and allowlisted action/live session/repo/non-blocking metadata only, on both success/failure paths. Privately augmented question, directions, planning hash, nested backend extras, proof/hash and directive bodies/counts never enter the shared row. Ordinary search attribution is still historical.
- **Legacy persistence warning:** historical `steering.persist_failed` rows remain readable, but the restart-cache writer and its producer catalog row were removed. Authority failure returns typed `session-unavailable`, not a successful cache save warning. No event kind was removed or added.

Illustrative refusal payload (the hash placeholder is not a wire value):

```json
{
  "action": "steering.refused",
  "operation": "steering_list",
  "caller_surface": "omp",
  "operator": false,
  "target_sha256": "<domain-separated SHA-256>"
}
```

HTTP MCP prepares live targets/budgets before generic audit; one boundary refusal prevents all batch dispatch. Otherwise required mutation audit precedes effects. Generic audit stores canonical argument digest/structural keys, not plaintext live target context or proof. Historical audit/checkpoint labels and prior query authorization are unchanged.

Lifecycle SQL mutations report truthful public receipts even if the subsequent public note fails: issue/update/close return `event_stored: false` rather than hiding the committed effect. This is not the required generic-audit gate (which remains pre-effect). Later close never rewrites an accepted queue/ack/state receipt into a false no-effect refusal. Private read/hint release still requires the final SQL authorization check; a committed movement can retain applied metadata while its hint is withheld.

**No retroactive confidentiality:** previously published rows are not rewritten, scrubbed or newly access-controlled by this cutover. Old live events may contain previously published directions/hashes. Caller-controlled `events_emit` remains historical storage, not a confidential channel. Cache, ledger and presence cannot reconstruct binding credentials or lost terminal authority records. Full operating/recovery limits: [Live Steering](live-steering.md).

## Session checkpoint and rollback events

Phase 55 defines the ledger events for session checkpoints and rollbacks, using existing
kinds only. Each is emitted from the caller's own surface (the authenticated caller, never
body-supplied) with `session_id` set to the session it concerns, so it chains into that
session. None carries `repo` (a per-turn checkpoint would crowd a repo's brief) or a
`runtime`. The contract is encoded and validated in
`packages/mcp-server/src/session-events.ts`. The tools `session_checkpoint`,
`session_rollback_plan` and `session_rollback_commit` (registered in `mcp.ts`, admitted in
`admission.ts`, listed in `packages/audit/src/policy.ts`) build and emit them, and the
`substrate session` CLI reaches them over the MCP endpoint (`/mcp`); see the tools paragraph below.
`checkpoint_verify` and `memory_verify` are read-only tools that resolve a checkpoint or a
memory entry to its hourly root and emit nothing.

- `session.checkpoint` (`note`, `payload.action: "session.checkpoint"`): `ckpt_id`
  (`ckpt_` + 26 characters of `0-9a-z`), `seq` (integer >= 1, per session), `trigger`
  (`turn`, `plan-step`, `steering`, `manual`, `pre-restore`, `baseline`), `git_tree` (40 or
  64 lowercase hex), optional `git_base_commit` (same), optional `branch` (<= 200),
  `manifest_sha256` (64 hex), `file_count`, `skipped_count` (integers >= 0), optional
  `transcript_ref`, optional `chain_head {event_id, hash}`, optional `plan_ref {phase?,
  step?}` (each <= 64), optional `prev_ckpt_id` and optional `taken_at_ms` (integer >= 0,
  epoch milliseconds when the client pinned the snapshot; a checkpoint written without it stays valid).
- `transcript_ref`: `surface` (a `SURFACES` member), `session_locator` (1..128, an opaque
  id such as a session uuid or conversation id, never a path: no `/`, `\`, `~` or space),
  optional `entry_id` (1..64), optional `turn_no` (integer >= 0), optional
  `parent_entry_id` (1..64), optional `prefix_sha256` (64 hex). At least one of `entry_id`
  and `turn_no` is required.
- `session.rollback` (`note`, `payload.action: "session.rollback"`): `rollback_id` (`rb_` +
  26 characters), `from_ckpt_id`, `to_ckpt_id`, `target_event_id`, `target_hash` (64 hex),
  `pre_restore_tree` (git hex), `pre_restore_ckpt_id`, `files_added`, `files_modified`,
  `files_deleted` (integers >= 0), `memory {superseded_entries, forgotten_documents}` and
  `transcript` (`moved-leaf`, `marker-only`, `unsupported`, `stale`).
- `session.rollback.refused` (`warning`, `payload.action: "session.rollback.refused"`):
  `reason` (`not-authorized`, `session-busy`, `target-not-found`, `chain-unverified`,
  `hash-mismatch`, `drift-detected`, `ledger-down`, `blob-missing`, `transcript-stale`,
  `invalid-request`), optional `to_ckpt_id`, optional `detail` (<= 300; the ledger redacts it).

**No content.** These payloads carry ids, counts and digests only: never file, diff, patch,
transcript or memory content. The validators reject any key that looks like content (`body`,
`content`, `text`, `bytes`, `diff`, `patch`, file contents), any unknown key, and any payload
over the ledger's 16000-byte cap.

**Rollback is an event, not a mutation.** A rollback is a NEW `session.rollback` event that
points at an earlier one through `target_event_id` and `target_hash`; the append-only ledger
is never rewritten or deleted from. A refused rollback is a `session.rollback.refused`
warning.

**The three tools (v1.6 phase 61).** `session_checkpoint` appends a `session.checkpoint` note as the caller's surface and attaches the ledger chain position (`chain_head`, the session's newest event, observed by the server) itself; a checkpoint id already recorded answers `stored: false` with the existing event. `session_rollback_plan` (read only) answers the target checkpoint, the later ones, the anchor verdict (`null` when it cannot be computed in time; it never blocks), how many of the caller's memory entries written in the session after the checkpoint a rollback would forget, and a `plan_digest` over the rollback id, session, target checkpoint and its event hash, and the sorted ids that would be forgotten, never over the later checkpoints. `session_rollback_commit` appends `session.rollback.refused`, or for `committed` recomputes the plan (a different digest answers `stale-plan` and changes nothing), forgets the memory after the target in batches of 50 (`memory.forget`, reason `rollback`; rows and ledger stay, recall stops serving them, Hindsight documents are deleted) and appends ONE `session.rollback` note with the real totals; it is idempotent by `rollback_id`. A checkpoint belongs to the surface that recorded it: another surface's checkpoint answers `not-found` (the CLI treats that as the `target-not-found` refusal). The server never touches a worktree and never reads a transcript. A commit made without a server plan (`local_only`) is accepted on the same checks and its note's summary says the checkpoint was not anchored.

**Which memory a rollback reaches.** The memory cut of a checkpoint is the EARLIER of its ledger record time and its `taken_at_ms`, so a checkpoint taken offline and recorded hours later still forgets what was written in between. A `taken_at_ms` more than 30 days before the record time or more than 30 seconds after it is ignored (the record time stands) and the `session_checkpoint` answer carries a warning that names why. The upper bound is `until_ms` (an integer, epoch milliseconds, on both `session_rollback_plan` and `session_rollback_commit`): memory created AFTER it belongs to the new timeline the session began once the rollback started and is never forgotten, so a commit delivered late (an offline rollback synced hours later) does not forget it. `until_ms` must not be more than 30 seconds ahead of the server clock or before the cut; absent means now. The CLI sets it to the instant the rollback began and keeps it in the pending journal, so a later sync plans and commits with the same bound. The plan digest covers the forgotten entry ids, so it covers the bound through them: a commit sent with another bound than its plan answers `stale-plan`.

**Anchoring.** The events ride the existing hourly Merkle root to Solana devnet with no
ledger, memo or anchors change (roots only, never event contents). Anchoring lags the hour
close by about an hour plus the 5 minute ingest lag, and `substrate verify` reports the hour
`pending` for up to 3 hours.

**Idempotent replay.** A checkpoint is sent with `idempotency_key` `ckpt:<session token>:<seq>`
and a rollback with `rb:<session token>:<rollback_id>`, plus the original `ts` on a replay. The
ledger only honours the key under `SUBSTRATE_EVENT_IDEMPOTENCY=accept` or `enforce`; the default
`off` ignores it, so a retried event would append a duplicate. A refusal carries no key: a
repeated refusal is a new fact.

## Memory forget events

Phase 57 defines the ledger note for forgetting memory, using an existing kind only. One
`note` per forget call (`payload.action: "memory.forget"`), emitted from the caller's own
surface with the target session's `session_id`; it carries no `repo` and no `runtime`. The
contract is encoded and validated in `packages/mcp-server/src/memory-forget.ts`. It is wired
to the service as `memoryForget` in `service.ts`, an internal method with no MCP tool or HTTP
route of its own: `session_rollback_commit` calls it for the entries a rollback forgets. The
Phase 60 and Phase 59 notes `memory.capsule.export`, `memory.capsule.redact`,
`anchor.signer.rotate` and `anchor.reanchor` are caller-surface notes with their own builders
(`capsule.ts`, `signer-set.ts`, `reanchor-plan.ts`). `substrate capsule` posts the two capsule
notes through the CLI event path (`packages/cli/src/capsule.ts`); an operator posts the signer
rotation with `events_emit` (`docs/runbooks/anchor-signer-rotation.md`). `anchor.reanchor` is written by the
operator-run `reanchor-run.ts --execute` (`reanchor.ts`) as an operator surface, in the hour's anchor session
(`anchor:<YYYY-MM-DDTHH>`), with idempotency key `reanchor:<period_start>:<new_tx_sig>`. The verifier
(`anchor-verify-deps.ts`, `followReanchor`) reads it from an operator surface only, as a pointer to the replacement
transaction, and still judges that transaction from the chain; the `anchors` row is never rewritten
(`docs/runbooks/devnet-reset-and-reanchor.md`). No other code emits it. The server emits none of them by itself.

- Payload: `forget_id` (`fg_` + 26 lowercase hex, derived from the sorted entry ids, the
  reason and the rollback or checkpoint id, so a retried call reuses it), `reason`
  (`rollback`, `expiry`, `operator`), `actor` (`agent`, `human`), `entry_count` (1..200),
  `entry_ids` (the first 50, sorted), `counts {marked, already_forgotten, already_superseded,
  missing}` and `plane {deleted, absent, pending, skipped}` (each sums to `entry_count`), and
  optional `session_id`, `checkpoint_id` and `rollback_id`.
- **Forgotten, not deleted.** The index row stays; its `superseded_by` is set to the marker
  `forgotten:<forget_id>`, so the brief and `memory_search` (without `include_superseded`)
  stop serving it at once. Its plane document is deleted afterwards; a plane failure never
  undoes the mark and is retried by re-running the same request. The ledger is never rewritten.
- **No content.** The note carries ids and counts only, never memory text.

## Silent sources

These deliberately emit nothing. A successful retain and every recall emit
nothing (reads do not emit, like `memory_search`); Agent Cards and `verify`
are reads; `issue_get` and `graph_find` are reads. A successful skills sync
emits nothing — only a refusal is a warning — and the synced tree is its
trail. The Muse brief writer is
deliberately not an event: a `note` with `repo` per refresh would enter that
repo's brief, change it, and re-trigger itself — the written `BRIEF.md` and
the writer's local counters are its trail.

The Railway reads (`railway_list`, `railway_monitor`, `railway_scale_suggest`, `railway_cost`)
emit nothing: an advisory scale suggestion is never applied, and the cost report is read,
not recorded.

## herdr agent to surface

Pinned from herdr 0.9.1's `IntegrationTarget` enum (`herdr api schema`) plus
the separate Muse reporter row. `HERDR_AGENT_SURFACES` in
`packages/collectors/src/herdr-map.ts` is the same table.

| herdr agent | surface |
| --- | --- |
| `claude` | `claude-code` |
| `codex` | `codex` |
| `opencode` | `opencode` |
| `pi` | `pi` |
| `omp` | `omp` |
| `hermes` | `hermes` |
| `cursor` | `cursor` |
| `grok` | `grok-build` |
| `muse` | `muse` |

`muse` is not an enum id. Muse reports `agent: "muse"` through
`pane.report_agent`, which takes a free-form string. The remaining enum ids
(`copilot`, `devin`, `droid`, `kimi`, `kilo`, `qodercli`, `qwen`,
`mastracode`, `antigravity_cli`) and any unknown id are not emitted. They
are counted as unmapped, by agent id. A pane with no agent emits nothing.

## Deferred producers

The engineering-board plugin emits as surface `hermes-eng-board`, which the
substrate refuses. Its mapping is surface `hermes` with `payload.runtime`
`eng-board`, recorded here; the fix lives in that plugin's repo, which no
v1.3 phase owns.

## Host-job surface

Host jobs get their own surface (operator decision 2026-10-08): the hourly
anchor, the skills sync, the dispatcher and any other non-agent host job emit
as fixed surface `substrate` with `payload.runtime` naming the job. The
server-side token variable follows the same convention as every other
surface. A job event with no agent session gets its own one-event session
(for example `anchor` under its period start, `dispatch` under its graph id),
as the `graph_bind` note does. Exact ids are each phase's discretion.

## Lane A

Lane A sessions and approvals emit as `claude-code` with `payload.runtime`
`agentos`, not as the `rivet-agentos` surface: the surface names the Lane A
claim identity Phase 24 fixes, while `runtime` names the producer acting for
it.

## Phase-close check

`bun run check:phase-close` (plan 17-03) runs the lock tests and diffs
`EVENT_KINDS` against the v1.2 baseline. Every later phase runs it: no later
PR widens the vocabulary.

## GSPL loop transition events (Phase 1, unit U1)

A loop transition is not a new `EVENT_KIND`. It maps onto an existing kind with
`payload.action: "loop.transition"`; the contract is encoded and validated in
`packages/mcp-server/src/loop-event.ts` (`LoopTransitionSchema` and
`parseLoopTransition`). A new concept is a new `payload.action` value, never a
new kind.

- Payload: `graph_id` (string), `node_id` (string), `phase` (`discuss`, `plan`,
  `execute`, `verify` or `ship`), `from_state` (string), `to_state` (string),
  `correlation_id` (string, the swarm correlation-id rule), `actor` (session or
  agent string), `evidence_refs` (string array, empty by default),
  `idempotency_key` (the 8-128 character rule), `wall_ts` (ISO 8601 datetime),
  `seq` (integer >= 0, the per-graph logical sequence) and `schema_version`
  (string, currently `"1"`).
- **Versioning.** `schema_version` is the wire version. A major version the
  parser does not know is refused with the typed code
  `unknown-schema-version`; it is never guessed, upgraded or defaulted.
  A minor under the current major still parses.
- **Inferred vs emitted.** `source` is declared by the caller: `emitted` for an
  FSM emission, `inferred` for a legacy projection diff. An event is only ever
  returned as emitted when the caller explicitly declares it; an undeclared
  source parses as inferred. Inferred events keep `inferred: true` on the
  event, through the whole `parseLoopTransition` result.

## Loop Contract registrations (FSM Program SB-1, SPE-45202)

A Loop Contract registration is not a new `EVENT_KIND` either. It maps onto
the existing `note` kind with `payload.action: "loop.contract.register"`;
the registry contract is encoded in
`packages/mcp-server/src/loop-contract-registry.ts` (`ContractRegistry`).
A new artefact kind is a new `artefact_kind` value in that module's closed
vocabulary, never a new kind here.

- Payload: `action` (`"loop.contract.register"`), `artefact_kind`
  (`version`, `table-pin`, `guard` or `mapping`), `contract_id` (string),
  `ref` (string, the artefact's human reference, for example
  `gspl-loop-contract@1.0` or `agent-substrate/loop-phase-states@1`),
  `digest` (the artefact's SHA-256, present on `table-pin` and `guard`
  registrations) and `actor` (string, when the caller names one).
- Host-job registrations (the seed, the operator-run
  `packages/mcp-server/src/contract-seed-run.ts`) emit as surface
  `substrate` with `payload.runtime` `contract-seed`, under the host-job
  surface rule above.
- The registry tables in the index (`contract_versions`,
  `contract_table_pins`, `contract_guards`, `contract_mappings`, migration
  steps 54–57) are the registry's truth; these events are their audit
  mirror. The read surface is the `contract_registry` MCP tool.

## HTIL bus questions (FSM Program SB-4, SPE-45222)

A blocking question on the shared HTIL bus is not a new `EVENT_KIND`
either. The bus's lifecycle maps onto the existing kinds with
`payload.action` values, following the loop convention; the bus contract
is encoded in `packages/mcp-server/src/loop-htil-bus.ts` (`HtilBus`).

- `loop.htil.ask` (kind `note`): a project asked a question, or a repeat
  ask of the same shape attached to the open item. Payload: `action`,
  `question_id`, `fingerprint` (the shape fingerprint), `project`,
  `graph_id`, `node_id` (when named), `deduped` (boolean, on ask
  records), `severity`, `blocking`.
- `loop.htil.answer` (kind `note`): the item was answered. Payload:
  `action`, `question_id`, `fingerprint`, `project`, `graph_id`,
  `node_id` (when named), `answer` (the answer text — the asking graph
  resumes from this event, so the answer travels in it), `answered_by`.
- `loop.htil.expired` (kind `warning`): an open question passed its SLA
  due and the sweep expired it — a finding, never a silent drop.
  Payload: `action`, `question_id`, `fingerprint`, `project`,
  `graph_id`, `node_id` (when named), `severity`, `due_at`.

- `loop.htil.escalated` (kind `warning`, F19, SPE-51527): an open question
  was escalated a step, by `htil_escalate` or by the escalating
  `htil_sweep` (both behind `SUBSTRATE_HTIL_ESCALATION`). Payload:
  `action`, `question_id`, `fingerprint`, `project`, `graph_id`,
  `node_id` (when named), `from_severity`, `to_severity`, `level`,
  `escalated_by`, `escalated_to` (the surfaces that may now answer),
  `due_at` (the restarted SLA), `reason` (when given). An escalation never
  answers a question and never applies its default.

Every bus record is emitted with a per-question session id
(`htil:<question_id>`), so the ledger's per-session chain check verifies
each question's records as their own chain (the fix for SPE-51559: a
session-less record fell into the shared empty-session bucket).

With `SUBSTRATE_HTIL_ROUTING=on`, `htil_ask` accepts `route_to` (up to 8
surfaces, recorded inside the first asker's jsonb, so there is no new
column); `htil_answer` then records the authenticated surface as
`answered_by` and accepts an answer only from an operator or a surface the
question was routed or escalated to (an unrouted question is operator-only).
With the flag off the answer rule is unchanged.

All four actions are reserved (`RESERVED_NOTE_ACTIONS` in
`packages/mcp-server/src/reserved-actions.ts`): a reader trusts them by
their action alone, so `events_emit` and `POST /events` refuse them;
only the bus's own server-side emits write them (through the `htil_ask`
/ `htil_answer` / `htil_escalate` / `htil_sweep` MCP tools and the operator-run bus sweep). The
`htil_questions` table in the index (migration step 58) is the queue's
truth; these events are its routing mirror. The read surface is the
`htil_queue` MCP tool.

## Delta rooms (v1.20, behind `SUBSTRATE_DELTA_ROOMS`)

All four are reserved (`RESERVED_NOTE_ACTIONS`): only the service writes them for an agent. See [delta-rooms.md](delta-rooms.md).

- `room.post` (kind `note`): a message accepted for sending, under the sender's surface. Payload: `action`, `to`, and the redacted `text`, or `withheld` for a task whose `graph:<id>` scope is registered.
- `room.post_failed` (kind `note`): that message was not delivered. Payload: `action`, `to`, `reason`.
- `room.wake` (kind `note`): notices queued for a post's recipients. Payload: `action`, `to`, `sessions`, `directive_ids` and, when some were not queued, `refused`.
- `room.message` (kind `note`): one message a read took from a thread, once, on the chain `room-msg:<thread id>`. Payload: `action`, `graph_id`, `thread_id`, `message_id`, `from`, `to`, `sent_at`. Nothing of the text.
- `room.watch` (kind `note`): a thread the watch bridge holds, on the chain `room-watch`. Payload: `action`, `graph_id`, `thread_id`, `to` (a surface, or null for the room).
- `room.watched` (kind `note`): a message the watch bridge has noticed, or had in its baseline, on the chain `room-watch:<thread id>`. Payload: `action`, `thread_id`, `message_id` (null once the baseline is complete).

## Huddles (v1.20, behind `SUBSTRATE_HUDDLE`)

All four are reserved. They are service notes on the chain `huddle:<graph_id>` and hold no words. See [delta-rooms.md](delta-rooms.md#huddles).

- `huddle.opened` (kind `note`): `huddle_id`, `graph_id`, `opened_by`, `participants`, `opened_at`, `deadline_at`, `max_turns`, `room_thread` (the room's Delta thread id; absent when Delta could not say).
- `huddle.turn` (kind `note`): `huddle_id`, `turn`, `by`.
- `huddle.held` (kind `note`): `huddle_id`, `reason` (`deadline` or `turn-limit`).
- `huddle.closed` (kind `note`): `huddle_id`, `closed_by`, `closed_at`.

## Agent message receipts (Substrate 40 F11, SPE-51524)

An agent-to-agent message (`steering_message`, behind `SUBSTRATE_STEERING_MESSAGING`) is a steering directive; its receipts are three notes on the message's own session chain, `steering-msg:<directive id>`, so each message's trail verifies as its own chain. No new `EVENT_KIND`. All three are reserved (`RESERVED_NOTE_ACTIONS`): a sender relies on them, so `events_emit` and `POST /events` refuse them and only the service writes them.

- `steering.message.queued` (kind `note`): the message was queued. Payload: `action`, `directive_id`, `from_surface`, `from_session`, `to_surface`, `to_session`, `repo`, `kind` (`annotate` or `redirect`), `queued_at`. Never the body.
- `steering.message.delivered` (kind `note`): the target's directives read first served the message (once per message). Payload: `action`, `directive_id`, `to_session`.
- `steering.message.read` (kind `note`): the target's owner said it read the message (`steering_mark_read`). Payload: `action`, `directive_id`, `to_session`.
- `steering.phase.staged` (kind `note`, F24, behind `SUBSTRATE_STEERING_PHASES`): a directive was staged for a loop-phase boundary of another session, on the target's own chain `steering-phase:<target session id>`. Payload: `action`, `staged_id`, `to_session_id`, `repo`, `author_principal`, `author_kind` (`human` or `agent`), `kind` (`annotate`, `redirect` or `pause`), `priority`, `body` (redacted, framed `[phase <edge>:<phase>] `), `at` (`{phase, edge}`), `requires`, `staged_at_ms`, `expires_at_ms`.
- `steering.phase.delivered`, `steering.phase.cancelled`, `steering.phase.expired` (kind `note`, F24): the staged directive was handed to the inbox at the target's seam (payload also `directive_id`, equal to `staged_id`), withdrawn or refused at the seam (`reason`), or reached its expiry unreached. Payload: `action`, `staged_id`, `to_session_id`. A restart rebuilds the open items by folding the newest 200 notes of the chain; duplicate and out-of-order notes are tolerated.
- `event.ack` (kind `note`, G14, behind `SUBSTRATE_EVENT_ACK`): a consumer's acknowledgement of one event, written by `events_ack` on the acknowledged event's own chain `ack:<event id>`, attributed to the caller's surface. Payload: `action`, `event_id`, `outcome` (`applied`, `declined` or `failed`), `reason` (redacted, at most 240 characters; required unless applied), `consumer`.
- `consumer.checkpoint`, `consumer.reset` (kind `note`, G7, behind `SUBSTRATE_CONSUMERS`): a consumer's position in the ledger, on its own chain `consumer-checkpoint:<surface>:<name>`. A checkpoint is written by `consumer_checkpoint` under the consumer's own surface (payload `action`, `name`, `cursor`: a `<ts>|<event id>` cursor); a reset by `consumer_reset` under an operator's (payload `action`, `name`, `consumer_surface`, `to_cursor` (a cursor, or null for the start), `reason`).
- `verdict.record` (kind `note`, J4, behind `SUBSTRATE_VERDICTS`): one node of the verdict provenance graph, written by the service on the single chain `verdict-provenance` under the surface that recorded it. Payload: `action`, `node_kind` (`finding`, `fix`, `rereview`), `ref`, `graph_id`, `pr_url`, and per kind `severity` and `summary` (finding), `targets` (the findings a fix answers or a re-review judges), `change` (fix), `outcome` (`resolved`, `unresolved`, `dismissed`; re-review). The graph is the fold of the chain; a record that breaks the integrity rules in the order it arrived is skipped.
- `gate.precedent.applied` (kind `note`, J5, behind `SUBSTRATE_GATE_PRECEDENT`): a loop applied (`applied: true`) or consulted and set aside (`applied: false`) a precedent, written by the service on the session `gate-precedent:<graph>` under the recording surface. Payload: `action`, `applied`, `from` (the answered HTIL question ids relied on), `node_id`, `answer`.
- `diff.risk.record` (kind `note`, J6, behind `SUBSTRATE_DIFF_RISK`): one gate run on one change, written by the service on the single chain `diff-risk` under the recording surface. Payload: `action`, `ref` (the change), `gate`, `outcome` (`pass`, `fail`), `repo`, the change's shape (`key`, `coarse_key`, `size`, `files`, `classes`, `changed_lines`, `file_count`) and optionally a redacted `reason`. The first outcome per change and gate is the observation. Paths are never stored.
- `failure.record` (kind `note`, J7, behind `SUBSTRATE_FAILURE_MODES`): one distilled loop failure, written by the service on the single chain `failure-library` under the recording surface. Payload: `action`, `class` (`budget`, `churn`, `conflict`, `gate-fail`, `infra`, `other`, `spec`, `stall`), `pattern` (a 16-hex key over the class and the normalised message), `normalised` (the message with URLs, ids, paths and numbers replaced), `message` (redacted, at most 240 characters), `graph_id`, `node_id`, `phase`, `tool` and optionally `remedy`.
- `loop.dependency.declare` (kind `note`, J9, behind `SUBSTRATE_LOOP_DEPENDENCIES`): one cross-loop dependency declared or retracted, written by the service on the single chain `loop-dependencies` under the declaring surface. Payload: `action`, `graph_id`, `node_id` (or null: the whole loop), `on_graph`, `on_node` (or null: the whole target loop), `removed` and optionally a redacted `reason`. The latest note per dependency wins.
- `programme.member` (kind `note`, J10, behind `SUBSTRATE_PROGRAMME_GRAPH`): one programme membership declared or retracted, written by the service on the single chain `programme-members` under the declaring surface. Payload: `action`, `programme_id`, `graph_id`, `node_id` (or null), `role` (or null), `removed` and optionally a redacted `reason`. The latest note per membership wins.
- `subgraph.publish` (kind `note`, J11, behind `SUBSTRATE_SUBGRAPH_LIBRARY`): one converged loop graph captured as a named subgraph template, written by the service on the single chain `subgraph-library` under the publishing surface. Payload: `action`, `name`, `source_graph`, `repo`, optionally a redacted `description`, `nodes` (node_id, state), `steps` (node_id, step) and `edges` (from_node, to_node, kind). The newest publish per name is the entry.
- `loop.budget.set` (kind `note`, J2, behind `SUBSTRATE_LOOP_BUDGET`): a loop's or a phase's budget, written by the service on the session `loop-budget:<graph>` under the surface that set it (the latest note per scope wins; the fold is the current budget). Payload: `action`, `scope` (`loop` or `phase:<node>`), `max_tokens`, `max_cost_usd`, `max_wall_s`, or `clear: true`.
- `loop.halt.advised` (kind `warning`, J1, behind `SUBSTRATE_LOOP_HEALTH`): the substrate's advice that a loop should halt, written by the service under the session `loop-halt:<graph>` once per loop, rule and node when `loop_health` is called with `advise`. Payload: `action`, `signature` (`<graph>|<verdict>|<node>`), `convergence` (`exhausted`, `churning`, `stalled`, or from J2 `over-budget` with `scope` and `binding`), `node_id`, `reason`, and for J1 `executions`, `reworks`, `policy`. The runner acts on it; it halts nothing by itself.
- `aggregate.lease.acquire`, `aggregate.lease.renew`, `aggregate.lease.release` (kind `note`, G15, behind `SUBSTRATE_AGGREGATE_LEASE=shadow|enforce`): a surface's single-writer lease on a session, written by the service on the session `aggregate-lease:<session>` under the holder's own surface (the fold of that chain is the current lease). Payload: `action`, `aggregate`, `ttl_s` (acquire and renew). `aggregate.lease.violation` (kind `warning`): another surface wrote to a leased session; written under `aggregate-lease-violation:<surface>` at most once a minute per aggregate and writer. Payload: `action`, `mode`, `outcome` (`refused` or `stored`), `holder`, `epoch`, `writer_surface`, `event_kind`, `aggregate`; never any event content.
- `consumer.register`, `consumer.retire` (kind `note`, G6, behind `SUBSTRATE_CONSUMERS`): a consumer of the ledger registered to a programme, or withdrawn, written by `consumer_register` and `consumer_retire` on the one chain `consumer-registry`, attributed to the consumer's surface. Payload: `action`, `name`, and for a register `programme`, `purpose` (redacted, at most 240 characters) and `kinds`; for a retire `by` (the surface that retired it).
- `drill.divergence` (kind `warning`, G19, behind `SUBSTRATE_DRILLS`): a scheduled or on-demand reconciliation drill found derived state that disagrees with the ledger, written by the service under the session `drills` (at most once per drill and divergence signature per hour). Payload: `action`, `drill` (`event-outbox`, `loop-snapshot`, `consumer-positions` or `seq-continuity`), `checked`, `divergences` (up to 10 `{ref, detail}`: node, session or consumer names, never event content), `more`, and `error` when the drill could not read what it needed.
- `event.schema.refused` (kind `warning`, G11, behind `SUBSTRATE_EVENT_SCHEMA=shadow|enforce`): an externally written event of a registered `(kind, action)` pair did not match its payload schema; written by the service under the session `event-schema:<surface>`. Payload: `action`, `mode`, `outcome` (`refused` or `stored`), `schema` (`<kind>:<action>`), `schema_version`, `issues` (up to 10 `path: code` strings, never a value) and the event's `event_surface`, `event_kind`, `event_session_id`.
- `event.gate.refused` (kind `warning`, G13, behind `SUBSTRATE_EVENT_GATE`): an external emit (the `events_emit` tool, `POST /events`, an `events_emit_batch` event) carried a secret finding, or the scan could not run. Written by the service under the session `event-gate:<surface>`. Payload: `action`, `mode` (`shadow` or `enforce`), `outcome` (`refused` or `stored`), `rules` (rule names), `scan_failed`, `event_surface`, `event_kind`, `event_session_id`, `event_graph_id`. Never any of the event's text.
- `loop.phase_snapshot` (kind `note`, F21): the state of every node of a loop graph after a transition, written by the service under the session `loop-snapshot:<graph>`. Payload: `action`, `snapshot_graph`, `snapshot` (the phase-snapshot JSON: node states and the cursor), `phases`, `through_seq`, `source_event_id`, `node_count`. It carries no `graph_id` column; readers find it by `snapshot_graph`.

`applied` and `declined` are the existing acknowledgement, read from the steering inbox, not a note. `steering_receipts` rebuilds the timeline from these notes plus the inbox record; a kind with no evidence is absent.

## Conformance submissions and verdicts (FSM Program SB-3, SPE-45219)

A conformance submission or verdict is not a new `EVENT_KIND` either.
The hosted runner's lifecycle maps onto the existing kinds with
`payload.action` values; the contract is encoded in
`packages/mcp-server/src/loop-conformance.ts` (`LoopConformance`).

- `loop.conformance.submit` (kind `note`): a project submitted an FSM
  table for evaluation. Payload: `action`, `submission_id`, `project`,
  `table_name`, `contract_id`, `table_version`, `table_digest` (the
  publisher digest intake verified).
- `loop.conformance.verdict` (kind `note`): the hosted runner
  evaluated a submission against a registered corpus. Payload:
  `action`, `submission_id`, `verdict_id`, `project`, `table_name`,
  `corpus_contract_id`, `corpus_version`, `corpus_digest`, `outcome`
  (`pass` | `fail`), `walks_total`, `walks_passed`,
  `failing_walk_ids` (every failing walk's id; the full walks with
  their reasons are in the verdict row and on the board).

Both actions are reserved (`RESERVED_NOTE_ACTIONS`): only the
conformance facade's own server-side emits write them (through the
`conformance_submit` / `conformance_evaluate` MCP tools and the
operator-run seed). The `conformance_submissions` /
`conformance_verdicts` tables in the index (migration step 60) are
the record; the corpus itself is versioned in the Loop Contract
registry (`contract_corpora`, migration step 59) under the
publisher's digest rule.

## Muse Code Actions work orders (programme design §7)

A Session Lane work order is not a new `EVENT_KIND` either. The
queue's lifecycle maps onto the existing `note` kind with
`payload.action` values; the queue contract is encoded in
`packages/mcp-server/src/loop-actions-queue.ts` (`ActionsQueue`). The
events are emitted under the dedicated queue session
`muse-actions-queue`, with `payload.runtime` `actions-queue`; a
drainer discovers orders by folding that session's events and reads
the queue's truth from the `actions_queue` tool.

- `actions.work_order.opened` (kind `note`): an order was opened.
  Payload: `action`, `order_id`, `engine` (`spark` | `wonder` |
  `auto`), `repo`, `ref` (`{kind, number}`), `head_sha` (or null),
  `task` (the task text — the drainer resumes from this event's fold,
  so the order travels in it), `trigger` (`{kind, evidence}`),
  `requester`, `opened_at`.
- `actions.work_order.claimed` (kind `note`): a drainer claimed the
  order — the first claim wins, enforced by one conditional update on
  the stored row. Payload: `action`, `order_id`, `engine`, `repo`,
  `ref`, `claimed_by`, `claimed_at`, `reclaimed` (boolean),
  `previous_claimed_by` (on a reclaim of a stale claim).
- `actions.work_order.completed` (kind `note`): the standing claimant
  closed the order done. Payload: `action`, `order_id`, `engine`,
  `repo`, `ref`, `result` (`{summary, urls, verdict?}`), `closed_at`,
  `closed_by`.
- `actions.work_order.failed` (kind `note`): the standing claimant
  closed the order failed, the diagnosis carried as the `result`.
  Payload as `completed`.

All four actions are reserved (`RESERVED_NOTE_ACTIONS` in
`packages/mcp-server/src/reserved-actions.ts`): a drainer trusts a
claim or a result by its action alone, so `events_emit` and
`POST /events` refuse them; only the queue's own server-side emits
write them (through the `actions_work_order_open` /
`actions_work_order_claim` / `actions_work_order_complete` /
`actions_work_order_fail` MCP tools). The `actions_work_orders`
table in the index (migration step 63) is the queue's truth; these
events are its routing mirror. The read surface is the `actions_queue`
MCP tool.

Draining is event-driven, never polled. The Postgres driver issues
`pg_notify` on the channel `actions_work_orders` after every landed
lifecycle write (payload `{"order_id", "action"}` — a hint, never the
record), and the watcher (`actions-queue-watch-run.ts`,
`loop-actions-queue-watch.ts`) LISTENs on it and rewrites a wake-signal
file (`{updated_at, open, claimed, done, failed, open_order_ids}`) that
a Muse session's hook tests: a session wakes only when the signal
names open orders, claims first-claim-wins, drains, and exits. NOTIFY
delivers on commit, so the server-side wake is push at millisecond
scale; the watcher also refreshes once at startup, so orders opened
while it was down are signalled as soon as it returns.

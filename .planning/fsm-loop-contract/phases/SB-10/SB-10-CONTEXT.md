# SB-10 CONTEXT — The Gate-Keeper's Ledger · SPE-45233

## The ask (program prompt, SB-10)

The standing decisions this fabric waits on — ADR 0013's
acceptance, the first-anchor authorization, retention's TTL
execution — tracked as first-class HTIL items ON THE BUS (SB-4)
with their evidence attached, so the owner's pending decisions
are a queue with ages and evidence, not folklore in four repos'
SUMMARYs. This phase FILES them; it does not decide them. Done
when: every standing gate is a bus item with its evidence pack,
and the final report lists their states as the owner left them.

The assignment adds the Mac-token provisioning (already filed in
SB-4 as `sb2-mac-token-provisioning` — link, don't duplicate) and
the SB-6 closeout dry-run at program close.

## The standing gates, as found this session

1. **ADR 0013 acceptance** — PROPOSED since 2026-12-04 (PR #259),
   never accepted or rescinded. Its §2 forensic snapshot is
   SUPERSEDED in part: the estate it priced (LightRAG dead 4
   days, TEI OOM-looping, Dragonfly restarting) was repaired on
   2026-12-06 (PR #264 + companion) and reads healthy today
   (2026-12-07: every substrate-prod container up 38 h–2 days;
   TEI 640 MiB, 0 restarts, OOMKilled=false). The evidence pack
   carries both the ADR's costed arms and the fresher facts, and
   says what the recovery does and does not change.
2. **First-anchor authorization** — SB-6 filed the train-submit
   form (`sb6-first-train-submit`, SPE-45268 the live gate issue).
   UT-8 also waits on the same authorization for its hourly
   anchor leg. SB-10 files the consolidated pack under the SAME
   question_id (the bus dedups by id; this pack supersedes SB-6's
   as the filed form) with the dry-run record and this program's
   real closeout attached.
3. **Mac-token provisioning** — filed at SB-4
   (`sb2-mac-token-provisioning`, Q2-backfile.json). Still
   unanswered. SB-10 links it; it does not re-file it.
4. **Retention TTL execution** — `SUBSTRATE_LEDGER_TTL` unset
   (config-reference flag registry: current `unset`, target
   `180d`, the archive-then-set procedure and its verification
   documented at docs/config-reference.md's flag registry +
   docs/greptime-ledger.md § Retention; the archive precondition
   at docs/backup-inventory.md). Executing it is an operator act
   with a data-retention consequence — filed as its own gate.

## The program closeout, honestly stated

No sibling program has filed a real train closeout yet:
Ultrathink's program is still in flight (UT-8 shipped the format
side), Swarm's is still in flight, Realm's never ran. Substrate's
own closeout IS computable at this program's close and is filed
in this folder (`substrate-closeout.json`): the record over the
nine shipped phase PRs (#272–#285), treeHash = origin/main's tree
at SB-9's merge (the shipped state SB-1..SB-9 produced), hashed
through SB-6's shipped intake. SB-10's own PR is the filing act
and is receipted by this phase's tracking, not by the closeout it
files. The joint run waits on the sibling closeouts and the
anchor gate; SB-6's dry-run record stands as the construction
proof.

## Locked decisions

1. Bus-shaped artefacts in this folder, per the SB-4 pattern
   (production filing rides the operator-run `htil-bus-run.ts
   ask --file …`; each artefact names its command). This phase
   files; it never decides, never files against production
   itself, never submits an anchor, never sets the TTL.
2. One question_id per gate, stable across phases: ADR 0013 =
   `sb10-adr-0013-acceptance`; first anchor =
   `sb6-first-train-submit` (SB-6's id, consolidated); Mac token
   = `sb2-mac-token-provisioning` (SB-4's, linked); retention =
   `sb10-retention-ttl-execution`.
3. Evidence packs are markdown in `evidence/`, citing shipped
   artefacts (PRs, merges, suites, live reads with dates) — no
   claim without its receipt named.
4. `gate-ledger.md` is the phase's index and the final report's
   source: every gate, its id, where filed, its state as the
   owner left it.

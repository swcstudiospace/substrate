# Cross-agent skill lending (F16)

Substrate 40, SPE-51531. An agent uses a skill another surface owns, through the fabric, under the owner's policy, with the use recorded. Off by default; with the flag off the three tools answer `skill-lending.disabled` and no teachable leaves its owner.

| Flag | Default | Effect |
| --- | --- | --- |
| `SUBSTRATE_SKILL_LENDING` | off | `on` (case-insensitive, surrounding whitespace ignored) enables `skill_lend_grant`, `skill_lend_status` and `skill_borrow`. |
| `SUBSTRATE_SKILL_LENDING_GRANTS` | none | Boot seed: a JSON array of `{owner, skill, borrower, granted_by, granted_at}`; `skill` is a card name or `*`; `owner`, `borrower` and `granted_by` each name a surface. A malformed value, or one that repeats a grant for the same owner, skill and borrower, refuses the boot. |

## What is lent

The owner's teachables: the `fact` entries whose subject carries `teachable:`, which the owner's agent card lists as skills. They are the one skill source that is private to its owner (the card route refuses another surface's card), so nothing is lendable until the owner says so. "Invoke" means the fabric delivers the owner's redacted teachable body; nothing runs on the owner's surface. A grant overrides the owner's own memory-scope privacy for that skill only, because it is the owner's explicit consent.

## Tools

- `skill_lend_grant { owner, skill, borrower }`: operator-only. Lets `borrower` use `owner`'s skill (its card name) or all of them (`*`). A non-operator is refused and writes nothing; so is an operator without an authenticated surface (`skill-lending.unauthenticated`, 401), because the grant is recorded under the granting surface. Repeating a held grant for the same owner, skill and borrower answers the held grant (`existing: true`) and writes nothing; the same grant while its note is still being written answers `skill-lending.pending` (409). At most 200 grants are held, seed and grants still being recorded included; past that a grant answers `skill-lending.full` (409) and writes nothing. The grant is noted on the ledger (`skill.lend-granted`) before it takes effect; if the note cannot be stored, no grant is written (`skill-lending.unavailable`, 503). A grant made here is held in process memory and ends when the process restarts: its note carries `lasts: "until-restart"`, and its reply carries `lasts: "until-restart"` with a notice saying so. A grant meant to outlive a restart belongs in `SUBSTRATE_SKILL_LENDING_GRANTS`; a held seed grant answers `lasts: "boot-seed"`.
- `skill_lend_status`: operator-only, read-only: the grants and the in-process refusal counts by reason. No skill text.
- `skill_borrow { owner, skill? }`: without `skill`, the skill names the owner granted the caller. With one, `{name, id, text, content_sha256, needs_reverification, expired}`: the owner's body, redacted, as context rather than an instruction. A stale teachable is delivered with its flag, never silently.

## Gates and the record

In order: the flag; an authenticated surface (401); a grant from the owner (none means closed); the skill must be a live teachable of the owner. Every refusal about the owner or the skill answers the same `not-found` (404); each is counted by its reason (`owner-invalid`, `not-granted`, `no-such-skill`) and noted on the ledger as `skill.lend-refused`. At most 10 refusal notes per borrowing surface reach the ledger in a minute; past that a refusal is counted but not noted, so a refused caller cannot flood the ledger.

The use is recorded first: `skill.lent` carries the owner, borrower, skill, memory id and the body's sha256, never the body. If the note cannot be stored, nothing is delivered (`skill-lending.unavailable`). Every delivery is recorded, so deliveries are capped instead of notes: at most 30 skills are delivered to one borrowing surface in a minute; past that a borrow answers `skill-lending.rate-limited` (429), is counted as `rate-limited`, writes no note and delivers nothing, so a granted caller cannot flood the ledger. A borrow whose note cannot be stored delivers nothing and gives its slot in the window back, so it does not spend the quota. All three tools are recorded before they run (audit fail-closed). No migration.

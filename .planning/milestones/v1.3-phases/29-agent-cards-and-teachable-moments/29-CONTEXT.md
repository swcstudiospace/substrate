# Phase 29: Agent Cards and teachable moments - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Phase boundary: `packages/mcp-server` only — per-surface A2A Agent Card on
loopback plus teachables-as-governed-facts covered by the hourly anchor.
Depends on Phase 21 (SKILL_NAME_RE) and Phase 28 (hourly anchor + verify hour report).
Out of scope: schema/EVENT_KINDS/SURFACES changes, spec fetch, publication beyond
loopback, agent-run devnet writes, anchors in evidence bundle, library SKILL.md union.
</domain>

<decisions>
- Keep `teachable:` subject-prefix on governed `fact` (no tags field, no new kind): zero migration, prefix search works.
- Keep single `note` emit (`teachable.accepted`, hash-only) guarded on accepted+verified+teachable+known surface, fire-and-forget.
- Keep `GET /.well-known/agent-card.json?surface=<name>` (400 missing/unknown), unauthenticated discovery; alias route executor's discretion.
- Keep in-repo validator field set marked UNVERIFIED until operator G1 diffs the published spec.
- Keep `skills[]` teachables-only in v1.3 (no library union); superseded excluded, newest-first.
- Keep CARD-03 with zero anchor-code change; scratch-ledger + fake-RPC proof only, live legs stay operator markers.
### Claude's Discretion
- File/method names, description-cap constant, fold-collision suffix, loopback `url` value, alias route, test layout.
</decisions>

<code_context>
Reusable: `teachable.ts` (predicate/event builder), `agent-card.ts` (builder/validator),
`service.ts:writeMemory` emit hook + `teachablesForSurface` reader, `server.ts` card route,
`hourDigest`/verify hour report (untouched), `subjectPrefix` search, SKILL_NAME_RE.
Patterns: typed store methods only, fail-open reads, rehearsal-first fixtures, hash-only trails.
Integration: writeMemory -> emit; route -> reader -> builder; docs/agent-cards.md (G1-G3 map).
</code_context>

<specifics>
CARD-01: card has id/name/description/supportedInterfaces/capabilities/default modes/skills[].
CARD-02: accepted teachable -> one skills[] entry (SKILL_NAME_RE name, redacted desc <=1200, tag teachable-moment).
CARD-03/04: teachable `note` event inside anchored hour; verify reports anchored (fake RPC in-repo).
</specifics>

<deferred>
- Library SKILL.md union in cards; examples population; per-teachable memos; legacy/D-era verifier.
- G1 spec diff, G2 loopback read + publication decision, G3 devnet anchor proof — operator-only.
</deferred>

# SB-8 PLAN — Uniform Replay · SPE-45229

Branch: `fsm/sb-8-uniform-replay` off `fsm/loop-contract-program`.
Discipline: poteto-mode execution; merge only on full `bun run
verify` exit 0 + green CI; Greptile skipped (recorded on the PR);
no migration, no new event kinds/actions/surfaces.

## Wave 1 — SB-8.1 envelope-uniform replay across projects (SPE-45276)

- [ ] `packages/mcp-server/src/loop-replay-uniform.ts`: the stream
      classification over raw ledger rows (envelope via
      `transitionEventsFromLedger`; F1 per table — entity id,
      from/to, integer seq; tee markers counted with the SB-5
      reason; other rows counted), the uniform fold (every stream
      through `replayGraph`; the envelope fold seeded over the
      stored frame per CONTEXT decision 3), and the
      `UniformReplayDeps` shape (projectLoopTransitions + frontier,
      wired in mcp.ts exactly as loopDeps wires them).
- [ ] MCP tool `graph_replay` (graph id in; the full replay answer:
      per-stream folds, gaps, verdicts, marker/other counters, the
      drift section) — admission `read` + audit fail-open
      registrations with the SB-7 comment pattern.
- [ ] Unit suite `loop-replay-uniform.test.ts` (classification +
      fold parts): envelope stream folds to the recorded states;
      duplicate seq first-wins; inferred provenance carried; F1
      stream folds per table with its own seq space; tee markers
      counted, never folded; refused envelope rows counted.

## Wave 2 — SB-8.2 replayed-vs-recorded frontier comparison (SPE-45277)

- [ ] The comparison in `loop-replay-uniform.ts`: recorded states
      + frontier from `projectWithDrift` over the same events;
      replayed frontier from the replayed graph; per-class
      (ready/blocked/terminal) set diffs + `diffReplay` state
      diffs; F1 streams diffed against ledger-order latest
      (`truth: "ledger-latest"`); verdicts per CONTEXT decision 6.
- [ ] Suite additions: a gap stream (fold stops at the prefix;
      the past-gap node's diff and the frontier diff named;
      verdict `differs` with gaps listed); a frontier-class diff
      (a blocker past the gap: recorded blocked, replayed ready);
      an F1 seq/ledger disagreement named.

## Wave 3 — SB-8.3 one real sibling graph replayed end-to-end (SPE-45279)

- [ ] The end-to-end proof in `loop-replay-uniform.test.ts`: a
      stored graph (index-shaped) + a ledger stream byte-shaped
      from the real sibling contracts (envelope rows in the
      loop-event schema the ultrathink feed emits; an F1
      swarm.lifecycle stream copied from `build_transition_event`'s
      output shape) driven through the module's tool-core
      function: verdict `matches`, replayed frontier equal to the
      recorded frontier set-for-set, F1 stream in agreement.
- [ ] Docs: a replay section in `docs/projection-contract.md`
      (the streams, the stored frame, the two truths, the verdict
      vocabulary, the marker honesty).
- [ ] Registration guard for `graph_replay` in the suite (all
      three places, lesson 16).

## Close-out

- [ ] `bun run check:phase-close` exit 0 (EVENT_KINDS 12,
      SURFACES 43); full `bun run verify` exit 0 (baseline 14,337
      pass / 0 fail at SB-7); revert the backup-drill timings file
      if the run rewrote it; keep throwaway containers off port
      55434 (lesson 18).
- [ ] Commit, push, PR (Greptile skipped recorded), CI green,
      merge; Linear subs → Done as waves land, parent SPE-45229 →
      Done at merge + receipt comment; Notion mirrors updated +
      verified.
- [ ] `SB-8-SUMMARY.md` + `SB-8-VERIFICATION.md` in this folder
      (the end-to-end match quoted; what was NOT done stated);
      RUNLOG entry + phase-table row; program branch
      fast-forwarded; phase branch deleted.

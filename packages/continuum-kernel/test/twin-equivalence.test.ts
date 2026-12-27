/**
 * V-14 twin equivalence — the TS half, against a transcribed twin table
 * (FR-45, Forensic Wave 4).
 *
 * The estate phase kernel has two implementations of one SPEC (SPEC.md,
 * kernel 1.0.0): this package's XState machine (src/phase-state.machine.ts)
 * and Cosmo's Elixir/Rust twin, whose legality is decided by `phase::step`
 * in the Rust crate (Cosmo cosmo_host/native/cosmo_kernel/src/phase.rs),
 * with context updates in CosmoHost.Continuum.Machine
 * (cosmo_host/lib/cosmo_host/continuum/machine.ex).
 *
 * The legality table below is a hand transcription of the twin's `step`
 * match arms (verified line by line against phase.rs on 2026-12-27), and
 * this test asserts the TS driver agrees with it for every (state, event)
 * pair — including LAND's evidence guard and RESUME's origin split.
 * This test does NOT run the Cosmo/Rust twin: it proves the TS kernel
 * matches the transcription, not the twin itself. A later change to the
 * twin's `step` arms is not caught here; whoever changes phase.rs must
 * re-transcribe TWIN below (and re-date the verification above) in the
 * same change, and running the twin against this table belongs to the
 * Cosmo lane.
 * Context outcomes are asserted for the TS machine per the SPEC;
 * exactly one context behaviour diverges between the twins, and it is
 * pinned, named, and verdicted in the last test rather than silently
 * matched.
 */
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { createPhaseNode, type PhaseNode } from '../src/driver.ts';
import type { PhaseEvent } from '../src/phase-state.machine.ts';

const T = '2026-12-27T00:00:00.000Z';
const Q = 'Ship it?';

const fresh = () => createPhaseNode({ nodeId: 'twin', title: 'Twin equivalence', owner: 'w4' });

type Reachable = 'proposed' | 'active' | 'gated' | 'held-active' | 'held-gated' | 'landed';

function reach(state: Reachable): PhaseNode {
  const n = fresh();
  if (state === 'proposed') return n;
  n.send({ type: 'ACTIVATE', at: T });
  if (state === 'active') return n;
  if (state === 'landed') {
    n.send({ type: 'LAND', at: T, evidenceRef: 'event:receipt-1' });
    return n;
  }
  if (state === 'gated' || state === 'held-gated') {
    n.send({ type: 'GATE', at: T, question: Q });
    if (state === 'gated') return n;
    n.send({ type: 'GATE_REJECT', at: T, reason: 'not as scoped' });
    return n;
  }
  if (state === 'held-active') {
    n.send({ type: 'BLOCK', at: T, reason: 'waiting on a dependency' });
    return n;
  }
  const unhandled: never = state;
  throw new Error(`reach: no path to ${String(unhandled)}`);
}

const EVENTS: Record<string, PhaseEvent> = {
  ACTIVATE: { type: 'ACTIVATE', at: T },
  GATE: { type: 'GATE', at: T, question: Q },
  GATE_APPROVE: { type: 'GATE_APPROVE', at: T },
  GATE_REJECT: { type: 'GATE_REJECT', at: T, reason: 'no' },
  LAND: { type: 'LAND', at: T, evidenceRef: 'event:receipt-2' },
  LAND_NO_EVIDENCE: { type: 'LAND', at: T, evidenceRef: '' },
  HOLD: { type: 'HOLD', at: T, reason: 'paused' },
  BLOCK: { type: 'BLOCK', at: T, reason: 'blocked' },
  RESUME: { type: 'RESUME', at: T },
  REPROPOSE: { type: 'REPROPOSE', at: T },
};

// The twin's legality table, transcribed by hand from phase.rs `step`: event -> resulting state, or null when refused.
// The held rows key on the recorded origin, exactly as the twin's step does.
const TWIN: Record<Reachable, Record<string, string | null>> = {
  proposed: { ACTIVATE: 'active', GATE: null, GATE_APPROVE: null, GATE_REJECT: null, LAND: null, LAND_NO_EVIDENCE: null, HOLD: null, BLOCK: null, RESUME: null, REPROPOSE: null },
  active: { ACTIVATE: null, GATE: 'gated', GATE_APPROVE: null, GATE_REJECT: null, LAND: 'landed', LAND_NO_EVIDENCE: null, HOLD: 'held', BLOCK: 'held', RESUME: null, REPROPOSE: null },
  gated: { ACTIVATE: null, GATE: null, GATE_APPROVE: 'active', GATE_REJECT: 'held', LAND: null, LAND_NO_EVIDENCE: null, HOLD: 'held', BLOCK: 'held', RESUME: null, REPROPOSE: null },
  'held-active': { ACTIVATE: null, GATE: null, GATE_APPROVE: null, GATE_REJECT: null, LAND: null, LAND_NO_EVIDENCE: null, HOLD: null, BLOCK: null, RESUME: 'active', REPROPOSE: 'proposed' },
  'held-gated': { ACTIVATE: null, GATE: null, GATE_APPROVE: null, GATE_REJECT: null, LAND: null, LAND_NO_EVIDENCE: null, HOLD: null, BLOCK: null, RESUME: 'gated', REPROPOSE: 'proposed' },
  landed: { ACTIVATE: null, GATE: null, GATE_APPROVE: null, GATE_REJECT: null, LAND: null, LAND_NO_EVIDENCE: null, HOLD: null, BLOCK: null, RESUME: null, REPROPOSE: null },
};

test('V-14: the TS kernel agrees with the transcribed twin table on every (state, event) legality outcome', () => {
  for (const [state, row] of Object.entries(TWIN) as [Reachable, Record<string, string | null>][]) {
    for (const [name, event] of Object.entries(EVENTS)) {
      const node = reach(state);
      const before = node.state();
      const record = node.send(event);
      const expected = row[name];
      if (expected === null || expected === undefined) {
        assert.equal(record, null, `${state} + ${name} must be refused`);
        assert.equal(node.state(), before, `${state} + ${name} must change nothing`);
      } else {
        assert.notEqual(record, null, `${state} + ${name} must be accepted`);
        assert.equal(node.state(), expected, `${state} + ${name} must reach ${expected}`);
        assert.equal(record?.from, before);
        assert.equal(record?.to, expected);
      }
    }
  }
});

test('V-14: holds record their origin and RESUME returns to it, as the twin does', () => {
  for (const type of ['HOLD', 'BLOCK'] as const) {
    const fromActive = reach('active');
    const recA = fromActive.send({ type, at: T, reason: 'r' });
    assert.equal(recA?.origin, 'active');
    assert.equal(fromActive.holdOrigin(), 'active');
    const fromGated = reach('gated');
    const recG = fromGated.send({ type, at: T, reason: 'r' });
    assert.equal(recG?.origin, 'gated');
    assert.equal(fromGated.holdOrigin(), 'gated');
  }
  const rejected = reach('held-gated');
  assert.equal(rejected.holdOrigin(), 'gated');
  rejected.send({ type: 'RESUME', at: T });
  assert.equal(rejected.state(), 'gated');
});

test('V-7 divergence, pinned: GATE_REJECT preserves the gate question here; the twin clears it', () => {
  // SPEC.md (kernel 1.0.0) and this machine (1.1.0) preserve gateQuestion
  // across GATE_REJECT: RESUME returns to the gate, question intact. The
  // Cosmo twin's machine.ex clears it on GATE_REJECT ("The gate was
  // answered, so its question goes with it") — the one context divergence
  // between the twins, found by the FR-45 equivalence run (Forensic W4,
  // 2026-12-27). Verdict: the twin is the side in error against the SPEC
  // both implementations cite; the fix belongs to the Cosmo lane. This
  // test pins the SPEC behaviour so the divergence stays visible until
  // the twin is corrected; do not "fix" the kernel to match the twin.
  const node = reach('held-gated');
  assert.equal(node.gateQuestion(), Q);
  node.send({ type: 'RESUME', at: T });
  assert.equal(node.state(), 'gated');
  assert.equal(node.gateQuestion(), Q);
});

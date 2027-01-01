/**
 * Kernel 1.1.0 guard-contract tests: hold origins, BLOCK, resume-to-origin.
 * The Delta 1.0.0 suites (phase-state.test.ts, dispatch.test.ts) run
 * unmodified alongside these.
 */
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { createActor } from 'xstate';
import { phaseStateMachine, PHASE_MACHINE_VERSION } from '../src/phase-state.machine.ts';

const T = '2026-12-23T00:00:00.000Z';
const start = () =>
  createActor(phaseStateMachine, {
    input: { nodeId: 'kernel/test', title: 'Kernel test', owner: 'kernel' },
  }).start();

test('machine version is 1.1.0', () => {
  assert.equal(PHASE_MACHINE_VERSION, '1.1.0');
});

test('HOLD from gated records origin=gated, preserves the question, RESUME returns to gated', () => {
  const a = start();
  a.send({ type: 'ACTIVATE', at: T });
  a.send({ type: 'GATE', at: T, question: 'Ship it?' });
  a.send({ type: 'HOLD', at: T, reason: 'gate answer delayed by another dependency' });
  let snap = a.getSnapshot();
  assert.equal(snap.value, 'held');
  assert.equal(snap.context.holdOrigin, 'gated');
  assert.equal(snap.context.gateQuestion, 'Ship it?');
  const rec = snap.context.history.at(-1);
  assert.ok(rec);
  assert.equal(rec.from, 'gated');
  assert.equal(rec.origin, 'gated');
  a.send({ type: 'RESUME', at: T });
  snap = a.getSnapshot();
  assert.equal(snap.value, 'gated');
  assert.equal(snap.context.gateQuestion, 'Ship it?');
  assert.equal(snap.context.holdOrigin, undefined);
  a.send({ type: 'GATE_APPROVE', at: T });
  assert.equal(a.getSnapshot().value, 'active');
});

test('HOLD from active records origin=active, RESUME returns to active', () => {
  const a = start();
  a.send({ type: 'ACTIVATE', at: T });
  a.send({ type: 'HOLD', at: T, reason: 'waiting on a dependency' });
  assert.equal(a.getSnapshot().context.holdOrigin, 'active');
  a.send({ type: 'RESUME', at: T });
  assert.equal(a.getSnapshot().value, 'active');
});

test('BLOCK is a hold, never terminal: blocked node resumes and can land', () => {
  const a = start();
  a.send({ type: 'ACTIVATE', at: T });
  a.send({ type: 'BLOCK', at: T, reason: 'CI leg down' });
  let snap = a.getSnapshot();
  assert.equal(snap.value, 'held');
  assert.equal(snap.context.history.at(-1)?.event, 'BLOCK');
  a.send({ type: 'RESUME', at: T });
  a.send({ type: 'LAND', at: T, evidenceRef: 'ledger://receipts/rcpt-x' });
  snap = a.getSnapshot();
  assert.equal(snap.value, 'landed');
});

test('GATE_REJECT sets origin=gated; RESUME returns to the gate; REPROPOSE clears origin and question', () => {
  const a = start();
  a.send({ type: 'ACTIVATE', at: T });
  a.send({ type: 'GATE', at: T, question: 'Proceed?' });
  a.send({ type: 'GATE_REJECT', at: T, reason: 'owner declined as scoped' });
  let snap = a.getSnapshot();
  assert.equal(snap.value, 'held');
  assert.equal(snap.context.holdOrigin, 'gated');
  assert.equal(snap.context.gateQuestion, 'Proceed?');
  a.send({ type: 'RESUME', at: T });
  assert.equal(a.getSnapshot().value, 'gated');
  assert.equal(a.getSnapshot().context.gateQuestion, 'Proceed?');

  const b = start();
  b.send({ type: 'ACTIVATE', at: T });
  b.send({ type: 'GATE', at: T, question: 'Proceed?' });
  b.send({ type: 'GATE_REJECT', at: T, reason: 're-scope it' });
  b.send({ type: 'REPROPOSE', at: T, note: 'new scope' });
  snap = b.getSnapshot();
  assert.equal(snap.value, 'proposed');
  assert.equal(snap.context.holdOrigin, undefined);
  assert.equal(snap.context.gateQuestion, undefined);
  b.send({ type: 'ACTIVATE', at: T });
  assert.equal(b.getSnapshot().value, 'active');
});

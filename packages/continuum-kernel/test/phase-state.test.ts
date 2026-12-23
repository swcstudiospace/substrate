import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { createActor } from 'xstate';
import { phaseStateMachine } from '../src/phase-state.machine.ts';

const T = '2026-12-23T00:00:00.000Z';
const start = () =>
  createActor(phaseStateMachine, {
    input: { nodeId: 'w4', title: 'Wave 4', owner: 'delta-forge' },
  }).start();

test('happy path: proposed -> active -> landed, history recorded', () => {
  const a = start();
  assert.equal(a.getSnapshot().value, 'proposed');
  a.send({ type: 'ACTIVATE', at: T });
  assert.equal(a.getSnapshot().value, 'active');
  a.send({ type: 'LAND', at: T, evidenceRef: 'receipt:wave4-proof' });
  const snap = a.getSnapshot();
  assert.equal(snap.value, 'landed');
  assert.equal(snap.context.evidenceRef, 'receipt:wave4-proof');
  assert.equal(snap.context.history.length, 2);
  assert.deepEqual(
    snap.context.history.map((h) => `${h.from}->${h.to}`),
    ['proposed->active', 'active->landed'],
  );
});

test('LAND without evidence is refused (guard)', () => {
  const a = start();
  a.send({ type: 'ACTIVATE', at: T });
  a.send({ type: 'LAND', at: T, evidenceRef: '' });
  assert.equal(a.getSnapshot().value, 'active');
});

test('HITL gate: active -> gated -> approve -> active; reject -> held', () => {
  const a = start();
  a.send({ type: 'ACTIVATE', at: T });
  a.send({ type: 'GATE', at: T, question: 'Connect repo X to Delta?' });
  assert.equal(a.getSnapshot().value, 'gated');
  assert.equal(a.getSnapshot().context.gateQuestion, 'Connect repo X to Delta?');
  a.send({ type: 'GATE_APPROVE', at: T, note: 'owner card widget-1' });
  assert.equal(a.getSnapshot().value, 'active');
  assert.equal(a.getSnapshot().context.gateQuestion, undefined);

  const b = start();
  b.send({ type: 'ACTIVATE', at: T });
  b.send({ type: 'GATE', at: T, question: 'Proceed?' });
  b.send({ type: 'GATE_REJECT', at: T, reason: 'owner declined' });
  assert.equal(b.getSnapshot().value, 'held');
  assert.equal(b.getSnapshot().context.holdReason, 'owner declined');
});

test('held resumes or reproposes; landed is final (no loops)', () => {
  const a = start();
  a.send({ type: 'ACTIVATE', at: T });
  a.send({ type: 'HOLD', at: T, reason: 'blocked on CI leg' });
  assert.equal(a.getSnapshot().value, 'held');
  a.send({ type: 'RESUME', at: T });
  assert.equal(a.getSnapshot().value, 'active');
  a.send({ type: 'HOLD', at: T, reason: 'scope changed' });
  a.send({ type: 'REPROPOSE', at: T, note: 're-scoped' });
  assert.equal(a.getSnapshot().value, 'proposed');

  const b = start();
  b.send({ type: 'ACTIVATE', at: T });
  b.send({ type: 'LAND', at: T, evidenceRef: 'receipt:x' });
  b.send({ type: 'RESUME', at: T });
  b.send({ type: 'ACTIVATE', at: T });
  assert.equal(b.getSnapshot().value, 'landed');
  assert.equal(b.getSnapshot().status, 'done');
});

test('illegal transitions are ignored, not errors', () => {
  const a = start();
  a.send({ type: 'LAND', at: T, evidenceRef: 'receipt:early' });
  a.send({ type: 'GATE', at: T, question: 'too early' });
  a.send({ type: 'RESUME', at: T });
  assert.equal(a.getSnapshot().value, 'proposed');
  assert.equal(a.getSnapshot().context.history.length, 0);
});

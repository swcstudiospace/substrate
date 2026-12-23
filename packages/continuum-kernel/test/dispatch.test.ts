import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { createActor } from 'xstate';
import { dispatchMachine } from '../src/dispatch.machine.ts';

const start = () => createActor(dispatchMachine, { input: { dispatchId: 'dsp-test' } }).start();

test('dispatch happy path with a HITL round trip', () => {
  const a = start();
  assert.equal(a.getSnapshot().value, 'queued');
  a.send({ type: 'CLAIM', by: 'seat-1' });
  assert.equal(a.getSnapshot().value, 'claimed');
  assert.equal(a.getSnapshot().context.claimedBy, 'seat-1');
  a.send({ type: 'START' });
  a.send({ type: 'HITL_ASK', question: 'Allow write to repo?' });
  assert.equal(a.getSnapshot().value, 'hitl_wait');
  assert.equal(a.getSnapshot().context.hitlQuestion, 'Allow write to repo?');
  a.send({ type: 'HITL_ANSWER' });
  assert.equal(a.getSnapshot().value, 'running');
  assert.equal(a.getSnapshot().context.hitlQuestion, undefined);
  a.send({ type: 'COMPLETE', summary: 'done, receipts filed' });
  const snap = a.getSnapshot();
  assert.equal(snap.value, 'completed');
  assert.equal(snap.context.outcome, 'done, receipts filed');
  assert.equal(snap.status, 'done');
});

test('dispatch can fail from running and be cancelled while queued', () => {
  const a = start();
  a.send({ type: 'CLAIM', by: 'seat-2' });
  a.send({ type: 'START' });
  a.send({ type: 'FAIL', reason: 'gate refusal' });
  assert.equal(a.getSnapshot().value, 'failed');
  assert.equal(a.getSnapshot().context.outcome, 'gate refusal');

  const b = start();
  b.send({ type: 'CANCEL' });
  assert.equal(b.getSnapshot().value, 'cancelled');
});

test('an unclaimed dispatch cannot start or complete', () => {
  const a = start();
  a.send({ type: 'START' });
  a.send({ type: 'COMPLETE', summary: 'nope' });
  assert.equal(a.getSnapshot().value, 'queued');
});

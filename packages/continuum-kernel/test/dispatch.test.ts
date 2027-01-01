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

// The V-13 tests below exercise src/dispatch.machine.ts: `hitl_wait.on` lists only HITL_ANSWER, FAIL and CANCEL;
// `queued` is the only state that accepts CLAIM (setClaimedBy); completed/failed/cancelled are `type: 'final'`;
// setOutcome writes COMPLETE's summary, FAIL's reason or CANCEL's reason.
test('V-13: hitl_wait is exitable only by answer, fail or cancel — never by complete', () => {
  const a = start();
  a.send({ type: 'CLAIM', by: 'seat-3' });
  a.send({ type: 'START' });
  a.send({ type: 'HITL_ASK', question: 'Proceed?' });
  const complete = { type: 'COMPLETE', summary: 'skipping the answer' } as const;
  assert.equal(a.getSnapshot().can(complete), false);
  a.send(complete);
  assert.equal(a.getSnapshot().value, 'hitl_wait');
  assert.equal(a.getSnapshot().context.hitlQuestion, 'Proceed?');
  assert.equal(a.getSnapshot().context.outcome, undefined);
  for (const ev of [{ type: 'HITL_ANSWER' }, { type: 'FAIL', reason: 'x' }, { type: 'CANCEL' }] as const) assert.equal(a.getSnapshot().can(ev), true);
  a.send({ type: 'FAIL', reason: 'no answer forthcoming' });
  assert.equal(a.getSnapshot().value, 'failed');
  assert.equal(a.getSnapshot().context.outcome, 'no answer forthcoming');
});

test('V-13: a second claim never overwrites the first claimant', () => {
  const a = start();
  a.send({ type: 'CLAIM', by: 'seat-1' });
  a.send({ type: 'CLAIM', by: 'seat-2' });
  assert.equal(a.getSnapshot().value, 'claimed');
  assert.equal(a.getSnapshot().context.claimedBy, 'seat-1');
});

test('V-13: terminal states are absorbing', () => {
  const a = start();
  a.send({ type: 'CLAIM', by: 'seat-1' });
  a.send({ type: 'START' });
  a.send({ type: 'COMPLETE', summary: 'done' });
  const late = [
    { type: 'CLAIM', by: 'seat-9' },
    { type: 'START' },
    { type: 'FAIL', reason: 'late' },
    { type: 'CANCEL' },
    { type: 'HITL_ASK', question: 'late?' },
  ] as const;
  for (const ev of late) {
    assert.equal(a.getSnapshot().can(ev), false, `completed must refuse ${ev.type}`);
    a.send(ev);
    assert.equal(a.getSnapshot().value, 'completed');
  }
  assert.equal(a.getSnapshot().status, 'done');
  assert.equal(a.getSnapshot().context.outcome, 'done');
  assert.equal(a.getSnapshot().context.claimedBy, 'seat-1');
});

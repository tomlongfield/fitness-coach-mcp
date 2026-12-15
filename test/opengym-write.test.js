// The write half of the openGym client: a raw read for a write (no cache,
// no exercise-merge rewrite) and a conditional PUT that hands a 409 back
// rather than throwing, as openGym's own client does.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, fixtureState } from './helpers.js';

function state() {
  const s = fixtureState();
  s.exMerged = { '0596': { into: '0577', _ts: 1 } };
  s.workouts[0].entries[0].id = '0596';
  return s;
}

let h;
let client;
before(async () => {
  h = await startHarness({ state: state() });
  client = await import('../lib/opengym-client.js');
});
after(async () => { await h.close(); });

test('fetchStateForWrite returns the stored state untouched', async () => {
  const { state: s, rev } = await client.fetchStateForWrite();
  assert.equal(s.workouts[0].entries[0].id, '0596');
  assert.equal(rev, 1);
});

test('putState sends state and baseRev and returns the new rev', async () => {
  const { state: s } = await client.fetchStateForWrite();
  s.dayPlan = { '2099-01-01': 'rest' };
  const r = await client.putState(s, 1);
  assert.deepEqual(r, { ok: true, rev: 2 });
  assert.deepEqual(h.puts[0], { state: s, baseRev: 1 });
  assert.ok(!('stamped' in h.puts[0]));
});

test('putState returns a conflict instead of throwing on 409', async () => {
  const { state: stored, rev } = await client.fetchStateForWrite();
  h.conflictNext.n = 1;
  const r = await client.putState({ ...stored, dayPlan: {} }, rev - 1);
  assert.deepEqual(r, { conflict: true, rev, state: stored });
});

test('invalidateStateCache makes getState fetch again', async () => {
  client.invalidateStateCache();
  const before = h.hits.get('/api/data') || 0;
  await client.getState();
  await client.getState();
  assert.equal(h.hits.get('/api/data') - before, 1);
  client.invalidateStateCache();
  await client.getState();
  assert.equal(h.hits.get('/api/data') - before, 2);
});

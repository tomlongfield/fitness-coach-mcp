// A workout's bodyweight is always there: the weight checked in for the
// session, else null, whether openGym stored no key or a null.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, fixtureState } from './helpers.js';

function state() {
  const s = fixtureState();
  const [today] = s.workouts;                     // no bw key at all
  const earlier = (id, n, bw) => ({ ...today, id, start: today.start - n * 3600e3, end: today.end - n * 3600e3, ...bw });
  s.workouts.push(earlier('w-null', 2, { bw: null }), earlier('w-bw', 4, { bw: 92.5 }), earlier('w-zero', 6, { bw: 0 }));
  return s;
}

let h;
before(async () => { h = await startHarness({ state: state() }); });
after(async () => { await h.close(); });

test('get_recent_workouts always has bodyweight: the checked-in weight, else null', async () => {
  const ws = await h.callJson('get_recent_workouts', { limit: 4 });
  const byId = Object.fromEntries(ws.map((w) => [w.id, w]));
  for (const id of ['watch-ABC', 'w-null', 'w-zero']) {
    assert.equal('bodyweight' in byId[id], true, id);
    assert.equal(byId[id].bodyweight, null, id);
  }
  assert.equal(byId['w-bw'].bodyweight, 92.5);
});

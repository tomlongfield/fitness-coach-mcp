// What openGym 1.4.6 changes in the tools: a session opens on the dumbbells
// the gym owns, a one-arm set with one side ticked is half a set for its
// muscle, and a day picked for a session the rotation already did stays
// picked until it is trained in that day's own week.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness } from './helpers.js';
import { weekKey } from '../lib/vendor/opengym/format.js';

const DAY = 86400e3;
const isoDaysFromNow = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const MONDAY = 1;
const SUNDAY = 0;

// A date in the next 7 days that falls in a later week than today's.
const laterWeekDay = (ws) => [1, 2, 3, 4, 5, 6].map(isoDaysFromNow).find((d) => weekKey(d, ws) !== weekKey(isoDaysFromNow(0), ws));
const weekStart = laterWeekDay(MONDAY) ? MONDAY : SUNDAY;
const pinned = laterWeekDay(weekStart);

function state() {
  const t0 = Date.now() - 3600e3;
  return {
    unit: 'kg',
    weekStart,
    scheduleMode: 'rotation',
    dumbbells: { kg: { weights: [10, 12, 14, 16], _ts: 1 } },
    routines: [
      { id: 'r1', name: 'Push', ex: [{ id: '0577', sets: 2, mode: 'reps', reps: 10, weight: 40 }] },
      { id: 'r2', name: 'Pull', ex: [{ id: '0577', sets: 2, mode: 'reps', reps: 10, weight: 40 }] },
      { id: 'r3', name: 'Raises', ex: [{ id: '0334', sets: 2, mode: 'reps', reps: 10, weight: 15, prog: 'off' }] },
    ],
    // Push is done this pass (today); the user picked it again for a day in a later week.
    queue: { ids: ['r1', 'r2'], since: t0 - 7 * DAY, startsOn: isoDaysFromNow(-7), label: 'PP' },
    dayPlan: { [pinned]: 'r1' },
    workouts: [{
      id: 'w1', d: isoDaysFromNow(0), name: 'Push', routineId: 'r1', start: t0, end: t0 + 1800e3,
      entries: [
        { id: '0577', sets: [{ w: 40, r: 10, done: true }] },
        // A one-arm curl with only the left side ticked.
        { id: '0294', sets: [{ w: 12, r: 20, done: false, sides: { L: { w: 12, r: 10, done: true }, R: { w: 12, r: 10, done: false } } }] },
      ],
    }],
  };
}

let h;
before(async () => { h = await startHarness({ state: state() }); });
after(async () => { await h.close(); });

test('a session opens at the heaviest load the gym owns at or under its weight', async () => {
  const [raise] = (await h.callJson('preview_next_session', { routineId: 'r3' })).exercises;
  const work = raise.openingSets.filter((s) => !s.warmup);
  assert.equal(work.length, 2);
  for (const s of work) assert.equal(s.label, '14×10', JSON.stringify(raise.openingSets));
});

test('a one-arm set with one side ticked is half a set for its muscle', async () => {
  const biceps = (await h.callJson('get_muscle_volume', { days: 1 })).muscles.find((m) => m.slug === 'biceps');
  assert.equal(biceps?.completedSets, 0.5);
});

test('a day picked for a session already done this pass reads as pinned until that week trains it', async () => {
  const day = (await h.callJson('get_weekly_schedule')).next7Days.find((d) => d.date === pinned);
  assert.equal(day.plannedBy, 'pinned', JSON.stringify(day));
  assert.deepEqual(day.routines.map((r) => r.id), ['r1']);
});

// The plan each earlier day of this week had: openGym keeps a day's own
// change after the day has passed, so a swapped session reads as the one
// swapped in, not as the weekday's.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness } from './helpers.js';

const routines = ['Lower A', 'Upper A', 'Lower B', 'Upper B', 'Home 1'].map((name, i) => ({ id: `r${i + 1}`, name, ex: [] }));
// Monday two routines, Tuesday Upper A, Thursday Lower B, Friday Upper B.
const state = (over = {}) => ({ unit: 'kg', routines, week: { 1: ['r5', 'r1'], 2: ['r2'], 4: ['r3'], 5: ['r4'] }, dayPlan: {}, workouts: [], ...over });

let h;
let earlierThisWeek;
before(async () => {
  h = await startHarness({ state: state() });
  ({ earlierThisWeek } = await import('../lib/tools/plan.js'));
});
after(async () => { await h.close(); });
const plan = async (s, today) => {
  const { normalizeState } = await import('../lib/opengym-logic.js');
  return earlierThisWeek(normalizeState(s), today).map((d) => [d.date, d.routines.map((r) => r.name).join(' + '), d.plannedBy]);
};

test('a day swapped to another routine, and one rested, read as they were changed', async () => {
  const s = state({ dayPlan: { '2026-12-22': 'r4', '2026-12-24': 'rest', '2026-12-25': 'rest' } });
  assert.deepEqual(await plan(s, '2026-12-25'), [
    ['2026-12-21', 'Home 1 + Lower A', 'weekday'],
    ['2026-12-22', 'Upper B', 'override'],
    ['2026-12-23', '', 'rest'],
    ['2026-12-24', '', 'rest_override'],
  ]);
});

test('the week starts on Monday: none earlier on a Monday, six on a Sunday', async () => {
  assert.deepEqual(await plan(state(), '2026-12-21'), []);
  assert.equal((await plan(state(), '2026-12-27')).length, 6);
});

test('get_weekly_schedule carries it for fixed weekdays', async () => {
  const s = await h.callJson('get_weekly_schedule');
  assert.equal(s.earlierThisWeek.length, (new Date(`${s.today}T12:00:00Z`).getUTCDay() + 6) % 7);
  assert.ok(s.earlierThisWeek.every((d) => d.date < s.today));
});

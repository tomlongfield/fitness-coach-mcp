// What openGym 1.4.7 changes in the tools: training-max rules (5/3/1), a
// back-off at a share of the top set, sets to failure and a hold on each rep
// read in the plan; a date can hold several routines; a band's resistance
// counts in the set comparison; and a rest-pause set's 1RM is its first set.
// Upstream's lib is partly TypeScript from 1.4.7: these also prove the
// stripped files load and run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness } from './helpers.js';

const DAY = 86400e3;
const isoDaysFromNow = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const twoRoutineDay = isoDaysFromNow(2);

function state() {
  const t0 = Date.now() - 3 * DAY;
  const t1 = Date.now() - 2 * DAY;
  return {
    unit: 'kg',
    bands: [{ id: 'b1', name: 'Red', kg: 10 }, { id: 'b2', name: 'Black', kg: 25 }],
    routines: [{
      id: 'r1', name: 'Squat day',
      ex: [
        { id: '0043', sets: 3, mode: 'reps', reps: 5, weight: 80, prog: 'wendler', tm: 100, tmU: 'kg' },
        { id: '0577', sets: 3, mode: 'reps', reps: 8, weight: 60, prog: 'off', backoff: true, backoffPct: 85, backoffReps: 10, failureSets: 'all' },
        { id: '0334', sets: 3, mode: 'reps', reps: 10, weight: 10, prog: 'off', repHold: 5 },
      ],
    }, { id: 'r2', name: 'Run', ex: [] }],
    week: {},
    // Two routines picked for one date: dayPlan keeps the first, dayPlanIds the whole pick.
    dayPlan: { [twoRoutineDay]: 'r1' },
    dayPlanIds: { [twoRoutineDay]: ['r1', 'r2'] },
    workouts: [{
      id: 'w1', d: isoDaysFromNow(-3), name: 'Squat day', routineId: 'r1', start: t0, end: t0 + 3600e3,
      entries: [
        // 60 kg x 8+4+2+1+1: one row of 16 reps with its bursts.
        { id: '2318', sets: [{ w: 60, r: 16, done: true, type: 'restpause', clusters: [{ r: 4 }, { r: 2 }, { r: 1 }, { r: 1 }] }] },
        { id: '0294', sets: [{ w: 0, r: 15, done: true, bands: ['b1'] }] },
      ],
    }, {
      id: 'w2', d: isoDaysFromNow(-2), name: 'Squat day', routineId: 'r1', start: t1, end: t1 + 3600e3,
      // A heavier band for fewer reps.
      entries: [{ id: '0294', sets: [{ w: 0, r: 12, done: true, bands: ['b2'] }] }],
    }],
  };
}

let h;
before(async () => { h = await startHarness({ state: state() }); });
after(async () => { await h.close(); });

test('a 5/3/1 lift reads its training max and opens each set on its own weight, the last to failure', async () => {
  const { exercises } = await h.callJson('preview_next_session', { routineId: 'r1' });
  const squat = exercises.find((e) => e.exerciseId === '0043');
  assert.equal(squat.policyName, '5/3/1');
  assert.equal(squat.planned, '3 × 5+ · TM 100 kg');
  assert.deepEqual(squat.openingSets.map((s) => s.label), ['65×5', '75×5', '85×5 F']);
});

test('a % back-off, sets to failure and a held rep read in the plan line and the sets', async () => {
  const { exercises } = await h.callJson('preview_next_session', { routineId: 'r1' });
  const press = exercises.find((e) => e.exerciseId === '0577');
  assert.equal(press.planned, '1 × 8 + 2 × 10+ · 60 → 50 → 50 kg');
  assert.deepEqual(press.openingSets.map((s) => s.label), ['60×8 F', '50×10 F', '50×10 F']);
  const raise = exercises.find((e) => e.exerciseId === '0334');
  assert.equal(raise.planned, '3 × 10 · 10 kg · hold 5 s');
});

test('a date with two routines lists both, picked by hand', async () => {
  const day = (await h.callJson('get_weekly_schedule')).next7Days.find((d) => d.date === twoRoutineDay);
  assert.deepEqual(day.routines.map((r) => r.id), ['r1', 'r2']);
  assert.equal(day.plannedBy, 'override');
});

test('a rest-pause set estimates its 1RM from the set before its bursts', async () => {
  const [occ] = (await h.callJson('get_exercise_history', { exerciseId: '2318' })).occurrences;
  // Epley at 60 x 8; read as 16 straight reps it was past the rep cap, so null.
  assert.equal(occ.estimated1RM, 76);
});

test("a heavier band for fewer reps reads as up when every band has a resistance", async () => {
  const [latest] = await h.callJson('get_recent_workouts', { limit: 1 });
  const [set] = latest.exercises.find((e) => e.exerciseId === '0294').sets;
  assert.equal(set.vsLast?.dir, 'up', JSON.stringify(set));
});

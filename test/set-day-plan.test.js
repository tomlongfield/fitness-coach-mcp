// set_day_plan: the coach changes openGym's plan for given dates, in one
// write, through upstream's own setDayPick (what the app's day sheet does).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startHarness, fixtureState } from './helpers.js';

const DAY = 86400e3;
const isoDaysFromNow = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const weekday = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const d1 = isoDaysFromNow(1);
const d2 = isoDaysFromNow(2);
const d3 = isoDaysFromNow(3);

function state(extra = {}) {
  return { ...fixtureState(), week: { [weekday(d1)]: ['r1'] }, ...extra };
}
const without = (s, ...keys) => {
  const copy = JSON.parse(JSON.stringify(s));
  for (const k of keys) delete copy[k];
  return copy;
};

let h;
let backups;
const backupFiles = () => (fs.existsSync(backups) ? fs.readdirSync(backups).filter((f) => f.endsWith('.json')) : []);

before(async () => {
  h = await startHarness({ state: state(), writeTools: true });
  backups = path.join(process.env.DATA_DIR, 'opengym-backups');
});
after(async () => { await h.close(); });
beforeEach(() => {
  h.setState(state());
  h.puts.length = 0;
  h.conflictNext.n = 0;
  h.dropNextPut.n = 0;
  delete h.conflictNext.state;
  delete h.conflictNext.rev;
  fs.rmSync(backups, { recursive: true, force: true });
});

test('moves a session in one write', async () => {
  const r = await h.callJson('set_day_plan', { days: [{ date: d1, rest: true }, { date: d2, routineIds: ['r1'] }] });
  assert.equal(h.puts.length, 1);
  assert.deepEqual(h.puts[0].state.dayPlan, { [d1]: 'rest', [d2]: 'r1' });
  assert.equal(r.days[0].date, d1);
  assert.equal(r.days[0].before.routines[0].id, 'r1');
  assert.equal(r.days[0].before.plannedBy, 'weekday');
  assert.deepEqual(r.days[0].after.routines, []);
  assert.equal(r.days[0].after.plannedBy, 'rest_override');
  assert.equal(r.days[1].after.routines[0].name, 'Upper A');
  assert.equal(r.days[1].after.plannedBy, 'override');
});

test('several routines on one date write dayPlanIds', async () => {
  await h.callJson('set_day_plan', { days: [{ date: d2, routineIds: ['r1', 'r2'] }] });
  const sent = h.puts[0].state;
  assert.equal(sent.dayPlan[d2], 'r1');
  assert.deepEqual(sent.dayPlanIds[d2], ['r1', 'r2']);
});

test('an empty pick goes back to the weekly plan', async () => {
  h.setState(state({ dayPlan: { [d1]: 'rest' } }));
  const r = await h.callJson('set_day_plan', { days: [{ date: d1 }] });
  assert.ok(!(d1 in h.stored().dayPlan));
  assert.equal(r.days[0].after.plannedBy, 'weekday');
});

// openGym puts back a top-level key a non-stamping writer leaves out, so
// dropping the last date's list would bring that list back: what openGym
// keeps, not what was sent, is what must hold one routine.
for (const [name, day, routines] of [
  ['one routine', { date: d2, routineIds: ['r1'] }, ['r1']],
  ['a rest day', { date: d2, rest: true }, []],
  ['the weekly plan', { date: d2 }, []],
]) {
  test(`a several-routine date changed to ${name} stays changed in openGym`, async () => {
    h.setState(state({ dayPlan: { [d2]: 'r1' }, dayPlanIds: { [d2]: ['r1', 'r2'] } }));
    await h.callJson('set_day_plan', { days: [day] });
    assert.ok(!h.stored().dayPlanIds?.[d2], JSON.stringify(h.stored().dayPlanIds));
    const sched = await h.callJson('get_weekly_schedule');
    assert.deepEqual(sched.next7Days.find((d) => d.date === d2).routines.map((x) => x.id), routines);
  });
}

test('a write openGym took but never confirmed says it may have gone through', async () => {
  await h.callJson('get_weekly_schedule');
  h.dropNextPut.n = 1;
  const r = await h.call('set_day_plan', { days: [{ date: d1, rest: true }] });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /may have gone through/);
  assert.match(r.content[0].text, /get_weekly_schedule/);
  const sched = await h.callJson('get_weekly_schedule');
  assert.equal(sched.next7Days.find((d) => d.date === d1).plannedBy, 'rest_override');
});

test('refuses the whole batch on one bad date', async () => {
  const bad = [
    [{ date: d1, rest: true }, { date: isoDaysFromNow(-1), rest: true }],
    [{ date: d1, rest: true }, { date: d1, routineIds: ['r1'] }],
    [{ date: d1, rest: true }, { date: d2, routineIds: ['nope'] }],
    [{ date: d2, routineIds: ['r1'], rest: true }],
    [{ date: '2026-02-30', rest: true }],
  ];
  for (const days of bad) {
    const r = await h.call('set_day_plan', { days });
    assert.ok(r.isError, JSON.stringify(days));
    assert.equal(h.puts.length, 0, JSON.stringify(days));
    assert.equal(backupFiles().length, 0, JSON.stringify(days));
  }
});

test('an unknown routine is named in the refusal', async () => {
  const r = await h.call('set_day_plan', { days: [{ date: d2, routineIds: ['nope'] }] });
  assert.match(r.content[0].text, /nope/);
  assert.match(r.content[0].text, /get_current_routines/);
});

test('writes back the state it read', async () => {
  const stored = state({ exMerged: { '0596': { into: '0577', _ts: 1 } } });
  stored.workouts[0].entries[0].id = '0596';
  h.setState(stored);
  await h.callJson('set_day_plan', { days: [{ date: d1, rest: true }] });
  assert.deepEqual(without(h.puts[0].state, 'dayPlan', 'dayPlanIds'), without(stored, 'dayPlan', 'dayPlanIds'));
});

test('retries once on a conflict, on top of the other write', async () => {
  h.conflictNext.n = 1;
  h.conflictNext.rev = 7;
  h.conflictNext.state = state({ dayPlan: { [d3]: 'r2' } });
  await h.callJson('set_day_plan', { days: [{ date: d1, rest: true }] });
  assert.equal(h.puts.length, 2);
  assert.equal(h.puts[0].baseRev, 1);
  assert.equal(h.puts[1].baseRev, 7);
  assert.deepEqual(h.puts[1].state.dayPlan, { [d3]: 'r2', [d1]: 'rest' });
});

test('a second conflict is an error, with no third try', async () => {
  h.conflictNext.n = 2;
  const r = await h.call('set_day_plan', { days: [{ date: d1, rest: true }] });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /changed twice/);
  assert.equal(h.puts.length, 2);
});

test('the schedule shows the change straight away', async () => {
  const beforeWrite = await h.callJson('get_weekly_schedule');
  assert.equal(beforeWrite.next7Days.find((d) => d.date === d1).plannedBy, 'weekday');
  await h.callJson('set_day_plan', { days: [{ date: d1, rest: true }] });
  const afterWrite = await h.callJson('get_weekly_schedule');
  assert.equal(afterWrite.next7Days.find((d) => d.date === d1).plannedBy, 'rest_override');
});

test('backs up the state before writing', async () => {
  const stored = state();
  h.setState(stored);
  await h.callJson('set_day_plan', { days: [{ date: d1, rest: true }] });
  const files = backupFiles();
  assert.equal(files.length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(backups, files[0]), 'utf8')), JSON.parse(JSON.stringify(stored)));
  assert.equal(fs.statSync(path.join(backups, files[0])).mode & 0o777, 0o600);
});

test('keeps the newest 50 backups', async () => {
  fs.mkdirSync(backups, { recursive: true });
  for (let i = 0; i < 51; i++) fs.writeFileSync(path.join(backups, `2000-01-01T00-00-00-${String(i).padStart(3, '0')}Z.json`), '{}');
  await h.callJson('set_day_plan', { days: [{ date: d1, rest: true }] });
  const files = backupFiles().sort();
  assert.equal(files.length, 50);
  assert.ok(!files.includes('2000-01-01T00-00-00-000Z.json'));
  assert.ok(!files[files.length - 1].startsWith('2000-'));
});

import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../config.js';
import { fetchStateForWrite, putState, invalidateStateCache } from '../opengym-client.js';
import { localIsoDate } from '../date-utils.js';
import { asJson } from './shared.js';
import { normalizeState } from '../opengym-logic.js';
import { setDayPick } from '../vendor/opengym/day-pick.js';
import { effectiveRoutineIds } from '../vendor/opengym/history.js';
import { WEEKDAY_NAMES, isIsoDate, routineRef, plannedBy } from './plan.js';

// The connector's one write, opt-in (ENABLE_WRITE_TOOLS): a date's plan in
// openGym, exactly as the app's day sheet sets it (upstream's setDayPick:
// S.dayPlan[iso], plus S.dayPlanIds[iso] for several routines). Nothing
// else in the state is touched, and the weekly template never is.
//
// openGym only takes the whole state back (PUT /api/data), conditional on
// the rev it was read at. So: validate everything, read fresh, back the
// state up, apply every date, PUT once. A 409 means another device wrote
// in between: the picks are put on top of the state it answers with and
// sent once more; a second 409 gives up with nothing written.

const BACKUPS_KEPT = 50;

function backUp(state) {
  const dir = path.join(config.dataDir, 'opengym-backups');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = `${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(path.join(dir, name), JSON.stringify(state), { mode: 0o600 });
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - BACKUPS_KEPT))) fs.rmSync(path.join(dir, f));
}

function checkInput(days, today) {
  const seen = new Set();
  for (const d of days) {
    if (!isIsoDate(d.date)) throw new Error(`${JSON.stringify(d.date)} is not a date (YYYY-MM-DD). Nothing was changed.`);
    if (d.date < today) throw new Error(`${d.date} is in the past: only today (${today}) or later can be changed. Nothing was changed.`);
    if (seen.has(d.date)) throw new Error(`${d.date} is given twice. Nothing was changed.`);
    seen.add(d.date);
    if (d.rest && d.routineIds?.length) throw new Error(`${d.date} has both routineIds and rest: give one. Nothing was changed.`);
  }
}

function checkRoutines(state, days) {
  const known = new Set((Array.isArray(state.routines) ? state.routines : []).map((r) => r?.id));
  for (const d of days) {
    const unknown = (d.routineIds || []).filter((id) => !known.has(id));
    if (unknown.length) {
      throw new Error(`No routine with id ${unknown.map((id) => JSON.stringify(id)).join(', ')} (${d.date}) — see get_current_routines. Nothing was changed.`);
    }
  }
}

function planOf(raw, days, today) {
  const state = normalizeState(raw);
  return days.map(({ date }) => {
    const ids = effectiveRoutineIds(state, date, today);
    return { routines: ids.map((id) => routineRef(state, id)), plannedBy: plannedBy(state, date, ids, today) };
  });
}

function applyPicks(state, days) {
  const hadLists = 'dayPlanIds' in state;
  for (const d of days) setDayPick(state, d.date, d.rest ? 'rest' : (d.routineIds || []));
  // setDayPick deletes dayPlanIds once its last list goes, as the app does.
  // But the app sends `stamped: true`; for a writer that doesn't, openGym
  // puts back a top-level key left out (sync-stamps.js keepUnknown), and the
  // old list with it: a date cut from two routines to one would keep both.
  // An empty map is a change openGym stamps per date instead.
  if (hadLists && !('dayPlanIds' in state)) state.dayPlanIds = {};
}

export async function setDayPlan(days, today = localIsoDate()) {
  checkInput(days, today);
  let { state, rev } = await fetchStateForWrite();
  checkRoutines(state, days);
  backUp(state);
  for (let attempt = 0; ; attempt++) {
    const before = planOf(state, days, today);
    applyPicks(state, days);
    let r;
    try {
      r = await putState(state, rev);
    } catch (err) {
      if (!err.unconfirmed) throw err;
      const was = Object.fromEntries(days.map(({ date }, i) => [date, before[i]]));
      throw new Error(`${err.message} openGym didn't confirm the save; it may have gone through. Check get_weekly_schedule before trying again. The plan before: ${JSON.stringify(was)}`);
    } finally {
      invalidateStateCache();
    }
    if (!r.conflict) {
      const after = planOf(state, days, today);
      return days.map(({ date }, i) => ({
        date,
        day: WEEKDAY_NAMES[new Date(`${date}T12:00:00Z`).getUTCDay()],
        before: before[i],
        after: after[i],
      }));
    }
    if (attempt > 0) throw new Error("openGym's plan changed twice while saving; nothing was written. Try again.");
    ({ state, rev } = r);
    checkRoutines(state, days);
  }
}

export function registerScheduleWriteTools(server) {
  server.registerTool(
    'set_day_plan',
    {
      title: 'Set the plan for given dates',
      description:
        "Only when the user has asked for or approved this exact change, never on your own. Changes openGym's plan for given dates (today on): routineIds (one or several) or rest: true; neither puts the date back to the weekly plan. One write for all dates, so a move is one call. Answers each date's before/after, to show or undo.",
      inputSchema: {
        days: z.array(z.object({
          date: z.string(),
          routineIds: z.array(z.string().min(1)).max(10).optional(),
          rest: z.literal(true).optional(),
        })).min(1).max(14),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ days }) => asJson({ days: await setDayPlan(days) })
  );
}

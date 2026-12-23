import { z } from 'zod';
import { getState } from '../opengym-client.js';
import { localIsoDate } from '../date-utils.js';
import { asJson } from './shared.js';
import { normalizeState, exerciseOf, fillTemplate, policyName } from '../opengym-logic.js';
import { queueOf, queueView, queueNext, pinState, weekTally } from '../vendor/opengym/queue.js';
import { scheduleModeOf } from '../vendor/opengym/rotation.js';
import { dayPickList } from '../vendor/opengym/day-pick.js';
import { effectiveRoutineIds, effectiveRoutine, lastEntryFor, modeOf, setLabel, exLine } from '../vendor/opengym/history.js';
import { isWarmupRow } from '../vendor/opengym/workout-model.js';
import { buildSessionEntries, startsFromLast } from '../vendor/opengym/session-start.js';
import { programmeStatus } from '../vendor/opengym/programmes.js';
import { isDeloadDay, deloadWhy, nextDeloadWeek, deloadSuggestion } from '../vendor/opengym/deload-cycle.js';
import { backupsOf } from './workouts.js';

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// Always Monday-first in this tool's output, regardless of the account's own
// weekStart display preference (Sunday or Monday) — that's a UI ordering
// choice, not something worth making this tool's shape depend on.
const MONDAY_FIRST_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const isIsoDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) &&
  new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function routineRef(state, id) {
  const r = state.routines.find((x) => x.id === id);
  return { id, name: r?.name ?? null, ...(r?.emoji ? { emoji: r.emoji } : {}) };
}

// state.week is keyed by JS Date.getDay() convention (0=Sunday..6=Saturday),
// each value an array of routine ids for that day (older states: one id).
// A day with no routines assigned has its key deleted entirely — a rest day.
function summarizeFixedWeek(state) {
  return MONDAY_FIRST_ORDER.map((d) => {
    const routines = [].concat(state.week[d] || [])
      .filter((id) => state.routines.some((r) => r.id === id))
      .map((id) => routineRef(state, id));
    return { day: WEEKDAY_NAMES[d], routines };
  });
}

// How a date's plan was decided — the same precedence as upstream's
// effectiveRoutineIds, named (mirrors openGym's own MCP get_week_plan).
export function plannedBy(state, iso, ids, today) {
  const ov = state.dayPlan[iso];
  if (ov === 'rest') return 'rest_override';
  // Several routines picked for one date (openGym 1.4.7, lib/day-pick):
  // effectiveRoutineIds answers with those still to do, so name them by the
  // list, pinned when any is a rotation session still open.
  const list = dayPickList(state, iso);
  if (list) {
    const left = list.filter((id) => state.routines.some((r) => r.id === id) && pinState(state, id, today, iso) !== 'done');
    if (left.length) return left.some((id) => pinState(state, id, today, iso) === 'open') ? 'pinned' : 'override';
  }
  // With the date (openGym 1.4.6): a day picked from today on for a session
  // the pass already did stays picked until that day's week trains it.
  const pin = pinState(state, ov, today, iso);
  if (pin === 'open') return 'pinned';
  if (!pin && ov && state.routines.some((r) => r.id === ov)) return 'override';
  if (ids.length && queueNext(state, iso, today) === ids[0]) return 'rotation';
  return ids.length ? 'weekday' : 'rest';
}

function summarizeRotation(state, today) {
  const view = queueView(state, today);
  if (!view) return null;
  const q = queueOf(state);
  // Ownership, as Plan.jsx decides it: a pass the app's own Rotation
  // feature made carries the saved rotation's id. Anything else was written
  // by an external planner through the API ("Externally managed" in the
  // app) and does not refill itself when complete — it waits for its writer.
  const appManaged = !!state.rotation && q.rotationId === state.rotation.id;
  const tally = weekTally(state, today);
  return {
    label: view.label || null,
    managedBy: appManaged ? 'app' : 'external',
    startsOn: view.startsOn,
    // The pass is set to begin on a future startsOn (e.g. next week's plan
    // already written) — sessions below are that pass, not the current one.
    waiting: view.waiting,
    complete: view.complete,
    // state: done | next (today's session, or the first undone one) |
    // pinned (moved to a specific date, see pinnedTo) | later
    sessions: view.items.map((i) => ({
      routineId: i.id,
      routineName: i.name,
      state: i.state,
      ...(i.on ? { pinnedTo: i.on } : {}),
    })),
    // The Home streak card's figure: this pass's sessions plus any weekday
    // routines planned alongside it, against what's been done.
    weekTally: tally,
  };
}

// Where a number on the session screen actually came from — ported from
// openGym's own MCP (mcp/src/tools.js sourceOf). A routine's own weight is
// the LAST fallback: the session takes this routine's last logged weight for
// the exercise (any routine's, if this one never trained it), then the
// confirmed working weight, and the progression policy then overrides that.
// Progression off is the routine's own target, except under "start from your
// last session" (openGym 1.4.3), where weight and reps are both last time's.
function sourceOf(state, cfg, plan, field, routine, sessionTarget) {
  // Rows a coach or planner set for this routine on this day (openGym 1.4.5,
  // #972) replace the prescription's.
  if (sessionTarget) return 'session_target';
  if (!plan) return 'routine_plan';
  // A deload week of the user's own (1.4.5, no programme running): fewer
  // sets, the weight held at last time's, the reps the routine's.
  if (plan.kind === 'deloadweek') return field === 'weight' && plan.weight != null ? 'deload_week' : 'routine_plan';
  // A running programme's week set the weight: its %1RM, or a deload week
  // taking the policy's weight down (openGym 1.4.4). Its reps are the routine's.
  if (plan.kind === 'programme') {
    if (field === 'weight' && plan.weight != null && (plan.prog?.pct != null || plan.prog?.deload)) return 'programme';
    if (field === 'reps') return 'routine_plan';
  }
  if (plan.kind === 'off') {
    const fromLast = startsFromLast(state) && routine?.excludeFromProgression !== true;
    return fromLast && lastEntryFor(state, cfg.id, routine?.id) ? 'last_session' : 'routine_plan';
  }
  const decided = plan.kind !== 'first' && plan[field] != null;
  if (decided) return field !== 'weight' && plan[field] === cfg[field] ? 'routine_plan' : 'progression';
  const last = lastEntryFor(state, cfg.id, routine?.id);
  if (field === 'reps') return startsFromLast(state) && last ? 'last_session' : 'routine_plan';
  if (last) return 'last_session';
  const conf = state.exWeights[cfg.id];
  return conf && conf.w > 0 ? 'confirmed_weight' : 'routine_plan';
}

// A running programme (openGym 1.4.4: routines run as a block of weeks, each
// with optional %1RM / RPE targets or a deload) as of a date: which week it
// is, and whether that week is a deload. null when none is running.
function programmeOn(state, iso) {
  const st = programmeStatus(state, iso);
  if (!st || st.done) return null;
  return { name: st.programme.name, week: st.week, weeks: st.weeks, deload: st.current?.deload === true, paused: st.paused };
}

// Whether a date is a deload: a running programme's deload week, else (since
// openGym 1.4.5) a deload week of the user's own, every N weeks or added by
// hand or from a suggestion. A running programme's weeks win, as in the app.
function deloadOn(state, iso) {
  const prog = programmeOn(state, iso);
  if (prog) return prog.deload;
  return isDeloadDay(state, iso, !!programmeStatus(state, iso)?.current);
}

// The user's own deload weeks with no programme running: the next one
// within a year, and the app's suggestion to make next week one (its Home
// card: two weeks of falling numbers, or rough daily check-ins). null when
// there's neither, or a programme is running.
function deloadWeeksOf(state, today) {
  if (programmeOn(state, today)) return null;
  const next = nextDeloadWeek(state, today);
  const suggestion = deloadSuggestion(state, today, { programmeOn: !!programmeStatus(state, today)?.current });
  if (!next && !suggestion) return null;
  return {
    ...(next ? { next, kind: deloadWhy(state, next) === 'extra' ? 'added' : 'scheduled' } : {}),
    ...(suggestion ? { suggested: { weekStarting: suggestion.week, reason: suggestion.reason } } : {}),
  };
}

// The session builder reads a programme's week from the session in progress,
// else today. To preview another date, it is given that date as a session
// with nothing in it yet; a session really in progress is left alone.
function asOfDate(state, iso) {
  if (state.active || iso === localIsoDate()) return state;
  return { ...state, active: { d: iso, entries: [] } };
}

function previewRoutine(state, routine, iso) {
  const unit = state.unit || 'kg';
  // The same builder the app starts a session with, so prescription,
  // deloads, warm-up ramps and pyramid rows all come out as on screen.
  const built = buildSessionEntries(asOfDate(state, iso), routine);
  const exercises = (routine.ex || []).map((cfg, i) => {
    const ex = exerciseOf(cfg.id, state);
    const mode = modeOf({ ...cfg, id: cfg.id });
    const plan = built[i].plan || {};
    const rows = built[i].sets || [];
    const firstWork = rows.find((s) => !isWarmupRow(s)) || {};
    const changed = [
      ...(mode === 'reps' && cfg.weight != null && (firstWork.w || 0) !== cfg.weight ? ['weight'] : []),
      ...(mode === 'reps' && (cfg.reps || 0) > 0 && (firstWork.r || 0) !== cfg.reps ? ['reps'] : []),
      ...(mode === 'time' && (cfg.sec || 0) > 0 && (firstWork.sec || 0) !== cfg.sec ? ['sec'] : []),
      ...(mode === 'cardio' && (cfg.min || 0) > 0 && (firstWork.min || 0) !== cfg.min ? ['min'] : []),
    ];
    const target = built[i].sessionTarget || null;
    const weightSource = sourceOf(state, cfg, plan, 'weight', routine, target);
    return {
      exerciseId: cfg.id,
      exerciseName: ex.n,
      mode,
      policy: plan.policy ?? null,
      policyName: plan.policy ? policyName(plan.policy) : null,
      planned: exLine(cfg, unit),
      prescription: {
        kind: plan.kind ?? null,
        ...(plan.weight != null ? { weight: plan.weight } : {}),
        ...(plan.reps != null ? { reps: plan.reps } : {}),
        ...(plan.sets != null ? { sets: plan.sets } : {}),
        ...(plan.sec != null ? { sec: plan.sec } : {}),
        why: Array.isArray(plan.why) ? fillTemplate(plan.why[0], plan.why.slice(1)) : null,
      },
      // This week's target from a running programme, when it has one here.
      ...(plan.kind === 'deloadweek' ? { deloadWeek: true } : {}),
      ...(target ? { sessionTarget: target.by ? { by: target.by } : true } : {}),
      ...(plan.prog && plan.kind !== 'deloadweek'
        ? {
            programme: {
              week: plan.prog.week,
              weeks: plan.prog.weeks,
              ...(plan.prog.pct != null ? { pct1RM: plan.prog.pct } : {}),
              ...(plan.prog.rpe != null ? { targetRpe: plan.prog.rpe } : {}),
              ...(plan.prog.deload ? { deload: true } : {}),
            },
          }
        : {}),
      openingSets: rows.map((s) => ({
        ...(isWarmupRow(s) ? { warmup: true } : {}),
        ...(s.type && s.type !== 'straight' ? { type: s.type } : {}),
        label: setLabel(cfg.id, { ...s, done: undefined }, { ...cfg, id: cfg.id }),
      })),
      weightSource,
      ...(mode === 'reps' ? { repsSource: sourceOf(state, cfg, plan, 'reps', routine, target) } : {}),
      changedFromPlan: changed,
      ...(cfg.sg ? { supersetGroup: cfg.sg } : {}),
      ...backupsOf(cfg, (id) => {
        const b = exerciseOf(id, state);
        return b && !b.missing ? b.n : null;
      }),
    };
  });
  const programme = exercises.some((e) => e.programme) ? programmeOn(state, iso) : null;
  return {
    routineId: routine.id,
    routineName: routine.name,
    // The routine's own note (openGym 1.4.7), shown atop its workout.
    ...(typeof routine.note === 'string' && routine.note.trim() ? { routineNote: routine.note } : {}),
    unit,
    ...(programme ? { programme: { name: programme.name, week: programme.week, weeks: programme.weeks, deload: programme.deload } } : {}),
    ...(exercises.some((e) => e.deloadWeek) ? { deloadWeek: true } : {}),
    excludedFromProgression: routine.excludeFromProgression === true,
    // The profile's "Planned sessions start from" setting.
    startsFrom: startsFromLast(state) ? 'last_session' : 'plan',
    overriddenCount: exercises.filter((e) => e.changedFromPlan.length).length,
    exercises,
  };
}

// What a date holds, and how that was decided.
function plannedDay(state, iso, today) {
  const ids = effectiveRoutineIds(state, iso, today);
  return {
    date: iso,
    day: WEEKDAY_NAMES[new Date(`${iso}T12:00:00Z`).getUTCDay()],
    routines: ids.map((id) => routineRef(state, id)),
    plannedBy: plannedBy(state, iso, ids, today),
    ...(deloadOn(state, iso) ? { deload: true } : {}),
  };
}

// The days from Monday to yesterday as they were planned: openGym keeps a
// day's own change (a swap, a rest) once the day has passed. It keeps no old
// weekday plan, so a change to that itself shows here at once.
export function earlierThisWeek(state, today) {
  const sinceMonday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  return Array.from({ length: sinceMonday }, (_, i) => plannedDay(state, addDays(today, i - sinceMonday), today));
}

export function registerPlanTools(server) {
  server.registerTool(
    'get_weekly_schedule',
    {
      title: 'Get weekly schedule',
      description:
        "openGym's plan as the app resolves it: scheduleMode week (fixed weekdays) or rotation (sessions in order on training days); next7Days with plannedBy; rotation's current pass; programme: a running block's week; deloadWeeks: next and suggested; deload: true on deload days. The plan, not what happened.",
      inputSchema: {},
    },
    async () => {
      const state = normalizeState(await getState());
      const today = localIsoDate();
      const next7Days = Array.from({ length: 7 }, (_, i) => plannedDay(state, addDays(today, i), today));
      const scheduleMode = scheduleModeOf(state);
      return asJson({
        today,
        scheduleMode,
        programme: programmeOn(state, today),
        deloadWeeks: deloadWeeksOf(state, today),
        next7Days,
        // A rotation's past days can't be told from its current pass.
        ...(scheduleMode === 'week' ? { earlierThisWeek: earlierThisWeek(state, today) } : {}),
        rotation: summarizeRotation(state, today),
        fixedWeek: summarizeFixedWeek(state),
      });
    }
  );

  server.registerTool(
    'preview_next_session',
    {
      title: 'Preview next session',
      description:
        "What openGym will open a routine with after progression (3×8 @ 60 kg can open at 65, or lower after a deload): plan, prescription and why, openingSets. Use it before suggesting a weight. Per-side reps are both sides added. programme: this week's block target. restDay: true when nothing's scheduled. alsoPlanned: the date's other routines.",
      inputSchema: {
        routineId: z.string().min(1).optional().describe('From get_current_routines (default: the one scheduled for date).'),
        date: z.string().refine(isIsoDate, 'must be a real YYYY-MM-DD date').optional()
          .describe('YYYY-MM-DD, to pick the scheduled routine (default today).'),
      },
    },
    async ({ routineId, date }) => {
      const state = normalizeState(await getState());
      const iso = date || localIsoDate();
      let routine;
      if (routineId) {
        routine = state.routines.find((r) => r.id === routineId);
        if (!routine) throw new Error(`No routine with id ${JSON.stringify(routineId)} — see get_current_routines.`);
      } else {
        routine = effectiveRoutine(state, iso);
        if (!routine) return asJson({ date: iso, restDay: true, note: 'No routine is scheduled for this date.' });
      }
      // The date's other routines (a weekday with two, or since openGym 1.4.7
      // several picked for one date): this previews the first only.
      const others = routineId
        ? []
        : effectiveRoutineIds(state, iso).filter((id) => id !== routine.id).map((id) => routineRef(state, id));
      return asJson({
        date: iso,
        ...previewRoutine(state, routine, iso),
        ...(others.length ? { alsoPlanned: others.map((r) => ({ routineId: r.id, routineName: r.name })) } : {}),
      });
    }
  );
}

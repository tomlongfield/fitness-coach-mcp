// Pure helpers over the state object S (ported 1:1 from the vanilla app).
// Split by concern into lib/history/ when it moved to TypeScript; this file keeps every name it
// always exported, so its importers did not change. New code can import the module directly.
export { modeOf, isTimed, isBw, isPerSide, sideReps, repStep, setsFromRows, fmtMetres, fmtSec } from './history/modes.js'
export { EFFORT, stepEffort, capEffort, effortOf, warmupEffortOn } from './history/effort.js'
export { setLabel, setsRepsOf, exLine, entryPlan, holdTail, burstRepsOf } from './history/labels.js'
export { defaultConfig, lastLoggedShape, pickedExerciseConfig, NEW_EX_DEFAULTS, newExDefaultsOf } from './history/new-exercise.js'
export { cleanupSg, pairAdjacent, unpairSuperset, supersetUnits, sessionSections, moveSupersetUnit, moveRoutineEntry, unitOf } from './history/supersets.js'
export { workoutAt, entryExcluded, entryRoutineId, lastAcrossRoutines, lastEntryFor, NOTE_MAX, pinnedNoteFor, exNoteFor, freestyleConfig, bestWeightFor } from './history/lookups.js'
export { effectiveRoutineIds, effectiveRoutines, effectiveRoutineId, effectiveRoutine, nextTrainingDay, dayOverridden } from './history/day-plan.js'
export { buildSets, bandClimbReps, seedBands, MAX_PLANNED_WARMUPS, barFloor, dropsOnLast, applyIntensifierPlan, applyFailurePlan, restPauseGoal } from './history/build-sets.js'
export { workoutVolume, bandCountOf, countsBodyweight, countsWarmups, sessionVolume, lifetimeVolume, workoutDay, workoutDuration, setUnits, doneUnits, setUnitsTotal, setsDone, setsDoneActive, lastBW, workSetsDone } from './history/volume.js'
export { cascadeWeight, setSpanAt, copySpanAt, copyRowAt, insertRowAt, removeRowAt, removeLastSet } from './history/row-edit.js'
export { rerampWarmups, liveReramp, insertWarmupRow, canBeWarmup, makeWarmupAt, makeWorkAt } from './history/warmups.js'
export { metricRowsForEntry, metricModeForEntry, entriesForExercise, metricEntriesForExercise, completedRepsOf, bestWeightForEntry } from './history/metrics.js'

// The week streak, with its freezes and badges, lives in lib/streak.js.
export { streakWeeks } from './streak.js'

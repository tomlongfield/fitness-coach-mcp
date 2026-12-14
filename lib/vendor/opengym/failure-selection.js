// Which of an exercise's sets are planned to failure. A slot says it two ways: the flag
// `lastToFailure: true` ("Last set to failure", v1.4.2) and `failureSets`, which names more than
// the last set: 'all', or the 1-based numbers of the sets to take there. They never ride together:
// the sheet writes the flag for "last" and `failureSets` for everything else, and a plan that
// says neither plans none. Reading is tolerant: data from an import is cleaned, never thrown at.
// No i18n here: history.js imports this, and mcp/ imports history.js under plain Node.
// Ported from giulioleuci's engine v2 (#823-#825).

/** The most rows one exercise can plan; a set number above it is junk from a hand-edited file. */
const MAX_ROWS = 50

/** What a slot stores: either field, both optional. Anything else on the slot is ignored. */
                                    
                       
                         
 

/** 'all', 'last', or the ascending set numbers (an empty list is none). */
                                                        

/** The plan's selection, cleaned. `failureSets` wins over a `lastToFailure` left beside it. */
export function failureSetsOf(cfg                                      )                   {
  const value = cfg?.failureSets ?? (cfg?.lastToFailure === true ? 'last' : [])
  if (value === 'all' || value === 'last') return value
  if (!Array.isArray(value)) return []
  const sets = value.filter((n)              => Number.isInteger(n) && n >= 1 && n <= MAX_ROWS)
  return [...new Set(sets)].sort((a, b) => a - b)
}

/** True when the plan takes at least one set to failure. */
export function hasFailurePlan(cfg                                      )          {
  const selection = failureSetsOf(cfg)
  return typeof selection === 'string' || selection.length > 0
}

/** Is set `index` (0-based) of `count` planned to failure? "Last" follows the count as it is. */
export function failureSetSelected(cfg                                      , index        , count        )          {
  if (index < 0 || index >= count) return false
  const selection = failureSetsOf(cfg)
  if (selection === 'all') return true
  if (selection === 'last') return index === count - 1
  return selection.includes(index + 1)
}

/** "+" when every one of `count` sets goes to failure, "(+)" when only some do, "" when none. */
export function failureSuffix(cfg                                      , count        )         {
  const marks = Array.from({ length: Math.max(0, count) }, (_, i) => failureSetSelected(cfg, i, count))
  return marks.some(Boolean) ? (marks.every(Boolean) ? '+' : '(+)') : ''
}

/** The fields a slot stores for a selection: the flag for "last", `failureSets` for the rest, nothing for none. */
export function failureFieldsOf(selection                                     , count         = MAX_ROWS)                                                           {
  if (selection === 'last') return { lastToFailure: true }
  if (selection === 'all') return { failureSets: 'all' }
  const sets = (selection || []).filter(n => n <= count)
  return sets.length ? { failureSets: sets } : {}
}

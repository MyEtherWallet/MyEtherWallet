import type { RwaDuration, RwaDurationUnit } from '@/mew_api/schemaRwaRewards'

export const UNIT_MS: Record<RwaDurationUnit, number> = {
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
}

/** The unit names in `rwaRewards`, each pluralised per locale. */
export const DURATION_UNIT_KEYS: Record<RwaDurationUnit, string> = {
  minutes: 'rwaRewards.unit_minute',
  hours: 'rwaRewards.unit_hour',
  days: 'rwaRewards.unit_day',
}

/** The most chips the hold tracker draws: nine rows of its seven columns. */
export const MAX_HOLD_CHIPS = 63

/**
 * How many chips the hold tracker draws: one per unit of the hold, 21 for
 * production's 21 days and 5 for staging's 5 minutes. The amount is outside
 * data and the tracker can only draw a whole number of chips, so a part unit
 * counts as one more chip (2.5 hours draw three) and a hold stated in a great
 * many units is spread over `MAX_HOLD_CHIPS`. Labels and deadlines keep the
 * hold as the server states it.
 */
export const holdChipCount = ({ amount }: RwaDuration) =>
  Math.min(Math.max(Math.ceil(amount), 1), MAX_HOLD_CHIPS)

/**
 * Which chip of the hold tracker an entry is on, from 1 to `holdChipCount`.
 * Counted back from the time left until the entry qualifies, each chip an
 * equal share of the hold: one unit of it, unless the count was rounded or
 * capped. A missing deadline, or more time left than the whole hold, reads as
 * the first chip.
 */
export const holdChipAt = (remainingMs: number | null, hold: RwaDuration) => {
  if (remainingMs === null) return 1
  const chips = holdChipCount(hold)
  const chipMs = (hold.amount * UNIT_MS[hold.unit]) / chips
  const chipsLeft = Math.floor(remainingMs / chipMs)
  return Math.min(Math.max(chips - chipsLeft, 1), chips)
}

/**
 * The time left on a hold as the copy states it: in the hold's own unit,
 * rounded up. 9.5 days left of a 21-day hold read as 10 days, and 2.5 minutes
 * left of staging's 5-minute hold as 3 minutes, where a count in days would
 * call every moment of it "1 day". Zero once the hold is over, or with no
 * deadline to count to.
 */
export const holdTimeLeft = (
  remainingMs: number | null,
  { unit }: RwaDuration,
): RwaDuration => ({
  amount: Math.max(0, Math.ceil((remainingMs ?? 0) / UNIT_MS[unit])),
  unit,
})

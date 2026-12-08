import type { RwaDuration, RwaDurationUnit } from '@/mew_api/schemaRwaRewards'

const UNIT_MS: Record<RwaDurationUnit, number> = {
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
}

/**
 * Which chip of the hold tracker an entry is on, from 1 to the hold's amount.
 * Counted back from the time left until the entry qualifies, in the hold's own
 * unit: production holds for days, staging for minutes. A missing deadline, or
 * more time left than the whole hold, reads as the first chip.
 */
export const holdChipAt = (
  remainingMs: number | null,
  { amount, unit }: RwaDuration,
) => {
  if (remainingMs === null) return 1
  const unitsLeft = Math.floor(remainingMs / UNIT_MS[unit])
  return Math.min(Math.max(amount - unitsLeft, 1), amount)
}

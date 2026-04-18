export const DEFAULT_LUCK_LEVELS = [1, 2, 3, 4, 5]

export const DEFAULT_LUCK_LEVEL = 3
export const DEFAULT_GLOBAL_MULTIPLIER = 0
export const DEFAULT_CARD_LEVEL = 1
export const CARD_LEVEL_BONUS_PERCENT = 10

export function normalizeLuckLevels(levels?: number[]) {
  const normalized = [...new Set((levels ?? []).filter((level) => Number.isInteger(level) && level >= 1))].sort((left, right) => left - right)
  return normalized.length > 0 ? normalized : [...DEFAULT_LUCK_LEVELS]
}

export function getLuckLevelLabel(level: number) {
  return `运气 ${level}`
}
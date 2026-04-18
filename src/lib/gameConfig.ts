export const DEFAULT_LUCK_LEVELS = [0, 1, 2, 3, 4]

export const DEFAULT_LUCK_LEVEL = 0
export const DEFAULT_GLOBAL_MULTIPLIER = 0
export const DEFAULT_CARD_LEVEL = 0

export function normalizeLuckLevels(levels?: number[]) {
  const normalized = [...new Set((levels ?? []).filter((level) => Number.isInteger(level) && level >= 0))].sort((left, right) => left - right)
  return normalized.length > 0 ? normalized : [...DEFAULT_LUCK_LEVELS]
}

export function getLuckLevelLabel(level: number) {
  return `运气 ${level}`
}

export function getCardLevelLabel(level: number) {
  return `等级 ${level}`
}

export function getCardLevelMultiplier(level: number) {
  return 1.3 ** Math.max(level, 0)
}

export function applyCardLevelToReward(reward: number, level: number) {
  return Math.round(reward * getCardLevelMultiplier(level))
}
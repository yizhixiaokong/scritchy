export const DEFAULT_LUCK_LEVELS = [1, 2, 3, 4, 5]

export const DEFAULT_LUCK_LEVEL = 3
export const DEFAULT_GLOBAL_MULTIPLIER = 0
export const DEFAULT_CARD_LEVEL = 1

type CardLevelRuleLike = {
  level: number
  rewardMultiplierPercent: number
}

export function normalizeLuckLevels(levels?: number[]) {
  const normalized = [...new Set((levels ?? []).filter((level) => Number.isInteger(level) && level >= 1))].sort((left, right) => left - right)
  return normalized.length > 0 ? normalized : [...DEFAULT_LUCK_LEVELS]
}

export function getLuckLevelLabel(level: number) {
  return `运气 ${level}`
}

export function createDefaultCardLevelRules(maxLevel = 5) {
  return Array.from({ length: Math.max(DEFAULT_CARD_LEVEL, maxLevel) }, (_, index) => ({
    level: index + 1,
    rewardMultiplierPercent: index * 10,
  }))
}

export function normalizeCardLevelRules(rules?: CardLevelRuleLike[], maxLevel = 5) {
  const validRules = Array.isArray(rules)
    ? rules.filter(
        (rule) =>
          Number.isInteger(rule.level) &&
          rule.level >= DEFAULT_CARD_LEVEL &&
          Number.isFinite(rule.rewardMultiplierPercent),
      )
    : []

  if (validRules.length === 0) {
    return createDefaultCardLevelRules(maxLevel)
  }

  const highestLevel = Math.max(maxLevel, ...validRules.map((rule) => rule.level))
  const rewardMap = new Map(validRules.map((rule) => [rule.level, rule.rewardMultiplierPercent]))

  return Array.from({ length: highestLevel }, (_, index) => ({
    level: index + 1,
    rewardMultiplierPercent: rewardMap.get(index + 1) ?? index * 10,
  }))
}

export function getCardLevelRewardPercent(cardLevelRules: CardLevelRuleLike[], level: number) {
  return cardLevelRules.find((rule) => rule.level === level)?.rewardMultiplierPercent ?? (Math.max(level, 1) - 1) * 10
}
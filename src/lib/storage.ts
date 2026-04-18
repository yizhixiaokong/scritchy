import {
  DEFAULT_CARD_LEVEL,
  DEFAULT_GLOBAL_MULTIPLIER,
  DEFAULT_LUCK_LEVEL,
  LUCK_LEVELS,
} from './gameConfig'
import type { AppSettings, CombinationConfig, LuckProbabilityMap, MatchTier, SymbolReward } from '../types'

const STORAGE_KEY = 'scritchy-combinations'
const SETTINGS_STORAGE_KEY = 'scritchy-settings'

type LegacyPrizeRule = {
  id: string
  symbolId: string
  matchCount: number
  reward: number
}

type LegacySymbolConfig = {
  id: string
  name: string
  probabilityInput?: string
  probabilityByLuck?: LuckProbabilityMap
  rewards?: SymbolReward[]
}

type LegacyCombinationConfig = {
  id: string
  name: string
  cost: number
  scratchCount: number
  cardLevel?: number
  symbols: LegacySymbolConfig[]
  tiers?: MatchTier[]
  rules?: LegacyPrizeRule[]
}

function createId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
}

function createDefaultProbabilityMap(probabilityInput = '0') {
  return Object.fromEntries(LUCK_LEVELS.map((level) => [String(level), probabilityInput]))
}

function normalizeProbabilityMap(symbol: LegacySymbolConfig) {
  return {
    ...createDefaultProbabilityMap(symbol.probabilityInput ?? '0'),
    ...(symbol.probabilityByLuck ?? {}),
  }
}

function normalizeSymbolRewards(symbol: LegacySymbolConfig, tiers: MatchTier[], legacyRules: LegacyPrizeRule[]) {
  const rewardMap = new Map<string, number>()

  symbol.rewards?.forEach((rewardEntry) => {
    rewardMap.set(rewardEntry.tierId, rewardEntry.reward)
  })

  legacyRules
    .filter((rule) => rule.symbolId === symbol.id)
    .forEach((rule) => {
      const matchingTier = tiers.find((tier) => tier.matchCount === rule.matchCount)
      if (matchingTier) {
        rewardMap.set(matchingTier.id, rule.reward)
      }
    })

  return tiers.map((tier) => ({
    tierId: tier.id,
    reward: rewardMap.get(tier.id) ?? 0,
  }))
}

function normalizeCombination(combination: LegacyCombinationConfig): CombinationConfig {
  const legacyRules = Array.isArray(combination.rules) ? combination.rules : []
  const tiers = Array.isArray(combination.tiers) && combination.tiers.length > 0
    ? combination.tiers
    : [...new Set(legacyRules.map((rule) => rule.matchCount))]
        .sort((left, right) => left - right)
        .map((matchCount) => ({ id: createId('tier'), matchCount }))

  const fallbackTiers = tiers.length > 0 ? tiers : [{ id: createId('tier'), matchCount: 2 }]

  return {
    id: combination.id,
    name: combination.name,
    cost: combination.cost,
    scratchCount: combination.scratchCount,
    cardLevel:
      Number.isInteger(combination.cardLevel) && (combination.cardLevel ?? 0) >= 1
        ? (combination.cardLevel as number)
        : DEFAULT_CARD_LEVEL,
    tiers: fallbackTiers,
    symbols: combination.symbols.map((symbol) => ({
      id: symbol.id,
      name: symbol.name,
      probabilityByLuck: normalizeProbabilityMap(symbol),
      rewards: normalizeSymbolRewards(symbol, fallbackTiers, legacyRules),
    })),
  }
}

export function loadStoredCombinations(): CombinationConfig[] | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return null
    }
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.map((combination) => normalizeCombination(combination as LegacyCombinationConfig))
      : null
  } catch {
    return null
  }
}

export function saveStoredCombinations(combinations: CombinationConfig[]) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(combinations))
}

export function loadStoredSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY)
    if (!raw) {
      return {
        luckLevel: DEFAULT_LUCK_LEVEL,
        rewardMultiplierPercent: DEFAULT_GLOBAL_MULTIPLIER,
      }
    }

    const parsed = JSON.parse(raw) as Partial<AppSettings>

    return {
      luckLevel:
        typeof parsed.luckLevel === 'number' && LUCK_LEVELS.includes(parsed.luckLevel as (typeof LUCK_LEVELS)[number])
          ? parsed.luckLevel
          : DEFAULT_LUCK_LEVEL,
      rewardMultiplierPercent:
        typeof parsed.rewardMultiplierPercent === 'number'
          ? parsed.rewardMultiplierPercent
          : DEFAULT_GLOBAL_MULTIPLIER,
    }
  } catch {
    return {
      luckLevel: DEFAULT_LUCK_LEVEL,
      rewardMultiplierPercent: DEFAULT_GLOBAL_MULTIPLIER,
    }
  }
}

export function saveStoredSettings(settings: AppSettings) {
  window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings))
}

export function exportCombinations(combinations: CombinationConfig[]) {
  const blob = new Blob([JSON.stringify(combinations, null, 2)], {
    type: 'application/json',
  })

  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `scritchy-combinations-${new Date().toISOString().slice(0, 10)}.json`
  anchor.click()
  URL.revokeObjectURL(url)
}

export async function importCombinations(file: File): Promise<CombinationConfig[]> {
  const text = await file.text()
  const parsed = JSON.parse(text)
  if (!Array.isArray(parsed)) {
    throw new Error('导入文件必须是组合数组。')
  }
  return parsed.map((combination) => normalizeCombination(combination as LegacyCombinationConfig))
}
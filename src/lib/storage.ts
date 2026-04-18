import type { CombinationConfig, MatchTier, SymbolReward } from '../types'

const STORAGE_KEY = 'scritchy-combinations'

type LegacyPrizeRule = {
  id: string
  symbolId: string
  matchCount: number
  reward: number
}

type LegacySymbolConfig = {
  id: string
  name: string
  probabilityInput: string
  rewards?: SymbolReward[]
}

type LegacyCombinationConfig = {
  id: string
  name: string
  cost: number
  scratchCount: number
  symbols: LegacySymbolConfig[]
  tiers?: MatchTier[]
  rules?: LegacyPrizeRule[]
}

function createId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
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
    tiers: fallbackTiers,
    symbols: combination.symbols.map((symbol) => ({
      id: symbol.id,
      name: symbol.name,
      probabilityInput: symbol.probabilityInput,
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
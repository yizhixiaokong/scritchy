export type LuckProbabilityMap = Record<string, string>

export type SymbolConfig = {
  id: string
  name: string
  probabilityByLuck: LuckProbabilityMap
  rewards: SymbolReward[]
}

export type SymbolReward = {
  tierId: string
  reward: number
}

export type MatchTier = {
  id: string
  matchCount: number
}

export type CardLevelRule = {
  level: number
  rewardMultiplierPercent: number
}

export type CombinationConfig = {
  id: string
  name: string
  cost: number
  scratchCount: number
  cardLevel: number
  symbols: SymbolConfig[]
  tiers: MatchTier[]
}

export type AppSettings = {
  luckLevel: number
  luckLevels: number[]
  cardLevelRules: CardLevelRule[]
  rewardMultiplierPercent: number
}

export type RuleSummary = {
  ruleId: string
  label: string
  expectedContribution: number
}

export type PayoutBucket = {
  reward: number
  probability: number
}

export type CalculationResult = {
  valid: boolean
  issues: string[]
  parsedProbabilities: number[]
  stateCount: number
  expectedGross: number
  expectedNet: number
  roi: number
  maxReward: number
  ruleSummaries: RuleSummary[]
  payoutDistribution: PayoutBucket[]
}
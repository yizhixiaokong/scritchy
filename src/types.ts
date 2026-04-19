export type LuckProbabilityMap = Record<string, string>

export type AmountUnit = 'base' | 'K' | 'M' | 'B' | 'T' | 'Qa' | 'Qi' | 'Sx' | 'Sp' | 'Oc' | 'No' | 'Dc' | 'Ud'

export type CombinationGroup = {
  id: string
  name: string
  baseUnit: AmountUnit
}

export type SymbolConfig = {
  id: string
  name: string
  triggerCount: number | null
  isRepeatable: boolean
  probabilityByLuck: LuckProbabilityMap
  rewards: SymbolReward[]
}

export type SymbolRewardMode = 'amount' | 'multiplier'

export type SymbolReward = {
  tierId: string
  rewardType?: SymbolRewardMode
  reward: number
}

export type MatchTier = {
  id: string
  matchCount: number
}

export type CombinationConfig = {
  id: string
  groupId: string
  name: string
  enabled: boolean
  cost: number
  scratchCount: number
  cardLevel: number
  symbols: SymbolConfig[]
  tiers: MatchTier[]
}

export type AppSettings = {
  luckLevel: number
  luckLevels: number[]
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

export type ManualOpenResult = {
  expectedGross: number
  expectedNet: number
  roi: number
  maxReward: number
  payoutDistribution: PayoutBucket[]
}

export type CalculationDetailLevel = 'summary' | 'analysis' | 'distribution' | 'full'

export type CalculationResult = {
  detailLevel: CalculationDetailLevel
  isApproximate: boolean
  prunedProbabilityMass: number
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
  manualOpenResult: ManualOpenResult | null
}
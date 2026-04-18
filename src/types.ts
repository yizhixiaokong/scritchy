export type SymbolConfig = {
  id: string
  name: string
  probabilityInput: string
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

export type CombinationConfig = {
  id: string
  name: string
  cost: number
  scratchCount: number
  symbols: SymbolConfig[]
  tiers: MatchTier[]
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
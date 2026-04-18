export type SymbolConfig = {
  id: string
  name: string
  probabilityInput: string
}

export type PrizeRule = {
  id: string
  symbolId: string
  matchCount: number
  reward: number
}

export type CombinationConfig = {
  id: string
  name: string
  cost: number
  scratchCount: number
  symbols: SymbolConfig[]
  rules: PrizeRule[]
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
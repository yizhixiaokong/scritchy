import type { CalculationResult, CombinationConfig, PrizeRule } from '../types'

const EPSILON = 1e-12
const MAX_STATE_COUNT = 250000

export function formatPercent(value: number) {
  return `${(value * 100).toFixed(2)}%`
}

export function formatCurrency(value: number) {
  return new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency: 'CNY',
    maximumFractionDigits: 2,
  }).format(value)
}

export function parseProbabilityInput(input: string): number | null {
  const normalized = input.trim()

  if (!normalized) {
    return null
  }

  if (normalized.endsWith('%')) {
    const numeric = Number(normalized.slice(0, -1).trim())
    return Number.isFinite(numeric) ? numeric / 100 : null
  }

  if (normalized.includes('/')) {
    const [left, right] = normalized.split('/').map((part) => part.trim())
    const numerator = Number(left)
    const denominator = Number(right)

    if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
      return null
    }

    return numerator / denominator
  }

  const numeric = Number(normalized)
  if (!Number.isFinite(numeric)) {
    return null
  }

  if (normalized.includes('.')) {
    return numeric >= 0 && numeric <= 1 ? numeric : numeric / 100
  }

  return numeric / 100
}

function buildRuleLabel(rule: PrizeRule, symbolName: string) {
  return `${symbolName} 每满 ${rule.matchCount} 个 -> ${formatCurrency(rule.reward)}`
}

function countStates(scratchCount: number, symbolCount: number) {
  let result = 1
  for (let index = 1; index <= symbolCount - 1; index += 1) {
    result = (result * (scratchCount + index)) / index
  }
  return Math.round(result)
}

function binomialCoefficient(total: number, choose: number) {
  if (choose < 0 || choose > total) {
    return 0
  }

  const size = Math.min(choose, total - choose)
  let result = 1

  for (let index = 1; index <= size; index += 1) {
    result = (result * (total - size + index)) / index
  }

  return result
}

export function calculateCombination(config: CombinationConfig): CalculationResult {
  const issues: string[] = []
  const parsedProbabilities = config.symbols.map((symbol) => parseProbabilityInput(symbol.probabilityInput))
  const probabilityValues = parsedProbabilities.map((probability) => probability ?? 0)
  const names = config.symbols.map((symbol) => symbol.name.trim())
  const lowerNames = new Set<string>()

  if (!config.name.trim()) {
    issues.push('组合名称不能为空。')
  }

  if (!Number.isFinite(config.cost) || config.cost < 0) {
    issues.push('购卡成本必须是大于等于 0 的数字。')
  }

  if (!Number.isInteger(config.scratchCount) || config.scratchCount < 1) {
    issues.push('卡面数量必须是大于等于 1 的整数。')
  }

  if (config.symbols.length < 2) {
    issues.push('至少需要 2 个符号。')
  }

  names.forEach((name) => {
    if (!name) {
      issues.push('符号名称不能为空。')
      return
    }

    const key = name.toLocaleLowerCase('zh-CN')
    if (lowerNames.has(key)) {
      issues.push('符号名称不能重复。')
    }
    lowerNames.add(key)
  })

  parsedProbabilities.forEach((probability, index) => {
    if (probability === null || probability < 0 || probability > 1) {
      issues.push(`符号“${names[index] || `#${index + 1}`}”的概率格式无效。`)
    }
  })

  const allProbabilitiesValid = parsedProbabilities.every((probability) => probability !== null)
  const probabilitySum = probabilityValues.reduce((sum, probability) => sum + probability, 0)

  if (allProbabilitiesValid && Math.abs(probabilitySum - 1) > 0.0001) {
    issues.push(`符号概率总和必须等于 1，当前为 ${probabilitySum.toFixed(6)}。`)
  }

  if (config.rules.length === 0) {
    issues.push('至少需要 1 条中奖规则。')
  }

  const symbolIdSet = new Set(config.symbols.map((symbol) => symbol.id))
  config.rules.forEach((rule, index) => {
    if (!symbolIdSet.has(rule.symbolId)) {
      issues.push(`第 ${index + 1} 条规则关联的符号不存在。`)
    }
    if (!Number.isInteger(rule.matchCount) || rule.matchCount < 1 || rule.matchCount > config.scratchCount) {
      issues.push(`第 ${index + 1} 条规则的凑满个数必须在 1 到 ${config.scratchCount} 之间。`)
    }
    if (!Number.isFinite(rule.reward)) {
      issues.push(`第 ${index + 1} 条规则的奖励必须是有效数字。`)
    }
  })

  const stateCount = countStates(config.scratchCount, config.symbols.length)
  if (stateCount > MAX_STATE_COUNT) {
    issues.push(`当前组合需要精确遍历 ${stateCount.toLocaleString()} 种计数状态，已超出第一版计算上限。请减少卡面数量或符号数量。`)
  }

  const symbolIndexMap = new Map(config.symbols.map((symbol, index) => [symbol.id, index]))
  const defaultSummaries = config.rules.map((rule) => {
    const symbolIndex = symbolIndexMap.get(rule.symbolId) ?? 0
    return {
      ruleId: rule.id,
      label: buildRuleLabel(rule, names[symbolIndex] || '未知符号'),
      expectedContribution: 0,
    }
  })

  if (issues.length > 0) {
    return {
      valid: false,
      issues,
      parsedProbabilities: probabilityValues,
      stateCount,
      expectedGross: 0,
      expectedNet: -config.cost,
      roi: config.cost === 0 ? 0 : -1,
      maxReward: 0,
      ruleSummaries: defaultSummaries,
      payoutDistribution: [],
    }
  }

  const counts = new Array(config.symbols.length).fill(0)
  const ruleContributionMap = new Map<string, number>()
  const payoutMap = new Map<number, number>()
  let expectedGross = 0
  let maxReward = 0

  const evaluateState = (probability: number) => {
    let totalReward = 0

    for (const rule of config.rules) {
      const symbolIndex = symbolIndexMap.get(rule.symbolId)
      if (symbolIndex === undefined) {
        continue
      }

      const completeSets = Math.floor(counts[symbolIndex] / rule.matchCount)
      const contribution = completeSets * rule.reward
      totalReward += contribution

      if (contribution !== 0) {
        ruleContributionMap.set(
          rule.id,
          (ruleContributionMap.get(rule.id) ?? 0) + contribution * probability,
        )
      }
    }

    expectedGross += totalReward * probability
    maxReward = Math.max(maxReward, totalReward)
    payoutMap.set(totalReward, (payoutMap.get(totalReward) ?? 0) + probability)
  }

  const visit = (symbolIndex: number, remaining: number, probability: number) => {
    if (symbolIndex === config.symbols.length - 1) {
      counts[symbolIndex] = remaining
      const leafProbability = probability * probabilityValues[symbolIndex] ** remaining
      if (leafProbability > EPSILON) {
        evaluateState(leafProbability)
      }
      return
    }

    for (let count = 0; count <= remaining; count += 1) {
      counts[symbolIndex] = count
      const branchProbability = probability * binomialCoefficient(remaining, count) * probabilityValues[symbolIndex] ** count
      if (branchProbability <= EPSILON) {
        continue
      }
      visit(symbolIndex + 1, remaining - count, branchProbability)
    }
  }

  visit(0, config.scratchCount, 1)

  const expectedNet = expectedGross - config.cost
  return {
    valid: true,
    issues: [],
    parsedProbabilities: probabilityValues,
    stateCount,
    expectedGross,
    expectedNet,
    roi: config.cost === 0 ? 0 : expectedNet / config.cost,
    maxReward,
    ruleSummaries: config.rules.map((rule) => {
      const symbolIndex = symbolIndexMap.get(rule.symbolId) ?? 0
      return {
        ruleId: rule.id,
        label: buildRuleLabel(rule, names[symbolIndex] || '未知符号'),
        expectedContribution: ruleContributionMap.get(rule.id) ?? 0,
      }
    }),
    payoutDistribution: [...payoutMap.entries()]
      .sort((left, right) => right[0] - left[0])
      .map(([reward, probability]) => ({ reward, probability })),
  }
}
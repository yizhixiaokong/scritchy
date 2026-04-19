import { applyCardLevelToReward } from './gameConfig'
import type { AmountUnit, CalculationResult, CombinationConfig, ManualOpenResult, MatchTier, SymbolConfig } from '../types'

const EPSILON = 1e-12
const MAX_STATE_COUNT = 250000

type CalculationOptions = {
  luckLevel: number
  rewardMultiplierPercent: number
}

const AMOUNT_UNIT_SCALE_MAP: Record<AmountUnit, number> = {
  base: 1,
  K: 1_000,
  M: 1_000_000,
  B: 1_000_000_000,
  T: 1_000_000_000_000,
  Qa: 1_000_000_000_000_000,
  Qi: 1_000_000_000_000_000_000,
  Sx: 1_000_000_000_000_000_000_000,
  Sp: 1_000_000_000_000_000_000_000_000,
}

export function getAmountUnitScale(unit: AmountUnit) {
  return AMOUNT_UNIT_SCALE_MAP[unit]
}

export function formatPercent(value: number) {
  return `${(value * 100).toFixed(2)}%`
}

function trimTrailingZeros(value: string) {
  return value.replace(/\.0+$|(\.\d*[1-9])0+$/, '$1')
}

export function formatCompactCurrency(value: number) {
  const absoluteValue = Math.abs(value)
  const sign = value < 0 ? '-' : ''

  const compactUnits = [
    { threshold: 1_000_000_000_000_000_000_000_000, suffix: 'Sp' },
    { threshold: 1_000_000_000_000_000_000_000, suffix: 'Sx' },
    { threshold: 1_000_000_000_000_000_000, suffix: 'Qi' },
    { threshold: 1_000_000_000_000_000, suffix: 'Qa' },
    { threshold: 1_000_000_000_000, suffix: 'T' },
    { threshold: 1_000_000_000, suffix: 'B' },
    { threshold: 1_000_000, suffix: 'M' },
    { threshold: 1_000, suffix: 'K' },
  ]

  const unit = compactUnits.find((entry) => absoluteValue >= entry.threshold)
  if (!unit) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 2,
    }).format(value)
  }

  const scaledValue = absoluteValue / unit.threshold
  const fractionDigits = scaledValue >= 100 ? 0 : scaledValue >= 10 ? 1 : 2
  return `${sign}$${trimTrailingZeros(scaledValue.toFixed(fractionDigits))}${unit.suffix}`
}

export function formatCurrency(value: number) {
  const fullCurrency = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  }).format(value)
  const compactCurrency = formatCompactCurrency(value)

  return compactCurrency === fullCurrency
    ? fullCurrency
    : `${fullCurrency} (${compactCurrency})`
}

export function formatCurrencyByUnit(value: number, unit: AmountUnit) {
  if (unit === 'base') {
    return formatCurrency(value)
  }

  const scale = getAmountUnitScale(unit)
  const scaledValue = value / scale
  const sign = scaledValue < 0 ? '-' : ''
  const absoluteScaledValue = Math.abs(scaledValue)
  const fractionDigits = absoluteScaledValue >= 100 ? 0 : absoluteScaledValue >= 10 ? 1 : 2
  const shortValue = `${sign}$${trimTrailingZeros(absoluteScaledValue.toFixed(fractionDigits))}${unit}`
  const compactValue = formatCompactCurrency(value)

  return compactValue === shortValue
    ? shortValue
    : `${shortValue} (${compactValue})`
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

  return numeric / 100
}

function buildRuleLabel(
  tier: MatchTier,
  symbolName: string,
  reward: number,
  triggerCount: number | null,
  isRepeatable: boolean,
) {
  const effectiveTriggerCount = triggerCount ?? tier.matchCount

  if (isRepeatable) {
    return `${symbolName} 每满 ${effectiveTriggerCount} 个 -> ${formatCurrency(reward)}`
  }

  return `${symbolName} 达到 ${effectiveTriggerCount} 个至多触发一次 -> ${formatCurrency(reward)}`
}

function normalizeTriggerCount(triggerCount: number | null | undefined) {
  return typeof triggerCount === 'number' ? triggerCount : null
}

function getRewardTriggerCount(
  triggerCount: number | null | undefined,
  isRepeatable: boolean,
  openedCount: number,
  matchCount: number,
) {
  const effectiveTriggerCount = normalizeTriggerCount(triggerCount) ?? matchCount

  if (isRepeatable) {
    return Math.floor(openedCount / effectiveTriggerCount)
  }

  return openedCount >= effectiveTriggerCount ? 1 : 0
}

function countStates(scratchCount: number, symbolCount: number) {
  let result = 1
  for (let index = 1; index <= symbolCount - 1; index += 1) {
    result = (result * (scratchCount + index)) / index
  }
  return Math.round(result)
}

function countStatesWithSymbolCap(scratchCount: number, maxCounts: number[]) {
  const ways = new Array(scratchCount + 1).fill(0)
  ways[0] = 1

  for (let symbolIndex = 0; symbolIndex < maxCounts.length; symbolIndex += 1) {
    const nextWays = new Array(scratchCount + 1).fill(0)

    for (let used = 0; used <= scratchCount; used += 1) {
      if (ways[used] === 0) {
        continue
      }

      const maxCountForSymbol = Math.min(maxCounts[symbolIndex], scratchCount - used)
      for (let count = 0; count <= maxCountForSymbol; count += 1) {
        nextWays[used + count] += ways[used]
      }
    }

    for (let used = 0; used <= scratchCount; used += 1) {
      ways[used] = nextWays[used]
    }
  }

  return ways[scratchCount]
}

function buildCountStateKey(counts: number[]) {
  return counts.join(',')
}

function getSymbolCap(symbol: SymbolConfig, tiers: MatchTier[], scratchCount: number) {
  if (symbol.isRepeatable) {
    return scratchCount
  }

  const fallbackCap = Math.max(...tiers.map((tier) => tier.matchCount), 0)
  const normalizedTriggerCount = normalizeTriggerCount(symbol.triggerCount)
  const nextCap = normalizedTriggerCount ?? fallbackCap
  return Math.min(nextCap > 0 ? nextCap : scratchCount, scratchCount)
}

function calculateSymbolReward(
  symbol: SymbolConfig,
  openedCount: number,
  tierMap: Map<string, MatchTier>,
  cardLevel: number,
  globalRewardScale: number,
) {
  let totalReward = 0

  for (const rewardEntry of symbol.rewards) {
    const tier = tierMap.get(rewardEntry.tierId)
    if (!tier) {
      continue
    }

    const scaledReward = applyCardLevelToReward(rewardEntry.reward, cardLevel) * globalRewardScale
    const triggerCount = getRewardTriggerCount(symbol.triggerCount, symbol.isRepeatable, openedCount, tier.matchCount)
    totalReward += triggerCount * scaledReward
  }

  return totalReward
}

function calculateBestManualOpenReward(
  symbol: SymbolConfig,
  observedCount: number,
  tierMap: Map<string, MatchTier>,
  cardLevel: number,
  globalRewardScale: number,
) {
  let bestReward = Number.NEGATIVE_INFINITY

  for (let openedCount = 0; openedCount <= observedCount; openedCount += 1) {
    bestReward = Math.max(
      bestReward,
      calculateSymbolReward(symbol, openedCount, tierMap, cardLevel, globalRewardScale),
    )
  }

  return Number.isFinite(bestReward) ? bestReward : 0
}

export function calculateCombination(config: CombinationConfig, options: CalculationOptions): CalculationResult {
  const issues: string[] = []
  const parsedProbabilities = config.symbols.map((symbol) =>
    parseProbabilityInput(symbol.probabilityByLuck[String(options.luckLevel)] ?? ''),
  )
  const probabilityValues = parsedProbabilities.map((probability) => probability ?? 0)
  const names = config.symbols.map((symbol) => symbol.name.trim())
  const lowerNames = new Set<string>()
  const globalRewardScale = 1 + options.rewardMultiplierPercent / 100
  const symbolCaps = config.symbols.map((symbol) => getSymbolCap(symbol, config.tiers, config.scratchCount))
  const hasCappedSymbols = symbolCaps.some((cap) => cap < config.scratchCount)

  if (!config.name.trim()) {
    issues.push('组合名称不能为空。')
  }

  if (!Number.isFinite(config.cost) || config.cost < 0) {
    issues.push('购卡成本必须是大于等于 0 的数字。')
  }

  if (!Number.isInteger(config.scratchCount) || config.scratchCount < 1) {
    issues.push('卡面数量必须是大于等于 1 的整数。')
  }

  if (!Number.isInteger(config.cardLevel) || config.cardLevel < 0) {
    issues.push('卡面等级必须是大于等于 0 的整数。')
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
      issues.push(`符号“${names[index] || `#${index + 1}`}”在当前运气等级下的概率格式无效。`)
    }
  })

  const allProbabilitiesValid = parsedProbabilities.every((probability) => probability !== null)
  const probabilitySum = probabilityValues.reduce((sum, probability) => sum + probability, 0)

  if (allProbabilitiesValid && Math.abs(probabilitySum - 1) > 0.0001) {
    issues.push(`当前运气等级下的符号概率总和必须等于 1，当前为 ${probabilitySum.toFixed(6)}。`)
  }

  if (config.tiers.length === 0) {
    issues.push('至少需要 1 个固定中奖档位。')
  }

  const tierCounts = new Set<number>()
  config.tiers.forEach((tier, index) => {
    if (!Number.isInteger(tier.matchCount) || tier.matchCount < 1 || tier.matchCount > config.scratchCount) {
      issues.push(`第 ${index + 1} 个档位的相同图案数量必须在 1 到 ${config.scratchCount} 之间。`)
    }
    if (tierCounts.has(tier.matchCount)) {
      issues.push('固定中奖档位不能重复。')
    }
    tierCounts.add(tier.matchCount)
  })

  const tierIdSet = new Set(config.tiers.map((tier) => tier.id))
  config.symbols.forEach((symbol, symbolIndex) => {
    const rewardTierSet = new Set<string>()
    const normalizedTriggerCount = normalizeTriggerCount(symbol.triggerCount)
    if (typeof symbol.isRepeatable !== 'boolean') {
      issues.push(`符号“${names[symbolIndex] || `#${symbolIndex + 1}`}”的重复触发配置无效。`)
    }
    if (normalizedTriggerCount !== null && (!Number.isInteger(normalizedTriggerCount) || normalizedTriggerCount < 1 || normalizedTriggerCount > config.scratchCount)) {
      issues.push(`符号“${names[symbolIndex] || `#${symbolIndex + 1}`}”的触发数量必须是 1 到 ${config.scratchCount} 之间的整数。`)
    }

    symbol.rewards.forEach((rewardEntry) => {
      if (!tierIdSet.has(rewardEntry.tierId)) {
        issues.push(`符号“${names[symbolIndex] || `#${symbolIndex + 1}`}”存在无效的档位奖励。`)
      }
      if (!Number.isFinite(rewardEntry.reward)) {
        issues.push(`符号“${names[symbolIndex] || `#${symbolIndex + 1}`}”的档位奖励必须是有效数字。`)
      }
      if (rewardTierSet.has(rewardEntry.tierId)) {
        issues.push(`符号“${names[symbolIndex] || `#${symbolIndex + 1}`}”的档位奖励重复。`)
      }
      rewardTierSet.add(rewardEntry.tierId)
    })

    if (rewardTierSet.size !== config.tiers.length) {
      issues.push(`符号“${names[symbolIndex] || `#${symbolIndex + 1}`}”需要为每个固定档位填写奖惩金额。`)
    }
  })

  if (hasCappedSymbols && config.scratchCount > symbolCaps.reduce((sum, cap) => sum + cap, 0)) {
    issues.push(`当前不可重复触发的符号数量上限之和不足以填满 ${config.scratchCount} 张卡面。`)
  }

  const stateCount = hasCappedSymbols
    ? countStatesWithSymbolCap(config.scratchCount, symbolCaps)
    : countStates(config.scratchCount, config.symbols.length)
  if (stateCount > MAX_STATE_COUNT) {
    issues.push(`当前组合需要精确遍历 ${stateCount.toLocaleString()} 种计数状态，已超出第一版计算上限。请减少卡面数量或符号数量。`)
  }

  const symbolIndexMap = new Map(config.symbols.map((symbol, index) => [symbol.id, index]))
  const tierMap = new Map(config.tiers.map((tier) => [tier.id, tier]))
  const defaultSummaries = config.symbols.flatMap((symbol) =>
    symbol.rewards.map((rewardEntry) => ({
      ruleId: `${symbol.id}:${rewardEntry.tierId}`,
      label: buildRuleLabel(
        tierMap.get(rewardEntry.tierId) ?? config.tiers[0],
        names[symbolIndexMap.get(symbol.id) ?? 0] || '未知符号',
        applyCardLevelToReward(rewardEntry.reward, config.cardLevel) * globalRewardScale,
        normalizeTriggerCount(symbol.triggerCount),
        symbol.isRepeatable,
      ),
      expectedContribution: 0,
    })),
  )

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
      manualOpenResult: null,
    }
  }

  const counts = new Array(config.symbols.length).fill(0)
  const ruleContributionMap = new Map<string, number>()
  const payoutMap = new Map<number, number>()
  const manualOpenPayoutMap = new Map<number, number>()
  let expectedGross = 0
  let maxReward = Number.NEGATIVE_INFINITY
  let manualOpenExpectedGross = 0
  let manualOpenMaxReward = Number.NEGATIVE_INFINITY

  const calculateStateReward = () => {
    let totalReward = 0
    let manualOpenReward = 0

    for (const symbol of config.symbols) {
      const symbolIndex = symbolIndexMap.get(symbol.id)
      if (symbolIndex === undefined) {
        continue
      }

      totalReward += calculateSymbolReward(symbol, counts[symbolIndex], tierMap, config.cardLevel, globalRewardScale)
      manualOpenReward += calculateBestManualOpenReward(
        symbol,
        counts[symbolIndex],
        tierMap,
        config.cardLevel,
        globalRewardScale,
      )
    }

    return { totalReward, manualOpenReward }
  }

  const evaluateState = (probability: number, totalReward: number, manualOpenReward: number) => {
    for (const symbol of config.symbols) {
      const symbolIndex = symbolIndexMap.get(symbol.id)
      if (symbolIndex === undefined) {
        continue
      }

      for (const rewardEntry of symbol.rewards) {
        const tier = tierMap.get(rewardEntry.tierId)
        if (!tier) {
          continue
        }

        const scaledReward = applyCardLevelToReward(rewardEntry.reward, config.cardLevel) * globalRewardScale
        const triggerCount = getRewardTriggerCount(symbol.triggerCount, symbol.isRepeatable, counts[symbolIndex], tier.matchCount)
        const contribution = triggerCount * scaledReward

        if (contribution === 0) {
          continue
        }

        const ruleKey = `${symbol.id}:${rewardEntry.tierId}`
        ruleContributionMap.set(
          ruleKey,
          (ruleContributionMap.get(ruleKey) ?? 0) + contribution * probability,
        )
      }
    }

    expectedGross += totalReward * probability
    payoutMap.set(totalReward, (payoutMap.get(totalReward) ?? 0) + probability)
    manualOpenExpectedGross += manualOpenReward * probability
    manualOpenPayoutMap.set(manualOpenReward, (manualOpenPayoutMap.get(manualOpenReward) ?? 0) + probability)
  }

  let currentStates = new Map<string, { counts: number[]; probability: number }>()
  currentStates.set(buildCountStateKey(counts), { counts: [...counts], probability: 1 })

  for (let drawIndex = 0; drawIndex < config.scratchCount; drawIndex += 1) {
    const nextStates = new Map<string, { counts: number[]; probability: number }>()

    for (const { counts: stateCounts, probability } of currentStates.values()) {
      if (probability <= EPSILON) {
        continue
      }

      const availableSymbolIndexes = stateCounts
        .map((count, index) => (count < symbolCaps[index] ? index : -1))
        .filter((index) => index >= 0)
      const availableProbability = availableSymbolIndexes.reduce(
        (sum, index) => sum + probabilityValues[index],
        0,
      )

      if (availableProbability <= EPSILON) {
        continue
      }

      for (const symbolIndex of availableSymbolIndexes) {
        const nextCounts = [...stateCounts]
        nextCounts[symbolIndex] += 1
        const nextProbability = probability * probabilityValues[symbolIndex] / availableProbability
        const stateKey = buildCountStateKey(nextCounts)
        const existingState = nextStates.get(stateKey)

        if (existingState) {
          existingState.probability += nextProbability
        } else {
          nextStates.set(stateKey, { counts: nextCounts, probability: nextProbability })
        }
      }
    }

    currentStates = nextStates
  }

  for (const { counts: finalCounts, probability } of currentStates.values()) {
    if (probability <= EPSILON) {
      continue
    }

    for (let index = 0; index < finalCounts.length; index += 1) {
      counts[index] = finalCounts[index]
    }

    const { totalReward, manualOpenReward } = calculateStateReward()
    maxReward = Math.max(maxReward, totalReward)
    manualOpenMaxReward = Math.max(manualOpenMaxReward, manualOpenReward)
    evaluateState(probability, totalReward, manualOpenReward)
  }

  const expectedNet = expectedGross - config.cost
  const nextManualOpenResult: ManualOpenResult = {
    expectedGross: manualOpenExpectedGross,
    expectedNet: manualOpenExpectedGross - config.cost,
    roi: config.cost === 0 ? 0 : (manualOpenExpectedGross - config.cost) / config.cost,
    maxReward: Number.isFinite(manualOpenMaxReward) ? manualOpenMaxReward : 0,
    payoutDistribution: [...manualOpenPayoutMap.entries()]
      .sort((left, right) => right[0] - left[0])
      .map(([reward, probability]) => ({ reward, probability })),
  }
  const manualOpenResult =
    nextManualOpenResult.expectedGross > expectedGross + EPSILON ||
    nextManualOpenResult.maxReward > maxReward + EPSILON
      ? nextManualOpenResult
      : null

  return {
    valid: true,
    issues: [],
    parsedProbabilities: probabilityValues,
    stateCount,
    expectedGross,
    expectedNet,
    roi: config.cost === 0 ? 0 : expectedNet / config.cost,
    maxReward: Number.isFinite(maxReward) ? maxReward : 0,
    ruleSummaries: config.symbols.flatMap((symbol) => {
      const symbolIndex = symbolIndexMap.get(symbol.id) ?? 0
      return symbol.rewards.map((rewardEntry) => {
        const tier = tierMap.get(rewardEntry.tierId) ?? config.tiers[0]
        const ruleKey = `${symbol.id}:${rewardEntry.tierId}`
        return {
          ruleId: ruleKey,
          label: buildRuleLabel(
            tier,
            names[symbolIndex] || '未知符号',
            applyCardLevelToReward(rewardEntry.reward, config.cardLevel) * globalRewardScale,
            normalizeTriggerCount(symbol.triggerCount),
            symbol.isRepeatable,
          ),
          expectedContribution: ruleContributionMap.get(ruleKey) ?? 0,
        }
      })
    }),
    payoutDistribution: [...payoutMap.entries()]
      .sort((left, right) => right[0] - left[0])
      .map(([reward, probability]) => ({ reward, probability })),
    manualOpenResult,
  }
}
import { applyCardLevelToReward, MAX_CARD_LEVEL, normalizeCardLevel } from './gameConfig'
import type { AmountUnit, CalculationDetailLevel, CalculationResult, CombinationConfig, ManualOpenResult, MatchTier, SymbolConfig, SymbolReward, SymbolRewardMode } from '../types'

const EPSILON = 1e-12
const MAX_STATE_COUNT = 250000
const SUMMARY_BRANCH_PRUNE_THRESHOLD = 1e-10
const SUMMARY_STATE_PRUNE_THRESHOLD = 1e-12
const SUMMARY_MAX_ACTIVE_STATES = 12000
const CALCULATION_CACHE_LIMIT = 200

type CalculationOptions = {
  luckLevel: number
  rewardMultiplierPercent: number
  detailLevel?: CalculationDetailLevel
}

type CappedState = {
  counts: number[]
  probability: number
  availableSymbolIndexes: number[]
  availableProbability: number
}

const calculationCache = new Map<string, CalculationResult>()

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
  Oc: 1_000_000_000_000_000_000_000_000_000,
  No: 1_000_000_000_000_000_000_000_000_000_000,
  Dc: 1_000_000_000_000_000_000_000_000_000_000_000,
  Ud: 1_000_000_000_000_000_000_000_000_000_000_000_000,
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
    { threshold: 1_000_000_000_000_000_000_000_000_000_000_000_000, suffix: 'Ud' },
    { threshold: 1_000_000_000_000_000_000_000_000_000_000_000, suffix: 'Dc' },
    { threshold: 1_000_000_000_000_000_000_000_000_000_000, suffix: 'No' },
    { threshold: 1_000_000_000_000_000_000_000_000_000, suffix: 'Oc' },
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
  rewardEntry: SymbolReward,
  displayValue: number,
  triggerCount: number | null,
  isRepeatable: boolean,
) {
  const effectiveTriggerCount = triggerCount ?? tier.matchCount
  const rewardLabel = getRewardMode(rewardEntry) === 'multiplier'
    ? `${trimTrailingZeros(displayValue.toFixed(2))}x`
    : formatCurrency(displayValue)

  if (isRepeatable) {
    return `${symbolName} 每满 ${effectiveTriggerCount} 个 -> ${rewardLabel}`
  }

  return `${symbolName} 达到 ${effectiveTriggerCount} 个至多触发一次 -> ${rewardLabel}`
}

function getRewardMode(rewardEntry: SymbolReward): SymbolRewardMode {
  return rewardEntry.rewardType === 'multiplier' ? 'multiplier' : 'amount'
}

function getScaledRewardValue(rewardEntry: SymbolReward, cardLevel: number, globalRewardScale: number) {
  if (getRewardMode(rewardEntry) === 'multiplier') {
    return rewardEntry.reward
  }

  return applyCardLevelToReward(rewardEntry.reward, normalizeCardLevel(cardLevel)) * globalRewardScale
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

function buildStateKeyStrides(maxCounts: number[]) {
  const strides = new Array<bigint>(maxCounts.length)
  let stride = 1n

  for (let index = 0; index < maxCounts.length; index += 1) {
    strides[index] = stride
    stride *= BigInt(maxCounts[index] + 1)
  }

  return strides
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

type SymbolRewardTable = {
  amountByCount: number[]
  multiplierByCount: number[]
  manualAmountByCount: number[]
  manualMultiplierByCount: number[]
  amountContributionByRewardAndCount: number[][]
  multiplierFactorByRewardAndCount: number[][]
}

export function buildCalculationCacheKey(config: CombinationConfig, options: CalculationOptions) {
  return JSON.stringify({
    config,
    luckLevel: options.luckLevel,
    rewardMultiplierPercent: options.rewardMultiplierPercent,
    detailLevel: options.detailLevel ?? 'full',
  })
}

function writeCalculationCache(cacheKey: string, result: CalculationResult) {
  calculationCache.delete(cacheKey)
  calculationCache.set(cacheKey, result)

  if (calculationCache.size <= CALCULATION_CACHE_LIMIT) {
    return
  }

  const oldestKey = calculationCache.keys().next().value
  if (oldestKey) {
    calculationCache.delete(oldestKey)
  }
}

function calculateCombinationUncached(config: CombinationConfig, options: CalculationOptions): CalculationResult {
  const detailLevel = options.detailLevel ?? 'full'
  const includeRuleSummaries = detailLevel !== 'summary'
  const includePayoutDistribution = detailLevel === 'distribution' || detailLevel === 'full'
  const includeManualOpenMetrics = true
  const includeManualOpenDistribution = detailLevel === 'full'
  const allowApproximation = detailLevel === 'summary'
  const hasMultiplierRewards = config.symbols.some((symbol) =>
    symbol.rewards.some((rewardEntry) => getRewardMode(rewardEntry) === 'multiplier'),
  )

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

  if (!Number.isInteger(config.cardLevel) || config.cardLevel < 0 || config.cardLevel > MAX_CARD_LEVEL) {
    issues.push(`卡面等级必须是 0 到 ${MAX_CARD_LEVEL} 之间的整数。`)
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
      if (getRewardMode(rewardEntry) === 'multiplier' && rewardEntry.reward < 0) {
        issues.push(`符号“${names[symbolIndex] || `#${symbolIndex + 1}`}”的倍率必须大于等于 0。`)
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
  if (stateCount > MAX_STATE_COUNT && !allowApproximation) {
    issues.push(`当前组合需要精确遍历 ${stateCount.toLocaleString()} 种计数状态，已超出第一版计算上限。请减少卡面数量或符号数量。`)
  }

  const symbolIndexMap = new Map(config.symbols.map((symbol, index) => [symbol.id, index]))
  const tierMap = new Map(config.tiers.map((tier) => [tier.id, tier]))
  const probabilityPowers = probabilityValues.map((probability) => {
    const values = new Array(config.scratchCount + 1).fill(1)
    for (let count = 1; count <= config.scratchCount; count += 1) {
      values[count] = values[count - 1] * probability
    }
    return values
  })
  const suffixProbabilitySums = new Array(config.symbols.length).fill(0)
  for (let index = config.symbols.length - 1; index >= 0; index -= 1) {
    suffixProbabilitySums[index] = probabilityValues[index] + (suffixProbabilitySums[index + 1] ?? 0)
  }
  const rewardTables: SymbolRewardTable[] = config.symbols.map((symbol) => {
    const amountContributionByRewardAndCount = includeRuleSummaries
      ? symbol.rewards.map((rewardEntry) => {
          const tier = tierMap.get(rewardEntry.tierId)
          const scaledReward = tier ? getScaledRewardValue(rewardEntry, config.cardLevel, globalRewardScale) : 0

          return Array.from({ length: config.scratchCount + 1 }, (_, count) => {
            if (!tier || getRewardMode(rewardEntry) !== 'amount') {
              return 0
            }

            return getRewardTriggerCount(symbol.triggerCount, symbol.isRepeatable, count, tier.matchCount) * scaledReward
          })
        })
      : []
    const multiplierFactorByRewardAndCount = includeRuleSummaries
      ? symbol.rewards.map((rewardEntry) => {
          const tier = tierMap.get(rewardEntry.tierId)
          const scaledReward = tier ? getScaledRewardValue(rewardEntry, config.cardLevel, globalRewardScale) : 1

          return Array.from({ length: config.scratchCount + 1 }, (_, count) => {
            if (!tier || getRewardMode(rewardEntry) !== 'multiplier') {
              return 1
            }

            const triggerTimes = getRewardTriggerCount(symbol.triggerCount, symbol.isRepeatable, count, tier.matchCount)
            return scaledReward ** triggerTimes
          })
        })
      : []
    const amountByCount = Array.from({ length: config.scratchCount + 1 }, (_, count) =>
      (amountContributionByRewardAndCount.length > 0
        ? amountContributionByRewardAndCount.reduce((sum, entries) => sum + entries[count], 0)
        : symbol.rewards.reduce((sum, rewardEntry) => {
            const tier = tierMap.get(rewardEntry.tierId)
          if (!tier || getRewardMode(rewardEntry) !== 'amount') {
              return sum
            }

          const scaledReward = getScaledRewardValue(rewardEntry, config.cardLevel, globalRewardScale)
            return sum + getRewardTriggerCount(symbol.triggerCount, symbol.isRepeatable, count, tier.matchCount) * scaledReward
          }, 0)),
    )
    const multiplierByCount = Array.from({ length: config.scratchCount + 1 }, (_, count) =>
      (multiplierFactorByRewardAndCount.length > 0
        ? multiplierFactorByRewardAndCount.reduce((product, entries) => product * entries[count], 1)
        : symbol.rewards.reduce((product, rewardEntry) => {
            const tier = tierMap.get(rewardEntry.tierId)
            if (!tier || getRewardMode(rewardEntry) !== 'multiplier') {
              return product
            }

            const scaledReward = getScaledRewardValue(rewardEntry, config.cardLevel, globalRewardScale)
            const triggerTimes = getRewardTriggerCount(symbol.triggerCount, symbol.isRepeatable, count, tier.matchCount)
            return product * (scaledReward ** triggerTimes)
          }, 1)),
    )
    const manualAmountByCount = hasMultiplierRewards
      ? [...amountByCount]
      : new Array(config.scratchCount + 1).fill(0)
    const manualMultiplierByCount = hasMultiplierRewards
      ? [...multiplierByCount]
      : new Array(config.scratchCount + 1).fill(1)

    if (includeManualOpenMetrics && !hasMultiplierRewards) {
      let bestReward = Number.NEGATIVE_INFINITY
      for (let count = 0; count <= config.scratchCount; count += 1) {
        bestReward = Math.max(bestReward, amountByCount[count])
        manualAmountByCount[count] = Number.isFinite(bestReward) ? bestReward : 0
      }
    }

    return {
      amountByCount,
      multiplierByCount,
      manualAmountByCount,
      manualMultiplierByCount,
      amountContributionByRewardAndCount,
      multiplierFactorByRewardAndCount,
    }
  })
  const defaultSummaries = includeRuleSummaries
    ? config.symbols.flatMap((symbol) =>
        symbol.rewards.map((rewardEntry) => ({
          ruleId: `${symbol.id}:${rewardEntry.tierId}`,
          label: buildRuleLabel(
            tierMap.get(rewardEntry.tierId) ?? config.tiers[0],
            names[symbolIndexMap.get(symbol.id) ?? 0] || '未知符号',
            rewardEntry,
            getScaledRewardValue(rewardEntry, config.cardLevel, globalRewardScale),
            normalizeTriggerCount(symbol.triggerCount),
            symbol.isRepeatable,
          ),
          expectedContribution: 0,
        })),
      )
    : []

  if (issues.length > 0) {
    return {
      detailLevel,
      isApproximate: false,
      prunedProbabilityMass: 0,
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
  const ruleContributionMap = includeRuleSummaries ? new Map<string, number>() : null
  const payoutMap = includePayoutDistribution ? new Map<number, number>() : null
  const manualOpenPayoutMap = includeManualOpenDistribution ? new Map<number, number>() : null
  let expectedGross = 0
  let maxReward = Number.NEGATIVE_INFINITY
  let manualOpenExpectedGross = 0
  let manualOpenMaxReward = Number.NEGATIVE_INFINITY
  let prunedProbabilityMass = 0

  const calculateStateReward = () => {
    let totalAmount = 0
    let totalMultiplier = 1
    let manualOpenAmount = 0
    let manualOpenMultiplier = 1

    for (let symbolIndex = 0; symbolIndex < config.symbols.length; symbolIndex += 1) {
      totalAmount += rewardTables[symbolIndex].amountByCount[counts[symbolIndex]]
      totalMultiplier *= rewardTables[symbolIndex].multiplierByCount[counts[symbolIndex]]
      if (includeManualOpenMetrics) {
        manualOpenAmount += rewardTables[symbolIndex].manualAmountByCount[counts[symbolIndex]]
        manualOpenMultiplier *= rewardTables[symbolIndex].manualMultiplierByCount[counts[symbolIndex]]
      }
    }

    return {
      totalAmount,
      totalMultiplier,
      totalReward: totalAmount * totalMultiplier,
      manualOpenReward: manualOpenAmount * manualOpenMultiplier,
    }
  }

  const evaluateState = (probability: number, totalAmount: number, totalReward: number, manualOpenReward: number) => {
    if (includeRuleSummaries) {
      const multiplierEntries = config.symbols.flatMap((symbol, symbolIndex) =>
        symbol.rewards
          .map((rewardEntry, rewardIndex) => ({
            rewardEntry,
            ruleKey: `${symbol.id}:${rewardEntry.tierId}`,
            factorContribution: rewardTables[symbolIndex].multiplierFactorByRewardAndCount[rewardIndex]?.[counts[symbolIndex]] ?? 1,
          }))
          .filter(({ rewardEntry, factorContribution }) => getRewardMode(rewardEntry) === 'multiplier' && Math.abs(factorContribution - 1) > EPSILON),
      )
      const uplift = totalReward - totalAmount
      const multiplierWeightTotal = multiplierEntries.reduce(
        (sum, entry) => sum + Math.abs(Math.log(Math.max(entry.factorContribution, EPSILON))),
        0,
      )

      for (let symbolIndex = 0; symbolIndex < config.symbols.length; symbolIndex += 1) {
        const symbol = config.symbols[symbolIndex]
        for (let rewardIndex = 0; rewardIndex < symbol.rewards.length; rewardIndex += 1) {
          const rewardEntry = symbol.rewards[rewardIndex]
          const ruleKey = `${symbol.id}:${rewardEntry.tierId}`

          if (getRewardMode(rewardEntry) === 'amount') {
            const contribution = rewardTables[symbolIndex].amountContributionByRewardAndCount[rewardIndex][counts[symbolIndex]]
            if (contribution === 0) {
              continue
            }

            ruleContributionMap!.set(
              ruleKey,
              (ruleContributionMap!.get(ruleKey) ?? 0) + contribution * probability,
            )
            continue
          }

          const factorContribution = rewardTables[symbolIndex].multiplierFactorByRewardAndCount[rewardIndex][counts[symbolIndex]]
          if (Math.abs(factorContribution - 1) <= EPSILON || Math.abs(uplift) <= EPSILON) {
            continue
          }

          const weight = Math.abs(Math.log(Math.max(factorContribution, EPSILON)))
          const contribution = multiplierWeightTotal > EPSILON
            ? uplift * (weight / multiplierWeightTotal)
            : uplift / multiplierEntries.length

          ruleContributionMap!.set(ruleKey, (ruleContributionMap!.get(ruleKey) ?? 0) + contribution * probability)
        }
      }
    }

    expectedGross += totalReward * probability
    if (includePayoutDistribution) {
      payoutMap!.set(totalReward, (payoutMap!.get(totalReward) ?? 0) + probability)
    }
    if (includeManualOpenMetrics) {
      manualOpenExpectedGross += manualOpenReward * probability
    }
    if (includeManualOpenDistribution) {
      manualOpenPayoutMap!.set(manualOpenReward, (manualOpenPayoutMap!.get(manualOpenReward) ?? 0) + probability)
    }
  }

  if (!hasCappedSymbols) {
    const visitRepeatableState = (symbolIndex: number, remaining: number, probability: number) => {
      if (allowApproximation) {
        const remainingProbabilityMass = probability * (suffixProbabilitySums[symbolIndex] ** remaining)
        if (remainingProbabilityMass <= SUMMARY_BRANCH_PRUNE_THRESHOLD) {
          prunedProbabilityMass += remainingProbabilityMass
          return
        }
      }

      if (symbolIndex === config.symbols.length - 1) {
        counts[symbolIndex] = remaining
        const leafProbability = probability * probabilityPowers[symbolIndex][remaining]
        if (leafProbability <= EPSILON) {
          return
        }

        const { totalAmount, totalReward, manualOpenReward } = calculateStateReward()
        maxReward = Math.max(maxReward, totalReward)
        manualOpenMaxReward = Math.max(manualOpenMaxReward, manualOpenReward)
        evaluateState(leafProbability, totalAmount, totalReward, manualOpenReward)
        return
      }

      for (let count = 0; count <= remaining; count += 1) {
        counts[symbolIndex] = count
        const nextProbability = probability * binomialCoefficient(remaining, count) * probabilityPowers[symbolIndex][count]
        if (nextProbability <= EPSILON) {
          continue
        }

        visitRepeatableState(symbolIndex + 1, remaining - count, nextProbability)
      }
    }

    visitRepeatableState(0, config.scratchCount, 1)
  } else {
    const stateKeyStrides = buildStateKeyStrides(symbolCaps)
    const initialAvailableSymbolIndexes = probabilityValues.map((_, index) => index)
    const initialAvailableProbability = probabilityValues.reduce((sum, probability) => sum + probability, 0)
    let currentStates = new Map<bigint, CappedState>()
    currentStates.set(0n, {
      counts: [...counts],
      probability: 1,
      availableSymbolIndexes: initialAvailableSymbolIndexes,
      availableProbability: initialAvailableProbability,
    })

    for (let drawIndex = 0; drawIndex < config.scratchCount; drawIndex += 1) {
      let nextStates = new Map<bigint, CappedState>()

      for (const [stateKey, state] of currentStates.entries()) {
        if (state.probability <= EPSILON || state.availableProbability <= EPSILON) {
          continue
        }

        for (const symbolIndex of state.availableSymbolIndexes) {
          const nextCounts = [...state.counts]
          nextCounts[symbolIndex] += 1
          const nextProbability = state.probability * probabilityValues[symbolIndex] / state.availableProbability
          const nextStateKey = stateKey + stateKeyStrides[symbolIndex]
          const existingState = nextStates.get(nextStateKey)

          if (existingState) {
            existingState.probability += nextProbability
            continue
          }

          const reachedCap = nextCounts[symbolIndex] >= symbolCaps[symbolIndex]
          nextStates.set(nextStateKey, {
            counts: nextCounts,
            probability: nextProbability,
            availableSymbolIndexes: reachedCap
              ? state.availableSymbolIndexes.filter((index) => index !== symbolIndex)
              : state.availableSymbolIndexes,
            availableProbability: reachedCap
              ? state.availableProbability - probabilityValues[symbolIndex]
              : state.availableProbability,
          })
        }
      }

      if (allowApproximation && nextStates.size > 0) {
        const survivingStates = [...nextStates.entries()]
          .filter(([, state]) => {
            if (state.probability > SUMMARY_STATE_PRUNE_THRESHOLD) {
              return true
            }

            prunedProbabilityMass += state.probability
            return false
          })

        if (survivingStates.length > SUMMARY_MAX_ACTIVE_STATES) {
          survivingStates.sort((left, right) => right[1].probability - left[1].probability)
          const keptStates = survivingStates.slice(0, SUMMARY_MAX_ACTIVE_STATES)
          const droppedStates = survivingStates.slice(SUMMARY_MAX_ACTIVE_STATES)
          for (const [, state] of droppedStates) {
            prunedProbabilityMass += state.probability
          }

          nextStates = new Map(keptStates)
        } else {
          nextStates = new Map(survivingStates)
        }
      }

      currentStates = nextStates
    }

    for (const state of currentStates.values()) {
      if (state.probability <= EPSILON) {
        continue
      }

      for (let index = 0; index < state.counts.length; index += 1) {
        counts[index] = state.counts[index]
      }

      const { totalAmount, totalReward, manualOpenReward } = calculateStateReward()
      maxReward = Math.max(maxReward, totalReward)
      manualOpenMaxReward = Math.max(manualOpenMaxReward, manualOpenReward)
      evaluateState(state.probability, totalAmount, totalReward, manualOpenReward)
    }
  }

  const expectedNet = expectedGross - config.cost
  const nextManualOpenResult: ManualOpenResult | null = includeManualOpenMetrics
    ? {
        expectedGross: manualOpenExpectedGross,
        expectedNet: manualOpenExpectedGross - config.cost,
        roi: config.cost === 0 ? 0 : (manualOpenExpectedGross - config.cost) / config.cost,
        maxReward: Number.isFinite(manualOpenMaxReward) ? manualOpenMaxReward : 0,
        payoutDistribution: includeManualOpenDistribution
          ? [...manualOpenPayoutMap!.entries()]
              .sort((left, right) => right[0] - left[0])
              .map(([reward, probability]) => ({ reward, probability }))
          : [],
      }
    : null
  const manualOpenResult =
    nextManualOpenResult &&
    (nextManualOpenResult.expectedGross > expectedGross + EPSILON ||
      nextManualOpenResult.maxReward > maxReward + EPSILON)
      ? nextManualOpenResult
      : null

  return {
    detailLevel,
    isApproximate: prunedProbabilityMass > EPSILON,
    prunedProbabilityMass,
    valid: true,
    issues: [],
    parsedProbabilities: probabilityValues,
    stateCount,
    expectedGross,
    expectedNet,
    roi: config.cost === 0 ? 0 : expectedNet / config.cost,
    maxReward: Number.isFinite(maxReward) ? maxReward : 0,
    ruleSummaries: includeRuleSummaries
      ? config.symbols.flatMap((symbol) => {
          const symbolIndex = symbolIndexMap.get(symbol.id) ?? 0
          return symbol.rewards.map((rewardEntry) => {
            const tier = tierMap.get(rewardEntry.tierId) ?? config.tiers[0]
            const ruleKey = `${symbol.id}:${rewardEntry.tierId}`
            return {
              ruleId: ruleKey,
              label: buildRuleLabel(
                tier,
                names[symbolIndex] || '未知符号',
                rewardEntry,
                getScaledRewardValue(rewardEntry, config.cardLevel, globalRewardScale),
                normalizeTriggerCount(symbol.triggerCount),
                symbol.isRepeatable,
              ),
              expectedContribution: ruleContributionMap!.get(ruleKey) ?? 0,
            }
          })
        })
      : [],
    payoutDistribution: includePayoutDistribution
      ? [...payoutMap!.entries()]
          .sort((left, right) => right[0] - left[0])
          .map(([reward, probability]) => ({ reward, probability }))
      : [],
    manualOpenResult,
  }
}

export function calculateCombination(config: CombinationConfig, options: CalculationOptions): CalculationResult {
  const cacheKey = buildCalculationCacheKey(config, options)
  const cached = calculationCache.get(cacheKey)
  if (cached) {
    calculationCache.delete(cacheKey)
    calculationCache.set(cacheKey, cached)
    return cached
  }

  const result = calculateCombinationUncached(config, options)
  writeCalculationCache(cacheKey, result)
  return result
}

export function calculateCombinationCached(config: CombinationConfig, options: CalculationOptions) {
  return calculateCombination(config, options)
}
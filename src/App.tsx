import { startTransition, useEffect, useId, useMemo, useRef, useState } from 'react'
import './App.css'
import {
  DEFAULT_CARD_LEVEL,
  DEFAULT_LUCK_LEVEL,
  DEFAULT_LUCK_LEVELS,
  MAX_CARD_LEVEL,
  getCardLevelLabel,
  getCardLevelMultiplier,
  getLuckLevelLabel,
  normalizeCardLevel,
} from './lib/gameConfig'
import { buildCalculationCacheKey, calculateCombinationCached, formatCompactCurrency, formatCurrency, formatCurrencyByUnit, formatPercent } from './lib/scratcher'
import { compareDecimalValues, convertStoredValueToUnitInput, convertUnitInputToStoredValue, decimalToApproxNumber, normalizeStoredDecimal } from './lib/money'
import {
  exportCombinations,
  importCombinations,
  loadDefaultTemplate,
  loadStoredCombinations,
  loadStoredGroups,
  loadStoredSettings,
  saveStoredCombinations,
  saveStoredGroups,
  saveStoredSettings,
} from './lib/storage'
import type { AmountUnit, AppSettings, CalculationDetailLevel, CalculationResult, CombinationConfig, CombinationGroup, LuckProbabilityMap, MatchTier, SymbolConfig, SymbolReward, SymbolRewardMode } from './types'

function createId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
}

function createGroup(name: string, baseUnit: AmountUnit = 'base'): CombinationGroup {
  return {
    id: createId('group'),
    name,
    baseUnit,
  }
}

function getAmountUnitLabel(unit: AmountUnit) {
  switch (unit) {
    case 'K':
      return '千'
    case 'M':
      return '百万'
    case 'B':
      return '十亿'
    case 'T':
      return '万亿'
    case 'Qa':
      return '千万亿'
    case 'Qi':
      return '百京'
    case 'Sx':
      return '十垓'
    case 'Sp':
      return '秭'
    case 'Oc':
      return '穰'
    case 'No':
      return '沟'
    case 'Dc':
      return '涧'
    case 'Ud':
      return '正'
    default:
      return '基础值'
  }
}

function formatMultiplierFactor(percent: number) {
  return Number(((100 + percent) / 100).toFixed(2)).toString()
}

function ChevronIcon({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false" className="chevron-icon">
      <path
        d={direction === 'left' ? 'M12.5 4.5 7 10l5.5 5.5' : 'M7.5 4.5 13 10l-5.5 5.5'}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function AddCombinationIcon() {
  return (
    <svg viewBox="0 0 72 72" aria-hidden="true" focusable="false" className="add-card-icon">
      <circle cx="36" cy="36" r="24" className="add-card-icon-ring" />
      <path d="M36 25v22M25 36h22" className="add-card-icon-plus" />
    </svg>
  )
}

function createTier(matchCount: number): MatchTier {
  return { id: createId('tier'), matchCount }
}

function createProbabilityMap(luckLevels: number[], defaultInput: string, overrides: Partial<Record<number, string>> = {}) {
  return Object.fromEntries(luckLevels.map((level) => [String(level), overrides[level] ?? defaultInput]))
}

function createSymbol(
  name: string,
  probabilityByLuck: Record<string, string>,
  tiers: MatchTier[],
  rewards?: Array<number | string>,
  triggerCount: number | null = null,
  isRepeatable = false,
): SymbolConfig {
  return {
    id: createId('symbol'),
    name,
    triggerCount,
    isRepeatable,
    probabilityByLuck,
    rewards: tiers.map((tier, index) => ({
      tierId: tier.id,
      rewardType: 'amount',
      reward: normalizeStoredDecimal(rewards?.[index] ?? 0),
    })),
  }
}

function createExamples(luckLevels = DEFAULT_LUCK_LEVELS): CombinationConfig[] {
  const defaultGroup = createGroup('分组 1')
  const baseTiers = [createTier(1), createTier(2), createTier(3)]
  const teamTiers = [createTier(2), createTier(3)]

  const apple = createSymbol('苹果', createProbabilityMap(luckLevels, '38', { 0: '34', 1: '36', 3: '40', 4: '42' }), baseTiers, [2, 8, 40])
  const star = createSymbol('星星', createProbabilityMap(luckLevels, '34', { 0: '36', 1: '35', 3: '33', 4: '32' }), baseTiers, [-1, 12, 55])
  const bell = createSymbol('铃铛', createProbabilityMap(luckLevels, '28', { 0: '30', 1: '29', 3: '27', 4: '26' }), baseTiers, [0, 16, 60])

  const coin = createSymbol('金币', createProbabilityMap(luckLevels, '42.2', { 0: '39', 1: '40.6', 3: '43.8', 4: '45.4' }), teamTiers, [6, 18])
  const clover = createSymbol('四叶草', createProbabilityMap(luckLevels, '32.8', { 0: '35', 1: '33.9', 3: '31.7', 4: '30.6' }), teamTiers, [9, 28])
  const crown = createSymbol('皇冠', createProbabilityMap(luckLevels, '25', { 0: '26', 1: '25.5', 3: '24.5', 4: '24' }), teamTiers, [-4, 66])

  return [
    {
      id: createId('combo'),
      groupId: defaultGroup.id,
      name: '三格基础卡',
      enabled: true,
      cost: '8',
      scratchCount: 3,
      cardLevel: 0,
      tiers: baseTiers,
      symbols: [apple, star, bell],
    },
    {
      id: createId('combo'),
      groupId: defaultGroup.id,
      name: '六格组队卡',
      enabled: true,
      cost: '20',
      scratchCount: 6,
      cardLevel: 1,
      tiers: teamTiers,
      symbols: [coin, clover, crown],
    },
  ]
}

function createExampleSeed(luckLevels = DEFAULT_LUCK_LEVELS) {
  const groups = [createGroup('分组 1')]
  const combinations = createExamples(luckLevels).map((combination) => ({
    ...combination,
    groupId: groups[0].id,
  }))
  return { groups, combinations }
}

function createBlankCombination(luckLevels: number[], groupId: string): CombinationConfig {
  const tiers = [createTier(2)]
  const apple = createSymbol('苹果', createProbabilityMap(luckLevels, '40'), tiers, [10])
  const star = createSymbol('星星', createProbabilityMap(luckLevels, '35'), tiers, [6])
  const diamond = createSymbol('钻石', createProbabilityMap(luckLevels, '25'), tiers, [-3])

  return {
    id: createId('combo'),
    groupId,
    name: '新组合',
    enabled: true,
    cost: '10',
    scratchCount: 4,
    cardLevel: DEFAULT_CARD_LEVEL,
    tiers,
    symbols: [apple, star, diamond],
  }
}

function createDefaultRewardEntries(tiers: MatchTier[]) {
  return tiers.map((tier) => ({ tierId: tier.id, rewardType: 'amount' as const, reward: '0' }))
}

function getRewardMode(rewardEntry: SymbolReward | undefined): SymbolRewardMode {
  return rewardEntry?.rewardType === 'multiplier' ? 'multiplier' : 'amount'
}

function formatRewardInputValue(rewardEntry: SymbolReward | undefined, unit: AmountUnit) {
  if (!rewardEntry) {
    return '0'
  }

  if (getRewardMode(rewardEntry) === 'multiplier') {
    return `${rewardEntry.reward}x`
  }

  return convertStoredValueToUnitInput(rewardEntry.reward, unit)
}

function parseRewardDraftInput(rawValue: string, unit: AmountUnit) {
  const normalizedValue = rawValue.trim()
  if (!normalizedValue || isTransientNumberInput(normalizedValue)) {
    return null
  }

  const isMultiplier = /(?:x|X|倍)$/.test(normalizedValue)
  const numericPortion = isMultiplier ? normalizedValue.replace(/(?:x|X|倍)$/u, '').trim() : normalizedValue
  const parsedValue = normalizeStoredDecimal(numericPortion, '')
  if (!parsedValue) {
    return null
  }

  return isMultiplier
    ? { rewardType: 'multiplier' as const, reward: parsedValue }
    : (() => {
        const storedValue = convertUnitInputToStoredValue(parsedValue, unit)
        return storedValue ? { rewardType: 'amount' as const, reward: storedValue } : null
      })()
}

function syncProbabilityMapToLuckLevels(probabilityByLuck: LuckProbabilityMap, luckLevels: number[]) {
  const fallback = Object.values(probabilityByLuck).find((value) => value.trim()) ?? '0'

  return Object.fromEntries(
    luckLevels.map((level, index) => {
      const currentValue = probabilityByLuck[String(level)]
      const previousLevel = luckLevels[Math.max(index - 1, 0)]
      return [String(level), currentValue ?? probabilityByLuck[String(previousLevel)] ?? fallback]
    }),
  )
}

function syncCombinationsToLuckLevels(combinations: CombinationConfig[], luckLevels: number[]) {
  return combinations.map((combination) => ({
    ...combination,
    symbols: combination.symbols.map((symbol) => ({
      ...symbol,
      probabilityByLuck: syncProbabilityMapToLuckLevels(symbol.probabilityByLuck, luckLevels),
    })),
  }))
}

function shiftProbabilityMap(probabilityByLuck: LuckProbabilityMap, delta: number) {
  return Object.fromEntries(
    Object.entries(probabilityByLuck).map(([level, value]) => [String(Number(level) + delta), value]),
  )
}

function migrateLuckLevelsToZeroBase(combinations: CombinationConfig[], settings: AppSettings) {
  const minimumLuckLevel = settings.luckLevels[0]

  if (minimumLuckLevel !== 1) {
    return { combinations, settings }
  }

  const nextLuckLevels = settings.luckLevels.map((level) => level - 1)
  const nextCombinations = combinations.map((combination) => ({
    ...combination,
    symbols: combination.symbols.map((symbol) => ({
      ...symbol,
      probabilityByLuck: shiftProbabilityMap(symbol.probabilityByLuck, -1),
    })),
  }))

  return {
    combinations: nextCombinations,
    settings: {
      ...settings,
      luckLevels: nextLuckLevels,
      luckLevel: Math.max(0, settings.luckLevel - 1),
    },
  }
}

function shiftLuckLevel(luckLevels: number[], currentLevel: number, delta: -1 | 1) {
  const currentIndex = Math.max(0, luckLevels.indexOf(currentLevel))
  const nextIndex = Math.min(luckLevels.length - 1, Math.max(0, currentIndex + delta))
  return luckLevels[nextIndex]
}

function buildSymbolRowTemplate(tierCount: number) {
  return `1.1fr minmax(120px, 0.9fr) minmax(150px, 0.85fr) minmax(110px, 0.65fr) repeat(${tierCount}, minmax(110px, 0.8fr)) auto`
}

type ComboBadge = {
  label: string
  tone: 'neutral' | 'good' | 'warn' | 'bad'
}

type PositiveLuckInfo = {
  firstPositiveLevel: number | null
}

type CombinationModalState = {
  mode: 'create' | 'edit'
  draft: CombinationConfig
  combinationId?: string
}

type DraftInputMap = Record<string, string>

type CombinationDraftCache = {
  mode: 'create' | 'edit'
  draft: CombinationConfig
  combinationId?: string
  editingLuckLevel: number
  draftInputValues: DraftInputMap
  savedAt: number
}

const COMBINATION_DRAFT_CACHE_KEY = 'scritchy:combination-draft-cache'
const COMBINATION_DRAFT_CACHE_TTL = 1000 * 60 * 10
const MIN_VISIBLE_DISTRIBUTION_PROBABILITY = 0.0001
const AUTO_FULL_RESULT_STATE_COUNT_THRESHOLD = 50000

type CalculationWorkerRequest = {
  requestId: number
  cacheKey: string
  config: CombinationConfig
  options: {
    luckLevel: number
    rewardMultiplierPercent: number
    detailLevel: CalculationDetailLevel
  }
}

type CalculationWorkerResponse = {
  requestId: number
  cacheKey: string
  result: CalculationResult
}

function copyCombinationForEditing(combination: CombinationConfig): CombinationConfig {
  return normalizeCombinationTriggerRules({
    ...combination,
    tiers: combination.tiers.map((tier) => ({ ...tier })),
    symbols: combination.symbols.map((symbol) => ({
      ...normalizeSymbolTriggerRules(symbol),
      probabilityByLuck: { ...symbol.probabilityByLuck },
      rewards: symbol.rewards.map((reward) => ({ ...reward })),
    })),
  })
}

function isTransientNumberInput(value: string) {
  return value === '' || value === '-' || value === '.' || value === '-.'
}

function preventWheelValueChange(event: React.WheelEvent<HTMLInputElement>) {
  if (document.activeElement === event.currentTarget) {
    event.currentTarget.blur()
  }
}

function parseAmountInputValue(value: string | number) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? normalizeStoredDecimal(value, '') : null
  }

  if (isTransientNumberInput(value)) {
    return null
  }

  return normalizeStoredDecimal(value, '') || null
}

function formatAmountInputHintByUnit(value: string | number, unit: AmountUnit) {
  const parsedValue = parseAmountInputValue(value)
  if (parsedValue === null) {
    return `当前分组按 ${getAmountUnitLabel(unit)} 输入`
  }

  const absoluteValue = convertUnitInputToStoredValue(parsedValue, unit)
  return absoluteValue ? formatCurrencyByUnit(absoluteValue, unit) : `当前分组按 ${getAmountUnitLabel(unit)} 输入`
}

function formatCompactAmountInputHint(value: string | number, unit: AmountUnit) {
  const parsedValue = parseAmountInputValue(value)
  if (parsedValue === null) {
    return ''
  }

  const absoluteValue = convertUnitInputToStoredValue(parsedValue, unit)
  return absoluteValue ? formatCompactCurrency(absoluteValue) : ''
}

function formatRewardInputHint(value: string | number, unit: AmountUnit) {
  if (typeof value === 'string' && /(?:x|X|倍)$/.test(value.trim())) {
    const parsedReward = parseRewardDraftInput(value, unit)
    return parsedReward ? `倍率 ${parsedReward.reward}x` : ''
  }

  return formatCompactAmountInputHint(value, unit)
}

function getDefaultTriggerCountLabel(tiers: MatchTier[]) {
  return tiers.map((tier) => String(tier.matchCount)).join('/')
}
function normalizeSymbolTriggerRules(symbol: SymbolConfig): SymbolConfig {
  return {
    ...symbol,
    triggerCount: typeof symbol.triggerCount === 'number' ? symbol.triggerCount : null,
    isRepeatable: typeof symbol.isRepeatable === 'boolean' ? symbol.isRepeatable : false,
  }
}
function normalizeCombinationTriggerRules(combination: CombinationConfig): CombinationConfig {
  return {
    ...combination,
    symbols: combination.symbols.map((symbol) => normalizeSymbolTriggerRules(symbol)),
  }
}

function areCombinationConfigsEqual(left: CombinationConfig, right: CombinationConfig) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function loadCombinationDraftCache() {
  try {
    const raw = window.sessionStorage.getItem(COMBINATION_DRAFT_CACHE_KEY)
    if (!raw) {
      return null
    }

    const parsed = JSON.parse(raw) as Partial<CombinationDraftCache>
    if (
      !parsed ||
      (parsed.mode !== 'create' && parsed.mode !== 'edit') ||
      !parsed.draft ||
      typeof parsed.editingLuckLevel !== 'number' ||
      typeof parsed.savedAt !== 'number'
    ) {
      window.sessionStorage.removeItem(COMBINATION_DRAFT_CACHE_KEY)
      return null
    }

    if (Date.now() - parsed.savedAt > COMBINATION_DRAFT_CACHE_TTL) {
      window.sessionStorage.removeItem(COMBINATION_DRAFT_CACHE_KEY)
      return null
    }

    return {
      mode: parsed.mode,
      draft: normalizeCombinationTriggerRules(parsed.draft),
      combinationId: parsed.combinationId,
      editingLuckLevel: parsed.editingLuckLevel,
      draftInputValues:
        parsed.draftInputValues && typeof parsed.draftInputValues === 'object'
          ? parsed.draftInputValues
          : {},
      savedAt: parsed.savedAt,
    } satisfies CombinationDraftCache
  } catch {
    window.sessionStorage.removeItem(COMBINATION_DRAFT_CACHE_KEY)
    return null
  }
}

function saveCombinationDraftCache(cache: CombinationDraftCache) {
  try {
    window.sessionStorage.setItem(COMBINATION_DRAFT_CACHE_KEY, JSON.stringify(cache))
  } catch {
    // 忽略会话缓存写入失败，避免影响主流程。
  }
}

function clearCombinationDraftCache() {
  try {
    window.sessionStorage.removeItem(COMBINATION_DRAFT_CACHE_KEY)
  } catch {
    // 忽略会话缓存清理失败，避免影响主流程。
  }
}

function getCombinationBadges(combination: CombinationConfig, result: CalculationResult): ComboBadge[] {
  const badges: ComboBadge[] = []

  if (!combination.enabled) {
    badges.push({ label: '已停用', tone: 'neutral' })
  }

  if (!result.valid) {
    badges.push({ label: '待校验', tone: 'warn' })
    return badges
  }

  const hasPenalty = combination.symbols.some((symbol) =>
    symbol.rewards.some((rewardEntry) =>
      getRewardMode(rewardEntry) === 'amount'
        ? compareDecimalValues(rewardEntry.reward, '0') < 0
        : compareDecimalValues(rewardEntry.reward, '1') < 0,
    ),
  )
  if (result.detailLevel === 'summary') {
    if (result.isApproximate) {
      badges.push({ label: '快速估算', tone: 'neutral' })
    }

    badges.push({
      label: result.expectedNet >= 0 ? '正期望' : '负期望',
      tone: result.expectedNet >= 0 ? 'good' : 'bad',
    })

    if (result.roi >= 0.5) {
      badges.push({ label: '高回报', tone: 'good' })
    } else if (result.roi < 0) {
      badges.push({ label: '低回报', tone: 'warn' })
    }

    if (hasPenalty) {
      badges.push({ label: '含扣钱项', tone: 'warn' })
    }

    return badges
  }

  const costValue = decimalToApproxNumber(combination.cost)
  const netPayoutDistribution = result.payoutDistribution.map((bucket) => ({
    net: bucket.reward - costValue,
    probability: bucket.probability,
  }))
  const lossProbability = netPayoutDistribution
    .filter((bucket) => bucket.net < 0)
    .reduce((sum, bucket) => sum + bucket.probability, 0)
  const extraLossProbability = netPayoutDistribution
    .filter((bucket) => bucket.net < -costValue)
    .reduce((sum, bucket) => sum + bucket.probability, 0)
  const profitProbability = netPayoutDistribution
    .filter((bucket) => bucket.net > 0)
    .reduce((sum, bucket) => sum + bucket.probability, 0)
  const solidProfitThreshold = costValue > 0 ? costValue * 0.5 : 1
  const solidProfitProbability = netPayoutDistribution
    .filter((bucket) => bucket.net >= solidProfitThreshold)
    .reduce((sum, bucket) => sum + bucket.probability, 0)
  const worstNet = netPayoutDistribution.reduce((currentWorst, bucket) => Math.min(currentWorst, bucket.net), 0)
  const worstLossRatio = costValue > 0 ? Math.abs(Math.min(worstNet, 0)) / costValue : Math.abs(Math.min(worstNet, 0))
  const profitBufferRatio = costValue > 0 ? result.expectedNet / costValue : result.expectedNet

  let riskScore = 0

  if (result.expectedNet < 0) {
    riskScore += 4
  } else if (profitBufferRatio < 0.15) {
    riskScore += 1
  }

  if (lossProbability >= 0.65) {
    riskScore += 4
  } else if (lossProbability >= 0.4) {
    riskScore += 3
  } else if (lossProbability >= 0.22) {
    riskScore += 2
  } else if (lossProbability >= 0.1) {
    riskScore += 1
  }

  if (extraLossProbability >= 0.2) {
    riskScore += 3
  } else if (extraLossProbability >= 0.08) {
    riskScore += 2
  } else if (extraLossProbability >= 0.03) {
    riskScore += 1
  }

  if (worstLossRatio >= 2.5) {
    riskScore += 2
  } else if (worstLossRatio >= 1.5) {
    riskScore += 1
  }

  if (profitProbability >= 0.75) {
    riskScore -= 2
  } else if (profitProbability >= 0.55) {
    riskScore -= 1
  }

  if (solidProfitProbability >= 0.35) {
    riskScore -= 1
  }

  if (profitBufferRatio >= 1.5) {
    riskScore -= 2
  } else if (profitBufferRatio >= 0.5) {
    riskScore -= 1
  }

  riskScore = Math.max(0, riskScore)

  let riskLabel = '低风险'
  let riskTone: ComboBadge['tone'] = 'good'

  const isHighRisk =
    result.expectedNet < 0 ||
    lossProbability >= 0.65 ||
    (lossProbability >= 0.4 && extraLossProbability >= 0.08) ||
    riskScore >= 6

  const isMediumRisk =
    !isHighRisk &&
    (lossProbability >= 0.22 || extraLossProbability >= 0.03 || worstLossRatio >= 1.5 || riskScore >= 3)

  if (isHighRisk) {
    riskLabel = '高风险'
    riskTone = 'bad'
  } else if (isMediumRisk) {
    riskLabel = '中风险'
    riskTone = 'warn'
  }

  badges.push({ label: riskLabel, tone: riskTone })
  badges.push({
    label: result.expectedNet >= 0 ? '正期望' : '负期望',
    tone: result.expectedNet >= 0 ? 'good' : 'bad',
  })

  if (result.manualOpenResult && result.manualOpenResult.expectedNet >= 0) {
    badges.push({ label: '建议手开', tone: 'good' })
  }

  if (hasPenalty) {
    badges.push({ label: '含扣钱项', tone: 'warn' })
  }

  return badges
}

function App() {
  const fileInputId = useId()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const shouldCloseModalFromBackdropRef = useRef(false)
  const modalInitialDraftRef = useRef<CombinationConfig | null>(null)
  const defaultSeed = createExampleSeed()
  const [notice, setNotice] = useState('')
  const [groups, setGroups] = useState<CombinationGroup[]>(defaultSeed.groups)
  const [combinations, setCombinations] = useState<CombinationConfig[]>(defaultSeed.combinations)
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<string[]>([])
  const [settings, setSettings] = useState<AppSettings>({
    luckLevel: DEFAULT_LUCK_LEVEL,
    luckLevels: [...DEFAULT_LUCK_LEVELS],
    rewardMultiplierPercent: 0,
  })
  const [editingLuckLevel, setEditingLuckLevel] = useState<number>(DEFAULT_LUCK_LEVEL)
  const [combinationModal, setCombinationModal] = useState<CombinationModalState | null>(null)
  const [draftInputValues, setDraftInputValues] = useState<DraftInputMap>({})
  const [draftCalculationMode, setDraftCalculationMode] = useState<'auto' | CalculationDetailLevel>('auto')
  const [draftAsyncResult, setDraftAsyncResult] = useState<CalculationResult | null>(null)
  const [isDraftAsyncCalculating, setIsDraftAsyncCalculating] = useState(false)
  const [hasHydrated, setHasHydrated] = useState(false)
  const calculationWorkerRef = useRef<Worker | null>(null)
  const detailRequestIdRef = useRef(0)
  const detailResultCacheRef = useRef(new Map<string, CalculationResult>())

  useEffect(() => {
    let disposed = false

    const hydrate = async () => {
      const [storedGroups, storedCombinations, storedSettings] = await Promise.all([
        loadStoredGroups(),
        loadStoredCombinations(),
        loadStoredSettings(),
      ])

      if (disposed) {
        return
      }

      const isFirstLaunch = !storedCombinations
      const defaultTemplate = isFirstLaunch ? await loadDefaultTemplate() : null

      const effectiveSettings = defaultTemplate?.luckLevels
        ? { ...storedSettings, luckLevels: defaultTemplate.luckLevels, luckLevel: Math.min(storedSettings.luckLevel, defaultTemplate.luckLevels.length - 1) }
        : storedSettings

      const fallbackSeed = createExampleSeed(effectiveSettings.luckLevels)
      const baseCombinations = syncCombinationsToLuckLevels(
        storedCombinations ?? defaultTemplate?.combinations ?? fallbackSeed.combinations,
        effectiveSettings.luckLevels,
      )
      const migrated = migrateLuckLevelsToZeroBase(baseCombinations, effectiveSettings)

      const resolvedGroups = defaultTemplate?.groups && defaultTemplate.groups.length > 0
        ? defaultTemplate.groups
        : storedGroups.length > 0
          ? storedGroups
          : fallbackSeed.groups

      setGroups(resolvedGroups)
      setCombinations(migrated.combinations)
      setSettings(migrated.settings)
      setEditingLuckLevel(migrated.settings.luckLevel)
      setHasHydrated(true)
    }

    void hydrate()

    return () => {
      disposed = true
    }
  }, [])

  useEffect(() => {
    if (!hasHydrated) {
      return
    }

    void saveStoredGroups(groups)
  }, [groups, hasHydrated])

  useEffect(() => {
    if (!hasHydrated) {
      return
    }

    void saveStoredCombinations(combinations)
  }, [combinations, hasHydrated])

  useEffect(() => {
    setCollapsedGroupIds((current) => current.filter((groupId) => groups.some((group) => group.id === groupId)))
  }, [groups])

  useEffect(() => {
    if (!hasHydrated) {
      return
    }

    void saveStoredSettings(settings)
  }, [settings, hasHydrated])

  useEffect(() => {
    if (!combinationModal) {
      return
    }

    saveCombinationDraftCache({
      mode: combinationModal.mode,
      draft: combinationModal.draft,
      combinationId: combinationModal.combinationId,
      editingLuckLevel,
      draftInputValues,
      savedAt: Date.now(),
    })
  }, [combinationModal, editingLuckLevel, draftInputValues])

  useEffect(() => {
    if (!combinationModal) {
      return
    }

    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return
      }

      event.preventDefault()
      attemptCloseCombinationModal()
    }

    window.addEventListener('keydown', handleWindowKeyDown)

    return () => {
      window.removeEventListener('keydown', handleWindowKeyDown)
    }
  }, [combinationModal, draftInputValues])

  useEffect(() => {
    const worker = new Worker(new URL('./workers/calculate.worker.ts', import.meta.url), { type: 'module' })
    calculationWorkerRef.current = worker

    const handleMessage = (event: MessageEvent<CalculationWorkerResponse>) => {
      const { requestId, cacheKey, result } = event.data
      detailResultCacheRef.current.set(cacheKey, result)

      if (requestId !== detailRequestIdRef.current) {
        return
      }

      setDraftAsyncResult(result)
      setIsDraftAsyncCalculating(false)
    }

    worker.addEventListener('message', handleMessage)

    return () => {
      worker.removeEventListener('message', handleMessage)
      worker.terminate()
      calculationWorkerRef.current = null
    }
  }, [])

  const results = useMemo(
    () => combinations.map((combination) => ({
      combination,
      result: calculateCombinationCached(combination, {
        luckLevel: settings.luckLevel,
        rewardMultiplierPercent: settings.rewardMultiplierPercent,
        detailLevel: 'summary',
      }),
    })),
    [combinations, settings.luckLevel, settings.rewardMultiplierPercent],
  )

  const positiveLuckInfoByCombinationId = useMemo(() => {
    const nextMap = new Map<string, PositiveLuckInfo>()

    combinations.forEach((combination) => {
      let firstPositiveLevel: number | null = null

      for (const level of settings.luckLevels) {
        const summaryResult = calculateCombinationCached(combination, {
          luckLevel: level,
          rewardMultiplierPercent: settings.rewardMultiplierPercent,
          detailLevel: 'summary',
        })

        if (!summaryResult.valid) {
          continue
        }

        if (summaryResult.expectedNet > 0) {
          firstPositiveLevel = level
          break
        }
      }

      nextMap.set(combination.id, {
        firstPositiveLevel,
      })
    })

    return nextMap
  }, [combinations, settings.luckLevels, settings.rewardMultiplierPercent])

  const activeResults = results.filter((entry) => entry.combination.enabled)
  const validResults = activeResults.filter((entry) => entry.result.valid)
  const bestNet = [...validResults].sort((left, right) => right.result.expectedNet - left.result.expectedNet)[0]
  const bestRoi = [...validResults].sort((left, right) => right.result.roi - left.result.roi)[0]
  const groupMap = new Map(groups.map((group) => [group.id, group]))

  const getGroupById = (groupId: string) => groupMap.get(groupId) ?? groups[0] ?? defaultSeed.groups[0]

  const formatGroupedCurrency = (value: string | number, groupId: string) => formatCurrencyByUnit(value, getGroupById(groupId).baseUnit)

  const updateCombination = (combinationId: string, updater: (current: CombinationConfig) => CombinationConfig) => {
    setCombinations((current) => current.map((combination) => (combination.id === combinationId ? updater(combination) : combination)))
  }

  const updateDraftCombination = (updater: (current: CombinationConfig) => CombinationConfig) => {
    setCombinationModal((current) => (current ? { ...current, draft: updater(current.draft) } : current))
  }

  const draftSummaryResult = useMemo(
    () => combinationModal
      ? calculateCombinationCached(combinationModal.draft, {
          luckLevel: settings.luckLevel,
          rewardMultiplierPercent: settings.rewardMultiplierPercent,
          detailLevel: 'summary',
        })
      : null,
    [combinationModal, settings.luckLevel, settings.rewardMultiplierPercent],
  )

  const effectiveDraftDetailLevel = !draftSummaryResult
    ? 'summary'
    : draftCalculationMode === 'auto'
      ? draftSummaryResult.stateCount > AUTO_FULL_RESULT_STATE_COUNT_THRESHOLD
        ? 'summary'
        : 'analysis'
      : draftCalculationMode

  useEffect(() => {
    if (!combinationModal || !draftSummaryResult || effectiveDraftDetailLevel === 'summary' || !draftSummaryResult.valid) {
      setDraftAsyncResult(null)
      setIsDraftAsyncCalculating(false)
      return
    }

    const cacheKey = buildCalculationCacheKey(combinationModal.draft, {
      luckLevel: settings.luckLevel,
      rewardMultiplierPercent: settings.rewardMultiplierPercent,
      detailLevel: effectiveDraftDetailLevel,
    })
    const cachedResult = detailResultCacheRef.current.get(cacheKey)
    if (cachedResult) {
      setDraftAsyncResult(cachedResult)
      setIsDraftAsyncCalculating(false)
      return
    }

    const worker = calculationWorkerRef.current
    if (!worker) {
      return
    }

    detailRequestIdRef.current += 1
    const requestId = detailRequestIdRef.current
    setDraftAsyncResult(null)
    setIsDraftAsyncCalculating(true)

    const payload: CalculationWorkerRequest = {
      requestId,
      cacheKey,
      config: combinationModal.draft,
      options: {
        luckLevel: settings.luckLevel,
        rewardMultiplierPercent: settings.rewardMultiplierPercent,
        detailLevel: effectiveDraftDetailLevel,
      },
    }

    worker.postMessage(payload)
  }, [combinationModal, draftSummaryResult, effectiveDraftDetailLevel, settings.luckLevel, settings.rewardMultiplierPercent])

  const draftResult = effectiveDraftDetailLevel === 'summary' ? draftSummaryResult : draftAsyncResult
  const displayedDraftResult = draftResult ?? draftSummaryResult

  const openCreateModal = (groupId = groups[0]?.id ?? defaultSeed.groups[0].id) => {
    const cachedDraft = loadCombinationDraftCache()
    const baseDraft = createBlankCombination(settings.luckLevels, groupId)
    const nextModal =
      cachedDraft?.mode === 'create' && groups.some((group) => group.id === cachedDraft.draft.groupId)
        ? {
            mode: 'create' as const,
            draft: cachedDraft.draft,
          }
        : {
            mode: 'create' as const,
            draft: baseDraft,
          }

    modalInitialDraftRef.current = baseDraft

    setCombinationModal({
      ...nextModal,
    })
    setDraftCalculationMode('auto')
    setDraftAsyncResult(null)
    setIsDraftAsyncCalculating(false)
    setDraftInputValues(cachedDraft?.mode === 'create' ? cachedDraft.draftInputValues : {})
    setEditingLuckLevel(cachedDraft?.mode === 'create' ? cachedDraft.editingLuckLevel : settings.luckLevel)

    if (cachedDraft?.mode === 'create') {
      setNotice('已恢复刚才未保存的新增草稿。')
    }
  }

  const openEditModal = (combination: CombinationConfig) => {
    const cachedDraft = loadCombinationDraftCache()
    const shouldRestore = cachedDraft?.mode === 'edit' && cachedDraft.combinationId === combination.id
    modalInitialDraftRef.current = copyCombinationForEditing(combination)

    setCombinationModal({
      mode: 'edit',
      combinationId: combination.id,
      draft: shouldRestore ? cachedDraft.draft : copyCombinationForEditing(combination),
    })
    setDraftCalculationMode('auto')
    setDraftAsyncResult(null)
    setIsDraftAsyncCalculating(false)
    setDraftInputValues(shouldRestore ? cachedDraft.draftInputValues : {})
    setEditingLuckLevel(shouldRestore ? cachedDraft.editingLuckLevel : settings.luckLevel)

    if (shouldRestore) {
      setNotice('已恢复刚才未保存的编辑草稿。')
    }
  }

  const closeCombinationModal = () => {
    modalInitialDraftRef.current = null
    shouldCloseModalFromBackdropRef.current = false
    setDraftCalculationMode('auto')
    setDraftAsyncResult(null)
    setIsDraftAsyncCalculating(false)
    setCombinationModal(null)
    setDraftInputValues({})
  }

  const hasUnsavedModalChanges = () => {
    if (!combinationModal) {
      return false
    }

    if (Object.keys(draftInputValues).length > 0) {
      return true
    }

    const initialDraft = modalInitialDraftRef.current
    if (!initialDraft) {
      return false
    }

    return !areCombinationConfigsEqual(initialDraft, combinationModal.draft)
  }

  const attemptCloseCombinationModal = () => {
    if (!combinationModal) {
      return
    }

    if (hasUnsavedModalChanges()) {
      const confirmed = window.confirm('当前弹窗里还有未保存修改，确定关闭并丢弃这些内容吗？')
      if (!confirmed) {
        return
      }

      clearCombinationDraftCache()
    }

    closeCombinationModal()
  }

  const handleModalOverlayMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    shouldCloseModalFromBackdropRef.current = event.target === event.currentTarget
  }

  const handleModalOverlayClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const shouldClose =
      shouldCloseModalFromBackdropRef.current && event.target === event.currentTarget

    shouldCloseModalFromBackdropRef.current = false

    if (!shouldClose) {
      return
    }

    attemptCloseCombinationModal()
  }

  const saveCombinationModal = () => {
    if (!combinationModal) {
      return
    }

    if (combinationModal.mode === 'create') {
      setCombinations((current) => [...current, combinationModal.draft])
    } else if (combinationModal.combinationId) {
      setCombinations((current) =>
        current.map((combination) =>
          combination.id === combinationModal.combinationId ? combinationModal.draft : combination,
        ),
      )
    }

    setCombinationModal(null)
    modalInitialDraftRef.current = null
    shouldCloseModalFromBackdropRef.current = false
    setDraftCalculationMode('auto')
    setDraftAsyncResult(null)
    setIsDraftAsyncCalculating(false)
    setDraftInputValues({})
    clearCombinationDraftCache()
  }

  const shiftGlobalLuckLevel = (delta: -1 | 1) => {
    setSettings((current) => ({
      ...current,
      luckLevel: shiftLuckLevel(current.luckLevels, current.luckLevel, delta),
    }))
  }

  const addLuckLevel = () => {
    const nextLevel = settings.luckLevels[settings.luckLevels.length - 1] + 1
    const nextLuckLevels = [...settings.luckLevels, nextLevel]

    setCombinations((current) => syncCombinationsToLuckLevels(current, nextLuckLevels))
    setSettings((current) => ({
      ...current,
      luckLevels: nextLuckLevels,
    }))
    setEditingLuckLevel(nextLevel)
  }

  const removeLuckLevel = () => {
    if (settings.luckLevels.length <= 1) {
      return
    }

    const nextLuckLevels = settings.luckLevels.slice(0, -1)
    const fallbackLevel = nextLuckLevels[nextLuckLevels.length - 1]

    setCombinations((current) => syncCombinationsToLuckLevels(current, nextLuckLevels))
    setSettings((current) => ({
      ...current,
      luckLevels: nextLuckLevels,
      luckLevel: nextLuckLevels.includes(current.luckLevel) ? current.luckLevel : fallbackLevel,
    }))
    setEditingLuckLevel((current) => (nextLuckLevels.includes(current) ? current : fallbackLevel))
  }

  const shiftEditingLuckLevel = (delta: -1 | 1) => {
    setEditingLuckLevel((current) => shiftLuckLevel(settings.luckLevels, current, delta))
  }

  const resetRunProgress = () => {
    const confirmed = window.confirm('确定重开吗？这会把全局运气等级和所有组合的卡面等级重置为 0，但不会修改等级上限或其他配置。')
    if (!confirmed) {
      return
    }

    setSettings((current) => ({
      ...current,
      luckLevel: 0,
    }))
    setCombinations((current) =>
      current.map((combination) => ({
        ...combination,
        cardLevel: 0,
      })),
    )
  }

  const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) {
      return
    }

    try {
      const imported = await importCombinations(file)
      startTransition(() => {
        setGroups(imported.groups)
        setCombinations(syncCombinationsToLuckLevels(imported.combinations, settings.luckLevels))
        setNotice(`已导入 ${imported.combinations.length} 个组合。`)
      })
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '导入失败，请检查 JSON 文件格式。')
    } finally {
      event.target.value = ''
    }
  }

  const modalGroup = combinationModal ? getGroupById(combinationModal.draft.groupId) : groups[0] ?? defaultSeed.groups[0]
  const modalUnit = modalGroup?.baseUnit ?? 'base'
  const globalLuckLevelCount = settings.luckLevels.length
  const maxGlobalLuckLevel = settings.luckLevels[settings.luckLevels.length - 1] ?? settings.luckLevel
  const maxEditingLuckLevel = settings.luckLevels[settings.luckLevels.length - 1] ?? editingLuckLevel
  const multiplierDeltaLabel = `${settings.rewardMultiplierPercent >= 0 ? '+' : ''}${settings.rewardMultiplierPercent}%`
  const multiplierFactorLabel = `x${formatMultiplierFactor(settings.rewardMultiplierPercent)}`

  return (
    <main className="app-shell">
      <div className="page-layout">
        <div className="page-main">
          <section className="hero-panel">
            <div className="hero-intro">
              <div className="hero-copy-stack">
                <span className="eyebrow">Scritchy Studio</span>
                <h1>"刮个爽"组合收益工作台</h1>
                <p className="hero-copy">
                  用精确枚举而不是蒙特卡洛去核算每一种刮法的期望奖惩、净收益和 ROI。顶部统一控制全局运气等级与倍率，每张卡片继续保留独立等级、手开建议和分组单位。
                </p>
              </div>
              <div className="hero-signals">
                <span className="chip">精确枚举</span>
                <span className="chip">自动手开建议</span>
                <span className="chip">IndexedDB 持久化</span>
              </div>
            </div>
            <div className="hero-stats">
              <article>
                <span>启用组合</span>
                <strong>{activeResults.length} / {combinations.length}</strong>
                <small>{groups.length} 个分组正在管理不同票种</small>
              </article>
              <article>
                <span>最佳净收益</span>
                <strong>{bestNet ? formatCurrency(bestNet.result.expectedNet) : '待补全'}</strong>
                <small>{bestNet?.combination.name ?? '暂无有效组合'}</small>
              </article>
              <article>
                <span>最佳 ROI</span>
                <strong>{bestRoi ? formatPercent(bestRoi.result.roi) : '待补全'}</strong>
                <small>{bestRoi?.combination.name ?? '暂无有效组合'}</small>
              </article>
            </div>
          </section>

          <section className="comparison-panel">
            <div className="panel-heading">
              <div>
                <h2>组合对比</h2>
                <p>当前按 {getLuckLevelLabel(settings.luckLevel)} 与全局倍率 {settings.rewardMultiplierPercent}% 计算期望奖惩、净收益和 ROI。</p>
              </div>
            </div>
            <div className="comparison-table-wrap">
              <table className="comparison-table">
                <thead>
                  <tr>
                    <th>分组</th>
                    <th>组合</th>
                    <th>启用</th>
                    <th>成本</th>
                    <th>卡面等级</th>
                    <th>卡面数量</th>
                    <th>期望奖惩</th>
                    <th>期望净收益</th>
                    <th>ROI</th>
                    <th>最高单次结果</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map(({ combination, result }) => (
                    <tr key={combination.id} className={!result.valid ? 'is-invalid' : combination.enabled ? '' : 'is-disabled'}>
                      <td>{getGroupById(combination.groupId).name}</td>
                      <td>{combination.name}</td>
                      <td>{combination.enabled ? '启用' : '停用'}</td>
                      <td>{formatGroupedCurrency(combination.cost, combination.groupId)}</td>
                      <td>{getCardLevelLabel(combination.cardLevel)}</td>
                      <td>{combination.scratchCount}</td>
                      <td className={result.expectedGross >= 0 ? 'positive' : 'negative'}>{result.valid ? formatGroupedCurrency(result.expectedGross, combination.groupId) : '待修正'}</td>
                      <td className={result.expectedNet >= 0 ? 'positive' : 'negative'}>{result.valid ? formatGroupedCurrency(result.expectedNet, combination.groupId) : '待修正'}</td>
                      <td className={result.roi >= 0 ? 'positive' : 'negative'}>{result.valid ? formatPercent(result.roi) : '待修正'}</td>
                      <td>{result.valid ? formatGroupedCurrency(result.maxReward, combination.groupId) : '待修正'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="group-sections-section">
            <div className="panel-heading group-sections-heading">
              <div>
                <h2>分组列表</h2>
                <p>按票种或玩法拆分组合，分组内继续保留独立基础单位与组合配置。</p>
              </div>
              <button className="secondary-button" onClick={() => setGroups((current) => [...current, createGroup(`分组 ${current.length + 1}`)])}>
                新增分组
              </button>
            </div>

          <section className="group-sections">
            {groups.map((group) => {
              const groupResults = results.filter(({ combination }) => combination.groupId === group.id)
              const activeGroupCount = groupResults.filter(({ combination }) => combination.enabled).length
              const validGroupCount = groupResults.filter(({ result }) => result.valid).length
              const isCollapsed = collapsedGroupIds.includes(group.id)

              return (
                <section key={group.id} className={`group-section ${isCollapsed ? 'is-collapsed' : ''}`}>
                  <div className="group-section-header">
                    <div className="group-section-copy">
                      <input
                        className="group-name-input"
                        value={group.name}
                        onChange={(event) =>
                          setGroups((current) => current.map((entry) => (entry.id === group.id ? { ...entry, name: event.target.value } : entry)))
                        }
                      />
                      <p>该分组内的金额输入和结果显示默认按 {getAmountUnitLabel(group.baseUnit)} 单位处理。</p>
                      <div className="group-summary-chips">
                        <span className="chip">{groupResults.length} 个组合</span>
                        <span className="chip">{activeGroupCount} 个启用</span>
                        <span className="chip">{validGroupCount} 个可计算</span>
                      </div>
                    </div>
                    <div className="group-section-actions">
                      <label className="group-unit-field">
                        <span>基础单位</span>
                        <select
                          value={group.baseUnit}
                          onChange={(event) =>
                            setGroups((current) =>
                              current.map((entry) =>
                                entry.id === group.id
                                  ? { ...entry, baseUnit: event.target.value as AmountUnit }
                                  : entry,
                              ),
                            )
                          }
                        >
                          <option value="base">基础值</option>
                          <option value="K">K</option>
                          <option value="M">M</option>
                          <option value="B">B</option>
                          <option value="T">T</option>
                          <option value="Qa">Qa</option>
                          <option value="Qi">Qi</option>
                          <option value="Sx">Sx</option>
                          <option value="Sp">Sp</option>
                          <option value="Oc">Oc</option>
                          <option value="No">No</option>
                          <option value="Dc">Dc</option>
                          <option value="Ud">Ud</option>
                        </select>
                      </label>
                      <div className="group-action-buttons">
                        <button
                          className="secondary-button"
                          onClick={() =>
                            setCollapsedGroupIds((current) =>
                              current.includes(group.id)
                                ? current.filter((entry) => entry !== group.id)
                                : [...current, group.id],
                            )
                          }
                        >
                          {isCollapsed ? '展开分组' : '收起分组'}
                        </button>
                        <button className="secondary-button" onClick={() => openCreateModal(group.id)}>
                          新增组合
                        </button>
                        <button
                          className="secondary-button group-delete-button"
                          onClick={() => {
                            if (groups.length <= 1 || groupResults.length > 0) {
                              return
                            }
                            setGroups((current) => current.filter((entry) => entry.id !== group.id))
                          }}
                          disabled={groups.length <= 1 || groupResults.length > 0}
                        >
                          删除分组
                        </button>
                      </div>
                    </div>
                  </div>

                  {!isCollapsed ? <div className="cards-grid group-cards-grid">
                    {groupResults.map(({ combination, result }) => (
                      <article key={combination.id} className={`combo-card ${combination.enabled ? '' : 'is-disabled'}`}>
                <div className="combo-summary">
                  <div className="summary-main">
                    <div className="summary-heading">
                      <label className="toggle-switch toggle-switch-top" aria-label={`${combination.name || '当前组合'}启用状态`}>
                        <input
                          type="checkbox"
                          checked={combination.enabled}
                          onChange={(event) => updateCombination(combination.id, (current) => ({ ...current, enabled: event.target.checked }))}
                        />
                        <span className="toggle-track">
                          <span className="toggle-thumb" />
                        </span>
                        <span className="toggle-label">{combination.enabled ? '已启用' : '已停用'}</span>
                      </label>
                      <h2>{combination.name || '未命名组合'}</h2>
                    </div>
                    <p className="summary-copy">{combination.scratchCount} 格 · {combination.symbols.length} 个符号 · {combination.tiers.length} 个固定档位 · 当前按 {getLuckLevelLabel(settings.luckLevel)}</p>
                    {(() => {
                      const positiveLuckInfo = positiveLuckInfoByCombinationId.get(combination.id)

                      if (!result.valid || !positiveLuckInfo) {
                        return null
                      }

                      const firstPositiveLevel = positiveLuckInfo.firstPositiveLevel
                      const currentPositive = firstPositiveLevel !== null && settings.luckLevel >= firstPositiveLevel

                      if (firstPositiveLevel === null) {
                        return (
                          <div className="summary-positive-start-card tone-bad">
                            <span className="summary-positive-start-kicker">首次转正运气等级</span>
                            <strong>当前配置下未转正</strong>
                            <small>在已配置的运气等级范围内，期望净收益始终不为正。</small>
                          </div>
                        )
                      }

                      if (currentPositive) {
                        return (
                          <div className="summary-positive-start-card tone-good">
                            <span className="summary-positive-start-kicker">首次转正运气等级</span>
                            <strong>{getLuckLevelLabel(firstPositiveLevel)}</strong>
                            <small>
                              {settings.luckLevel === firstPositiveLevel
                                ? '当前这一档开始转正。'
                                : `当前已超过转正线 ${settings.luckLevel - firstPositiveLevel} 档。`}
                            </small>
                          </div>
                        )
                      }

                      return (
                        <div className="summary-positive-start-card tone-warn">
                          <span className="summary-positive-start-kicker">首次转正运气等级</span>
                          <strong>{getLuckLevelLabel(firstPositiveLevel)}</strong>
                          <small>距离转正还差 {firstPositiveLevel - settings.luckLevel} 档运气。</small>
                        </div>
                      )
                    })()}
                    <div className="summary-badges">
                      {getCombinationBadges(combination, result).map((badge) => (
                        <span key={`${combination.id}-${badge.label}`} className={`summary-badge tone-${badge.tone}`}>
                          {badge.label}
                        </span>
                      ))}
                    </div>
                    {!result.valid ? <p className="summary-warning">有 {result.issues.length} 个校验问题待修正</p> : null}
                  </div>
                  <div className="summary-column summary-column-meta">
                    <div className="summary-level-strip">
                      <div className="level-copy">
                        <span>卡面等级</span>
                        <small>
                          当前按 x{getCardLevelMultiplier(combination.cardLevel).toFixed(2)} 倍结算，单项奖惩使用 A({combination.cardLevel})=round(base×1.3^{combination.cardLevel}) 取整
                        </small>
                      </div>
                      <div className="level-side">
                        <div className="level-badge">
                          <strong>{getCardLevelLabel(combination.cardLevel)}</strong>
                        </div>
                        <div className="level-stepper-vertical">
                          <button
                            className="secondary-button small level-arrow-button"
                            onClick={() => updateCombination(combination.id, (current) => ({ ...current, cardLevel: normalizeCardLevel(current.cardLevel + 1) }))}
                            disabled={combination.cardLevel >= MAX_CARD_LEVEL}
                            aria-label="提升卡面等级"
                          >
                            <span className="level-arrow level-arrow-up" aria-hidden="true">
                              <ChevronIcon direction="right" />
                            </span>
                          </button>
                          <button
                            className="secondary-button small level-arrow-button"
                            onClick={() => updateCombination(combination.id, (current) => ({ ...current, cardLevel: normalizeCardLevel(current.cardLevel - 1) }))}
                            disabled={combination.cardLevel <= 0}
                            aria-label="降低卡面等级"
                          >
                            <span className="level-arrow level-arrow-down" aria-hidden="true">
                              <ChevronIcon direction="right" />
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="summary-column summary-column-data">
                    <div className="summary-metrics">
                      <article>
                        <span>成本</span>
                        <strong>{formatGroupedCurrency(combination.cost, combination.groupId)}</strong>
                      </article>
                      <article>
                        <span>单次最高结果</span>
                        <strong className={result.maxReward >= 0 ? 'positive' : 'negative'}>{result.valid ? formatGroupedCurrency(result.maxReward, combination.groupId) : '待修正'}</strong>
                      </article>
                      <article>
                        <span>期望净收益</span>
                        <strong className={result.expectedNet >= 0 ? 'positive' : 'negative'}>{result.valid ? formatGroupedCurrency(result.expectedNet, combination.groupId) : '待修正'}</strong>
                      </article>
                      <article>
                        <span>ROI</span>
                        <strong className={result.roi >= 0 ? 'positive' : 'negative'}>{result.valid ? formatPercent(result.roi) : '待修正'}</strong>
                      </article>
                      {result.valid && result.manualOpenResult ? (
                        <>
                          <article>
                            <span>手开期望净收益</span>
                            <strong className={result.manualOpenResult.expectedNet >= 0 ? 'positive' : 'negative'}>{formatGroupedCurrency(result.manualOpenResult.expectedNet, combination.groupId)}</strong>
                          </article>
                          <article>
                            <span>手开 ROI</span>
                            <strong className={result.manualOpenResult.roi >= 0 ? 'positive' : 'negative'}>{formatPercent(result.manualOpenResult.roi)}</strong>
                          </article>
                        </>
                      ) : null}
                    </div>
                    <div className="card-actions compact-actions">
                      <button className="primary-button action-edit-button" onClick={() => openEditModal(combination)}>
                        编辑组合
                      </button>
                      <button
                        className="text-button danger"
                        onClick={() => {
                          if (combinations.length === 1) {
                            return
                          }

                          const confirmed = window.confirm(`确定删除组合“${combination.name || '未命名组合'}”吗？`)
                          if (!confirmed) {
                            return
                          }

                          setCombinations((current) => current.filter((entry) => entry.id !== combination.id))
                        }}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                </div>
              </article>
                    ))}
                    <article className="combo-card combo-card-add" aria-label="新增组合占位卡片">
                      <button className="add-card-button" onClick={() => openCreateModal(group.id)} aria-label="新增组合">
                        <span className="add-card-kicker">Create</span>
                        <span className="add-card-plus">
                          <AddCombinationIcon />
                        </span>
                        <span className="add-card-text">新增组合</span>
                        <span className="add-card-subtitle">从空白配置开始，添加新的刮法、档位和奖惩规则</span>
                      </button>
                    </article>
                  </div> : null}
                </section>
              )
            })}
          </section>
          </section>
        </div>

        <aside className="control-sidebar" aria-label="全局操作侧栏">
          <div className="control-stack">
          <section className="toolbar toolbar-grid">
            <button className="secondary-button toolbar-button" onClick={() => exportCombinations(groups, combinations)}>
              导出 JSON
            </button>
            <button className="secondary-button toolbar-button" onClick={() => fileInputRef.current?.click()}>
              导入 JSON
            </button>
            <input id={fileInputId} ref={fileInputRef} type="file" accept="application/json" onChange={handleImport} hidden />
          </section>

          {notice ? <p className="notice-banner">{notice}</p> : null}

          <section className="progress-panel" aria-label="本轮进度">
            <div className="progress-panel-header">
              <h3>本轮进度</h3>
              <p>统一管理这一轮的全局运气、倍率与重开动作。</p>
            </div>

            <div className="progress-panel-sections">
            <article className="global-control-card progress-section global-luck-card">
              <div className="control-card-header">
                <span className="control-card-label">全局运气等级</span>
              </div>
              <div className="control-card-body">
                <div className="stepper-row luck-stepper global-luck-stepper">
                  <button
                    className="secondary-button small stepper-button global-luck-stepper-button"
                    onClick={() => shiftGlobalLuckLevel(-1)}
                    disabled={settings.luckLevel === settings.luckLevels[0]}
                    aria-label="切换到更低的全局运气等级"
                  >
                    <ChevronIcon direction="left" />
                  </button>
                  <div className="luck-display global-luck-display" aria-live="polite">
                    <span className="global-luck-kicker">当前全局等级</span>
                    <strong>{getLuckLevelLabel(settings.luckLevel)}</strong>
                    <small className="luck-display-meta">
                      当前 {settings.luckLevel} / 上限 {maxGlobalLuckLevel}
                    </small>
                  </div>
                  <button
                    className="secondary-button small stepper-button global-luck-stepper-button"
                    onClick={() => shiftGlobalLuckLevel(1)}
                    disabled={settings.luckLevel === settings.luckLevels[settings.luckLevels.length - 1]}
                    aria-label="切换到更高的全局运气等级"
                  >
                    <ChevronIcon direction="right" />
                  </button>
                </div>
                <div className="global-luck-summary" aria-hidden="true">
                  <span className="control-meta-chip">已开放 {globalLuckLevelCount} 个等级档位</span>
                  <span className="control-meta-chip">统一影响收益、风险与对比结果</span>
                </div>
              </div>
              <div className="control-card-footer luck-card-footer">
                <small className="control-card-note">调整上限后，所有组合都会同步扩展可选运气等级范围。</small>
                <div className="level-actions control-card-actions">
                  <button className="secondary-button small" onClick={removeLuckLevel} disabled={settings.luckLevels.length <= 1}>
                    减少上限
                  </button>
                  <button className="secondary-button small" onClick={addLuckLevel}>
                    增加上限
                  </button>
                </div>
              </div>
            </article>
            <article className="global-control-card progress-section global-multiplier-card">
              <div className="control-card-header">
                <span className="control-card-label">全局倍率</span>
              </div>
              <div className="control-card-body multiplier-card-body">
                <div className="multiplier-row multiplier-field-wrap global-multiplier-input">
                  <input
                    type="number"
                    step="0.1"
                    value={settings.rewardMultiplierPercent}
                    onWheel={preventWheelValueChange}
                    onChange={(event) =>
                      setSettings((current) => ({
                        ...current,
                        rewardMultiplierPercent: Number(event.target.value),
                      }))
                    }
                  />
                </div>
                <div className="multiplier-status-card" aria-live="polite">
                  <span className="global-multiplier-kicker">实时奖惩系数</span>
                  <strong>{multiplierFactorLabel}</strong>
                  <small className="control-card-note">额外 {multiplierDeltaLabel}</small>
                </div>
              </div>
              <div className="control-card-footer multiplier-card-footer">
                <small className="control-card-note">倍率只放大奖惩，不影响成本；当前所有组合结果会按这个系数同步更新。</small>
                <span className="control-meta-chip">成本保持原值</span>
              </div>
            </article>
            <article className="global-control-card progress-section restart-control-card">
              <div className="control-card-header">
                <span className="control-card-label">快速重开</span>
              </div>
              <div className="restart-control-body control-card-body">
                <p>把全局运气等级和所有组合卡面等级一键归零，但保留等级上限与现有配置。</p>
              </div>
              <button className="restart-button" onClick={resetRunProgress}>
                重开
              </button>
            </article>
            </div>
          </section>
          </div>
        </aside>
      </div>

      {combinationModal ? (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="combination-modal-title"
          onMouseDown={handleModalOverlayMouseDown}
          onClick={handleModalOverlayClick}
        >
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <div>
                <span className="card-tag">{combinationModal.mode === 'create' ? '新增组合' : '编辑组合'}</span>
                <h2 id="combination-modal-title">{combinationModal.mode === 'create' ? '新增组合' : combinationModal.draft.name || '编辑组合'}</h2>
                <p>弹窗内编辑不会立即改动主页卡片，保存后才会写回组合列表。</p>
              </div>
              <div className="toolbar-group">
                <button className="secondary-button" onClick={attemptCloseCombinationModal}>取消</button>
                <button className="primary-button" onClick={saveCombinationModal}>保存</button>
              </div>
            </div>

            <div className="combo-editor-body modal-body">
              <div className="field-grid base-grid compact-grid">
                <label>
                  <span>组合名称</span>
                  <input value={combinationModal.draft.name} onChange={(event) => updateDraftCombination((current) => ({ ...current, name: event.target.value }))} />
                </label>
                <label>
                  <span>所属分组</span>
                  <select
                    value={combinationModal.draft.groupId}
                    onChange={(event) =>
                      updateDraftCombination((current) => ({
                        ...current,
                        groupId: event.target.value,
                      }))
                    }
                  >
                    {groups.map((group) => (
                      <option key={group.id} value={group.id}>
                        {group.name} · {getAmountUnitLabel(group.baseUnit)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="money-field-card">
                  <div className="field-label-row">
                    <span>购卡成本</span>
                    {(() => {
                      const costInputKey = '__combination-cost__'
                      const costInputValue = draftInputValues[costInputKey] ?? convertStoredValueToUnitInput(combinationModal.draft.cost, modalUnit)

                      return <small className="inline-field-hint">{formatAmountInputHintByUnit(costInputValue, modalUnit)}</small>
                    })()}
                  </div>
                  <div className="money-input-stack">
                    {(() => {
                      const costInputKey = '__combination-cost__'
                      const costInputValue = draftInputValues[costInputKey] ?? convertStoredValueToUnitInput(combinationModal.draft.cost, modalUnit)

                      return (
                        <input
                          type="text"
                          inputMode="decimal"
                          value={costInputValue}
                          onChange={(event) => {
                            const nextValue = event.target.value
                            setDraftInputValues((current) => ({
                              ...current,
                              [costInputKey]: nextValue,
                            }))

                            if (isTransientNumberInput(nextValue)) {
                              return
                            }

                            const parsedCost = convertUnitInputToStoredValue(nextValue, modalUnit)
                            if (!parsedCost) {
                              return
                            }

                            updateDraftCombination((current) => ({ ...current, cost: parsedCost }))
                          }}
                          onBlur={() => {
                            const rawValue = draftInputValues[costInputKey]
                            if (rawValue === undefined) {
                              return
                            }

                            const parsedCost = convertUnitInputToStoredValue(rawValue, modalUnit)
                            const nextCost = parsedCost ?? combinationModal.draft.cost

                            setDraftInputValues((current) => {
                              const nextInputs = { ...current }
                              delete nextInputs[costInputKey]
                              return nextInputs
                            })

                            updateDraftCombination((current) => ({ ...current, cost: nextCost }))
                          }}
                        />
                      )
                    })()}
                  </div>
                </label>
                <label>
                  <span>卡面数量</span>
                  <input type="number" min="1" step="1" value={combinationModal.draft.scratchCount} onWheel={preventWheelValueChange} onChange={(event) => updateDraftCombination((current) => ({ ...current, scratchCount: Number(event.target.value) }))} />
                </label>
              </div>

              <section className="editor-section">
                <div className="section-header">
                  <div>
                    <h3>固定中奖档位</h3>
                    <p>先定义这个组合统一使用哪些“相同图案数量”，例如 2 个相同、3 个相同。</p>
                  </div>
                  <button
                    className="secondary-button small"
                    onClick={() =>
                      updateDraftCombination((current) => {
                        const nextTier = createTier(Math.min(current.scratchCount, Math.max(...current.tiers.map((tier) => tier.matchCount), 1) + 1))

                        return {
                          ...current,
                          tiers: [...current.tiers, nextTier],
                          symbols: current.symbols.map((symbol) => ({
                            ...symbol,
                            rewards: [...symbol.rewards, { tierId: nextTier.id, rewardType: 'amount' as const, reward: '0' }],
                          })),
                        }
                      })
                    }
                  >
                    新增档位
                  </button>
                </div>
                <div className="tier-list">
                  {combinationModal.draft.tiers.map((tier) => (
                    <div key={tier.id} className="tier-item">
                      <label>
                        <span>相同图案数量</span>
                        <input type="number" min="1" step="1" value={tier.matchCount} onWheel={preventWheelValueChange} onChange={(event) => updateDraftCombination((current) => ({ ...current, tiers: current.tiers.map((entry) => entry.id === tier.id ? { ...entry, matchCount: Number(event.target.value) } : entry) }))} />
                      </label>
                      <button
                        className="text-button danger"
                        onClick={() =>
                          updateDraftCombination((current) => {
                            if (current.tiers.length === 1) {
                              return current
                            }

                            return {
                              ...current,
                              tiers: current.tiers.filter((entry) => entry.id !== tier.id),
                              symbols: current.symbols.map((symbol) => ({
                                ...symbol,
                                rewards: symbol.rewards.filter((rewardEntry) => rewardEntry.tierId !== tier.id),
                              })),
                            }
                          })
                        }
                      >
                        删除档位
                      </button>
                    </div>
                  ))}
                </div>
              </section>

              <section className="editor-section">
                <div className="section-header">
                  <div>
                    <h3>可刮符号</h3>
                    <p>先选择要编辑的运气等级，再填写这个等级下的概率；收益显示始终按顶部全局运气等级计算。</p>
                  </div>
                  <div className="stepper-row luck-stepper editor-stepper">
                    <button
                      className="secondary-button small stepper-button"
                      onClick={() => shiftEditingLuckLevel(-1)}
                      disabled={editingLuckLevel === settings.luckLevels[0]}
                      aria-label="切换到更低的编辑运气等级"
                    >
                      <ChevronIcon direction="left" />
                    </button>
                    <div className="luck-display compact editor-luck-display" aria-live="polite">
                      <strong>{getLuckLevelLabel(editingLuckLevel)}</strong>
                      <small className="luck-display-meta">
                        当前 {editingLuckLevel} / 上限 {maxEditingLuckLevel}
                      </small>
                    </div>
                    <button
                      className="secondary-button small stepper-button"
                      onClick={() => shiftEditingLuckLevel(1)}
                      disabled={editingLuckLevel === settings.luckLevels[settings.luckLevels.length - 1]}
                      aria-label="切换到更高的编辑运气等级"
                    >
                      <ChevronIcon direction="right" />
                    </button>
                  </div>
                </div>
                <div className="section-header subtle-header">
                  <div>
                    <p>当前正在编辑 {getLuckLevelLabel(editingLuckLevel)} 的概率。裸数字统一按百分比解释，例如 42.2 表示 42.2%，0.1 表示 0.1%。</p>
                    <p className="money-unit-note">当前分组“{modalGroup.name}”按 {getAmountUnitLabel(modalUnit)} 单位输入金额。</p>
                    <p className="money-unit-note">档位奖励填金额时直接输入数字；倍率请输入 2x、3x 或 2倍，倍率会连乘并作用于这张卡的总中奖金额。</p>
                    <p className="money-unit-note">符号触发数量留空时，默认沿用组合里各档位的“相同图案数量”；默认不重复，开启后才会按整组继续累计触发。</p>
                  </div>
                  <button
                    className="secondary-button small"
                    onClick={() =>
                      updateDraftCombination((current) => ({
                        ...current,
                        symbols: [
                          ...current.symbols,
                          {
                            id: createId('symbol'),
                            name: `符号${current.symbols.length + 1}`,
                            triggerCount: null,
                            isRepeatable: false,
                            probabilityByLuck: createProbabilityMap(settings.luckLevels, '0'),
                            rewards: createDefaultRewardEntries(current.tiers),
                          },
                        ],
                      }))
                    }
                  >
                    新增符号
                  </button>
                </div>
                <div className="editor-table">
                  <div className="editor-row editor-head dynamic-row" style={{ gridTemplateColumns: buildSymbolRowTemplate(combinationModal.draft.tiers.length) }}>
                    <span>名称</span>
                    <span>{getLuckLevelLabel(editingLuckLevel)} 概率</span>
                    <span>触发数量</span>
                    <span>重复</span>
                    {combinationModal.draft.tiers.map((tier) => (
                      <span key={tier.id}>{tier.matchCount} 个相同</span>
                    ))}
                    <span>操作</span>
                  </div>
                  {combinationModal.draft.symbols.map((symbol) => (
                    <div key={symbol.id} className="editor-row dynamic-row" style={{ gridTemplateColumns: buildSymbolRowTemplate(combinationModal.draft.tiers.length) }}>
                      <input value={symbol.name} onChange={(event) => updateDraftCombination((current) => ({ ...current, symbols: current.symbols.map((entry) => entry.id === symbol.id ? { ...entry, name: event.target.value } : entry) }))} />
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={symbol.probabilityByLuck[String(editingLuckLevel)] ?? '0'}
                        placeholder="例如 42.2 或 0.1"
                        onWheel={preventWheelValueChange}
                        onChange={(event) =>
                          updateDraftCombination((current) => ({
                            ...current,
                            symbols: current.symbols.map((entry) =>
                              entry.id === symbol.id
                                ? {
                                    ...entry,
                                    probabilityByLuck: {
                                      ...entry.probabilityByLuck,
                                      [String(editingLuckLevel)]: event.target.value,
                                    },
                                  }
                                : entry,
                            ),
                          }))
                        }
                      />
                      {(() => {
                        const triggerCountInputKey = `${symbol.id}:trigger-count`
                        const triggerCountInputValue = draftInputValues[triggerCountInputKey]
                          ?? (typeof symbol.triggerCount === 'number' ? String(symbol.triggerCount) : '')
                        const defaultTriggerCountLabel = getDefaultTriggerCountLabel(combinationModal.draft.tiers)

                        return (
                          <input
                            type="text"
                            inputMode="numeric"
                            placeholder={`留空=默认 ${defaultTriggerCountLabel}`}
                            value={triggerCountInputValue}
                            onChange={(event) => {
                              const nextValue = event.target.value
                              setDraftInputValues((current) => ({
                                ...current,
                                [triggerCountInputKey]: nextValue,
                              }))

                              if (nextValue.trim() === '' || isTransientNumberInput(nextValue)) {
                                return
                              }

                              const parsedValue = Number(nextValue)
                              if (!Number.isInteger(parsedValue) || parsedValue < 1) {
                                return
                              }

                              updateDraftCombination((current) => ({
                                ...current,
                                symbols: current.symbols.map((entry) =>
                                  entry.id === symbol.id
                                    ? {
                                        ...entry,
                                        triggerCount: parsedValue,
                                      }
                                    : entry,
                                ),
                              }))
                            }}
                            onBlur={() => {
                              const rawValue = draftInputValues[triggerCountInputKey]
                              if (rawValue === undefined) {
                                return
                              }

                              let nextTriggerCount = symbol.triggerCount
                              if (rawValue.trim() === '' || isTransientNumberInput(rawValue)) {
                                nextTriggerCount = null
                              } else {
                                const parsedValue = Number(rawValue)
                                if (Number.isInteger(parsedValue) && parsedValue >= 1) {
                                  nextTriggerCount = parsedValue
                                }
                              }

                              setDraftInputValues((current) => {
                                const nextInputs = { ...current }
                                delete nextInputs[triggerCountInputKey]
                                return nextInputs
                              })

                              updateDraftCombination((current) => ({
                                ...current,
                                symbols: current.symbols.map((entry) =>
                                  entry.id === symbol.id
                                    ? {
                                        ...entry,
                                        triggerCount: nextTriggerCount,
                                      }
                                    : entry,
                                ),
                              }))
                            }}
                          />
                        )
                      })()}
                      <button
                        type="button"
                        className="secondary-button small symbol-repeat-button"
                        onClick={() =>
                          updateDraftCombination((current) => ({
                            ...current,
                            symbols: current.symbols.map((entry) =>
                              entry.id === symbol.id
                                ? {
                                    ...entry,
                                    isRepeatable: !entry.isRepeatable,
                                  }
                                : entry,
                            ),
                          }))
                        }
                        aria-pressed={symbol.isRepeatable}
                      >
                        {symbol.isRepeatable ? '可重复' : '单次'}
                      </button>
                      {combinationModal.draft.tiers.map((tier) => {
                        const rewardEntry = symbol.rewards.find((entry) => entry.tierId === tier.id)
                        const rewardInputKey = `${symbol.id}:${tier.id}:reward`
                        const rewardInputValue = draftInputValues[rewardInputKey] ?? formatRewardInputValue(rewardEntry, modalUnit)

                        return (
                          <div key={`${symbol.id}-${tier.id}`} className="money-input-stack money-input-cell compact-money-stack">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={rewardInputValue}
                              onChange={(event) => {
                                const nextValue = event.target.value
                                setDraftInputValues((current) => ({
                                  ...current,
                                  [rewardInputKey]: nextValue,
                                }))

                                if (isTransientNumberInput(nextValue)) {
                                  return
                                }

                                const parsedReward = parseRewardDraftInput(nextValue, modalUnit)
                                if (!parsedReward) {
                                  return
                                }

                                updateDraftCombination((current) => ({
                                  ...current,
                                  symbols: current.symbols.map((entry) => {
                                    if (entry.id !== symbol.id) {
                                      return entry
                                    }

                                    return {
                                      ...entry,
                                      rewards: entry.rewards.map((reward) => reward.tierId === tier.id ? { ...reward, ...parsedReward } : reward),
                                    }
                                  }),
                                }))
                              }}
                              onBlur={() => {
                                const rawValue = draftInputValues[rewardInputKey]
                                if (rawValue === undefined) {
                                  return
                                }

                                const fallbackValue = rewardEntry ?? { tierId: tier.id, rewardType: 'amount' as const, reward: '0' }
                                const parsedReward = parseRewardDraftInput(rawValue, modalUnit)
                                const nextValue = parsedReward ?? {
                                  rewardType: getRewardMode(fallbackValue),
                                  reward: fallbackValue.reward,
                                }

                                setDraftInputValues((current) => {
                                  const nextInputs = { ...current }
                                  delete nextInputs[rewardInputKey]
                                  return nextInputs
                                })

                                updateDraftCombination((current) => ({
                                  ...current,
                                  symbols: current.symbols.map((entry) => {
                                    if (entry.id !== symbol.id) {
                                      return entry
                                    }

                                    return {
                                      ...entry,
                                      rewards: entry.rewards.map((reward) => reward.tierId === tier.id ? { ...reward, ...nextValue } : reward),
                                    }
                                  }),
                                }))
                              }}
                            />
                            {formatRewardInputHint(rewardInputValue, modalUnit) ? (
                              <small className="money-input-hint">{formatRewardInputHint(rewardInputValue, modalUnit)}</small>
                            ) : null}
                          </div>
                        )
                      })}
                      <button
                        className="text-button danger"
                        onClick={() =>
                          updateDraftCombination((current) => {
                            if (current.symbols.length <= 2) {
                              return current
                            }

                            return {
                              ...current,
                              symbols: current.symbols.filter((entry) => entry.id !== symbol.id),
                            }
                          })
                        }
                      >
                        删除
                      </button>
                    </div>
                  ))}
                </div>
              </section>

              <section className="results-section">
                <div className="section-header compact">
                  <div>
                    <h3>计算结果</h3>
                    <p>当前按 {getLuckLevelLabel(settings.luckLevel)}、{getCardLevelLabel(normalizeCardLevel(combinationModal.draft.cardLevel))} 和全局倍率 {settings.rewardMultiplierPercent}% 计算。</p>
                  </div>
                  <div className="toolbar-group">
                    <span className="chip">状态数 {(draftSummaryResult?.stateCount ?? 0).toLocaleString()}</span>
                    <button
                      type="button"
                      className={`secondary-button small ${draftCalculationMode === 'auto' ? 'is-active' : ''}`}
                      onClick={() => setDraftCalculationMode('auto')}
                    >
                      自动
                    </button>
                    <button
                      type="button"
                      className={`secondary-button small ${draftCalculationMode === 'summary' ? 'is-active' : ''}`}
                      onClick={() => setDraftCalculationMode('summary')}
                    >
                      快速
                    </button>
                    <button
                      type="button"
                      className={`secondary-button small ${draftCalculationMode === 'analysis' ? 'is-active' : ''}`}
                      onClick={() => setDraftCalculationMode('analysis')}
                    >
                      基础
                    </button>
                    <button
                      type="button"
                      className={`secondary-button small ${draftCalculationMode === 'distribution' ? 'is-active' : ''}`}
                      onClick={() => setDraftCalculationMode('distribution')}
                    >
                      分布
                    </button>
                    <button
                      type="button"
                      className={`secondary-button small ${draftCalculationMode === 'full' ? 'is-active' : ''}`}
                      onClick={() => setDraftCalculationMode('full')}
                    >
                      完整
                    </button>
                  </div>
                </div>

                {displayedDraftResult ? (() => {
                  const visibleManualOpenDistribution = displayedDraftResult.manualOpenResult?.payoutDistribution.filter(
                    (bucket) => bucket.probability >= MIN_VISIBLE_DISTRIBUTION_PROBABILITY,
                  ) ?? []
                  const visiblePayoutDistribution = displayedDraftResult.payoutDistribution.filter(
                    (bucket) => bucket.probability >= MIN_VISIBLE_DISTRIBUTION_PROBABILITY,
                  )
                  const hiddenDistributionCount = displayedDraftResult.payoutDistribution.length - visiblePayoutDistribution.length
                  const hiddenManualDistributionCount = (displayedDraftResult.manualOpenResult?.payoutDistribution.length ?? 0) - visibleManualOpenDistribution.length

                  return displayedDraftResult.valid ? (
                    <>
                      {draftCalculationMode === 'auto' && effectiveDraftDetailLevel === 'summary' ? (
                        <p className="money-unit-note">当前状态数较多，结果区已自动切换为快速模式。需要更细结果时，可手动切到“基础”“分布”或“完整”。</p>
                      ) : null}
                      {displayedDraftResult.detailLevel === 'summary' ? (
                        <p className="money-unit-note">
                          当前为快速模式，只展示核心收益指标和手开概览。
                          {displayedDraftResult.isApproximate ? ` 已剪枝约 ${formatPercent(displayedDraftResult.prunedProbabilityMass)} 的低概率状态。` : ''}
                        </p>
                      ) : null}
                      {effectiveDraftDetailLevel !== 'summary' && isDraftAsyncCalculating ? (
                        <p className="money-unit-note">后台正在计算“{effectiveDraftDetailLevel === 'analysis' ? '基础' : effectiveDraftDetailLevel === 'distribution' ? '分布' : '完整'}”结果，当前先展示快速结果。</p>
                      ) : null}
                      <div className="result-grid">
                        <article>
                          <span>期望奖惩</span>
                          <strong className={displayedDraftResult.expectedGross >= 0 ? 'positive' : 'negative'}>{formatCurrencyByUnit(displayedDraftResult.expectedGross, modalUnit)}</strong>
                        </article>
                        <article>
                          <span>期望净收益</span>
                          <strong className={displayedDraftResult.expectedNet >= 0 ? 'positive' : 'negative'}>{formatCurrencyByUnit(displayedDraftResult.expectedNet, modalUnit)}</strong>
                        </article>
                        <article>
                          <span>ROI</span>
                          <strong className={displayedDraftResult.roi >= 0 ? 'positive' : 'negative'}>{formatPercent(displayedDraftResult.roi)}</strong>
                        </article>
                        <article>
                          <span>最高单次结果</span>
                          <strong>{formatCurrencyByUnit(displayedDraftResult.maxReward, modalUnit)}</strong>
                        </article>
                      </div>

                      {displayedDraftResult.manualOpenResult ? (
                        <>
                          <div className="section-header compact manual-open-results-header">
                            <div>
                              <h4>手开概览</h4>
                              <p>按“先看见符号，再选择只打开最优区域”的口径额外计算。</p>
                            </div>
                          </div>
                          <div className="result-grid manual-result-grid">
                            <article>
                              <span>手开期望奖惩</span>
                              <strong className={displayedDraftResult.manualOpenResult.expectedGross >= 0 ? 'positive' : 'negative'}>{formatCurrencyByUnit(displayedDraftResult.manualOpenResult.expectedGross, modalUnit)}</strong>
                            </article>
                            <article>
                              <span>手开期望净收益</span>
                              <strong className={displayedDraftResult.manualOpenResult.expectedNet >= 0 ? 'positive' : 'negative'}>{formatCurrencyByUnit(displayedDraftResult.manualOpenResult.expectedNet, modalUnit)}</strong>
                            </article>
                            <article>
                              <span>手开 ROI</span>
                              <strong className={displayedDraftResult.manualOpenResult.roi >= 0 ? 'positive' : 'negative'}>{formatPercent(displayedDraftResult.manualOpenResult.roi)}</strong>
                            </article>
                            <article>
                              <span>手开最高结果</span>
                              <strong>{formatCurrencyByUnit(displayedDraftResult.manualOpenResult.maxReward, modalUnit)}</strong>
                            </article>
                          </div>
                        </>
                      ) : null}

                      {displayedDraftResult.detailLevel !== 'summary' ? (
                        <div className="details-grid">
                        <div>
                          <h4>规则贡献</h4>
                          <ul className="detail-list">
                            {displayedDraftResult.ruleSummaries.map((summary) => (
                              <li key={summary.ruleId}>
                                <span>{summary.label}</span>
                                <strong>{formatCurrencyByUnit(summary.expectedContribution, modalUnit)}</strong>
                              </li>
                            ))}
                          </ul>
                        </div>
                        {displayedDraftResult.detailLevel === 'distribution' || displayedDraftResult.detailLevel === 'full' ? (
                        <div>
                          <h4>结果分布</h4>
                          {hiddenDistributionCount > 0 ? (
                            <p>已隐藏 {hiddenDistributionCount} 条低于 0.01% 的小概率结果。</p>
                          ) : null}
                          <ul className="detail-list">
                            {visiblePayoutDistribution.map((bucket) => (
                              <li key={`${combinationModal.draft.id}-${bucket.reward}`}>
                                <span>{formatCurrencyByUnit(bucket.reward, modalUnit)}</span>
                                <strong>{formatPercent(bucket.probability)}</strong>
                              </li>
                            ))}
                          </ul>
                        </div>
                        ) : null}
                        {displayedDraftResult.detailLevel === 'full' && displayedDraftResult.manualOpenResult ? (
                          <div>
                            <h4>手开结果分布</h4>
                            {hiddenManualDistributionCount > 0 ? (
                              <p>已隐藏 {hiddenManualDistributionCount} 条低于 0.01% 的小概率结果。</p>
                            ) : null}
                            <ul className="detail-list">
                              {visibleManualOpenDistribution.map((bucket) => (
                                <li key={`${combinationModal.draft.id}-manual-${bucket.reward}`}>
                                  <span>{formatCurrencyByUnit(bucket.reward, modalUnit)}</span>
                                  <strong>{formatPercent(bucket.probability)}</strong>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <div className="issues-panel">
                      <h4>当前组合无法计算</h4>
                      <ul>
                        {displayedDraftResult.issues.map((issue) => (
                          <li key={issue}>{issue}</li>
                        ))}
                      </ul>
                    </div>
                  )
                })() : null}
              </section>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  )
}

export default App

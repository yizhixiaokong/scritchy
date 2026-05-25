import {
  DEFAULT_GLOBAL_MULTIPLIER,
  DEFAULT_LUCK_LEVEL,
  DEFAULT_LUCK_LEVELS,
  normalizeCardLevel,
  normalizeLuckLevels,
} from './gameConfig'
import { normalizeStoredDecimal } from './money'
import type { AmountUnit, AppSettings, CombinationConfig, CombinationGroup, LuckProbabilityMap, MatchTier, SymbolReward, SymbolRewardMode } from '../types'

const STORAGE_KEY = 'scritchy-combinations'
const GROUPS_STORAGE_KEY = 'scritchy-groups'
const SETTINGS_STORAGE_KEY = 'scritchy-settings'
const DATABASE_NAME = 'scritchy-db'
const DATABASE_VERSION = 1
const APP_STORE = 'app-state'
const DEFAULT_GROUP_ID = 'group-default'

type LegacyPrizeRule = {
  id: string
  symbolId: string
  matchCount: number
  reward: number | string
}

type LegacySymbolConfig = {
  id: string
  name: string
  rewardMode?: 'set' | 'threshold'
  triggerThreshold?: number | null
  triggerCount?: number | null
  isRepeatable?: boolean
  probabilityInput?: string
  probabilityByLuck?: LuckProbabilityMap
  rewards?: SymbolReward[]
}

type LegacyCombinationConfig = {
  id: string
  groupId?: string
  name: string
  enabled?: boolean
  cost: number | string
  scratchCount: number
  cardLevel?: number
  symbols: LegacySymbolConfig[]
  tiers?: MatchTier[]
  rules?: LegacyPrizeRule[]
}

type LegacyCombinationGroup = {
  id: string
  name?: string
  baseUnit?: AmountUnit
}

type ImportPayload = {
  groups?: LegacyCombinationGroup[]
  combinations?: LegacyCombinationConfig[]
}

function createId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
}

function createDefaultProbabilityMap(probabilityInput = '0') {
  return Object.fromEntries(DEFAULT_LUCK_LEVELS.map((level) => [String(level), probabilityInput]))
}

function normalizeAmountUnit(baseUnit?: AmountUnit) {
  return baseUnit === 'K'
    || baseUnit === 'M'
    || baseUnit === 'B'
    || baseUnit === 'T'
    || baseUnit === 'Qa'
    || baseUnit === 'Qi'
    || baseUnit === 'Sx'
    || baseUnit === 'Sp'
    || baseUnit === 'Oc'
    || baseUnit === 'No'
    || baseUnit === 'Dc'
    || baseUnit === 'Ud'
    ? baseUnit
    : 'base'
}

function createDefaultGroup(): CombinationGroup {
  return {
    id: DEFAULT_GROUP_ID,
    name: '分组 1',
    baseUnit: 'base',
  }
}

function normalizeGroup(group: LegacyCombinationGroup, fallbackName: string): CombinationGroup {
  return {
    id: group.id || createId('group'),
    name: group.name?.trim() || fallbackName,
    baseUnit: normalizeAmountUnit(group.baseUnit),
  }
}

function normalizeProbabilityMap(symbol: LegacySymbolConfig) {
  return {
    ...createDefaultProbabilityMap(symbol.probabilityInput ?? '0'),
    ...(symbol.probabilityByLuck ?? {}),
  }
}

function normalizeTriggerCount(symbol: LegacySymbolConfig, scratchCount: number) {
  if (Number.isInteger(symbol.triggerCount) && (symbol.triggerCount ?? 0) >= 1) {
    return Math.min(symbol.triggerCount as number, scratchCount)
  }

  if (Number.isInteger(symbol.triggerThreshold) && (symbol.triggerThreshold ?? 0) >= 1) {
    return Math.min(symbol.triggerThreshold as number, scratchCount)
  }

  if (symbol.rewardMode === 'threshold') {
    return 1
  }

  return null
}

function normalizeRepeatable(symbol: LegacySymbolConfig) {
  if (typeof symbol.isRepeatable === 'boolean') {
    return symbol.isRepeatable
  }

  return false
}

function normalizeRewardMode(rewardEntry: SymbolReward): SymbolRewardMode {
  return rewardEntry.rewardType === 'multiplier' ? 'multiplier' : 'amount'
}

function normalizeSymbolRewards(symbol: LegacySymbolConfig, tiers: MatchTier[], legacyRules: LegacyPrizeRule[]) {
  const rewardMap = new Map<string, { reward: string; rewardType: SymbolRewardMode }>()

  symbol.rewards?.forEach((rewardEntry) => {
    rewardMap.set(rewardEntry.tierId, {
      reward: normalizeStoredDecimal(rewardEntry.reward),
      rewardType: normalizeRewardMode(rewardEntry),
    })
  })

  legacyRules
    .filter((rule) => rule.symbolId === symbol.id)
    .forEach((rule) => {
      const matchingTier = tiers.find((tier) => tier.matchCount === rule.matchCount)
      if (matchingTier) {
        rewardMap.set(matchingTier.id, {
          reward: normalizeStoredDecimal(rule.reward),
          rewardType: 'amount',
        })
      }
    })

  return tiers.map((tier) => {
    const normalizedReward = rewardMap.get(tier.id)

    return {
      tierId: tier.id,
      rewardType: normalizedReward?.rewardType ?? 'amount',
      reward: normalizedReward?.reward ?? '0',
    }
  })
}

function normalizeCombination(combination: LegacyCombinationConfig, fallbackGroupId: string): CombinationConfig {
  const legacyRules = Array.isArray(combination.rules) ? combination.rules : []
  const tiers = Array.isArray(combination.tiers) && combination.tiers.length > 0
    ? combination.tiers
    : [...new Set(legacyRules.map((rule) => rule.matchCount))]
        .sort((left, right) => left - right)
        .map((matchCount) => ({ id: createId('tier'), matchCount }))

  const fallbackTiers = tiers.length > 0 ? tiers : [{ id: createId('tier'), matchCount: 2 }]

  return {
    id: combination.id,
    groupId: combination.groupId || fallbackGroupId,
    name: combination.name,
    enabled: typeof combination.enabled === 'boolean' ? combination.enabled : true,
    cost: normalizeStoredDecimal(combination.cost),
    scratchCount: combination.scratchCount,
    cardLevel: normalizeCardLevel(combination.cardLevel),
    tiers: fallbackTiers,
    symbols: combination.symbols.map((symbol) => ({
      id: symbol.id,
      name: symbol.name,
      triggerCount: normalizeTriggerCount(symbol, combination.scratchCount),
      isRepeatable: normalizeRepeatable(symbol),
      probabilityByLuck: normalizeProbabilityMap(symbol),
      rewards: normalizeSymbolRewards(symbol, fallbackTiers, legacyRules),
    })),
  }
}

function normalizeGroups(groups?: LegacyCombinationGroup[]) {
  if (!Array.isArray(groups) || groups.length === 0) {
    return [createDefaultGroup()]
  }

  return groups.map((group, index) => normalizeGroup(group, `分组 ${index + 1}`))
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION)

    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(APP_STORE)) {
        database.createObjectStore(APP_STORE)
      }
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('打开 IndexedDB 失败。'))
  })
}

function readFromStore<T>(key: string): Promise<T | null> {
  return openDatabase().then(
    (database) =>
      new Promise<T | null>((resolve, reject) => {
        const transaction = database.transaction(APP_STORE, 'readonly')
        const store = transaction.objectStore(APP_STORE)
        const request = store.get(key)

        request.onsuccess = () => {
          resolve((request.result as T | undefined) ?? null)
          database.close()
        }
        request.onerror = () => {
          reject(request.error ?? new Error('读取 IndexedDB 失败。'))
          database.close()
        }
      }),
  )
}

function writeToStore<T>(key: string, value: T): Promise<void> {
  return openDatabase().then(
    (database) =>
      new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(APP_STORE, 'readwrite')
        const store = transaction.objectStore(APP_STORE)
        store.put(value, key)

        transaction.oncomplete = () => {
          resolve()
          database.close()
        }
        transaction.onerror = () => {
          reject(transaction.error ?? new Error('写入 IndexedDB 失败。'))
          database.close()
        }
      }),
  )
}

function loadLegacyCombinations(): CombinationConfig[] | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return null
    }

    const parsed = JSON.parse(raw)
    const defaultGroup = createDefaultGroup()
    return Array.isArray(parsed)
      ? parsed.map((combination) => normalizeCombination(combination as LegacyCombinationConfig, defaultGroup.id))
      : null
  } catch {
    return null
  }
}

async function loadLegacyGroups(): Promise<CombinationGroup[] | null> {
  const stored = await readFromStore<CombinationGroup[]>(GROUPS_STORAGE_KEY)
  if (stored && stored.length > 0) {
    return stored.map((group, index) => normalizeGroup(group, `分组 ${index + 1}`))
  }

  return null
}

function loadLegacySettings(): AppSettings {
  const fallbackLuckLevels = [...DEFAULT_LUCK_LEVELS]

  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY)
    if (!raw) {
      return {
        luckLevel: DEFAULT_LUCK_LEVEL,
        luckLevels: fallbackLuckLevels,
        rewardMultiplierPercent: DEFAULT_GLOBAL_MULTIPLIER,
      }
    }

    const parsed = JSON.parse(raw) as Partial<AppSettings>
    const luckLevels = normalizeLuckLevels(parsed.luckLevels)

    return {
      luckLevel:
        typeof parsed.luckLevel === 'number' && luckLevels.includes(parsed.luckLevel)
          ? parsed.luckLevel
          : luckLevels.includes(DEFAULT_LUCK_LEVEL)
            ? DEFAULT_LUCK_LEVEL
            : luckLevels[0],
      luckLevels,
      rewardMultiplierPercent:
        typeof parsed.rewardMultiplierPercent === 'number'
          ? parsed.rewardMultiplierPercent
          : DEFAULT_GLOBAL_MULTIPLIER,
    }
  } catch {
    return {
      luckLevel: DEFAULT_LUCK_LEVEL,
      luckLevels: fallbackLuckLevels,
      rewardMultiplierPercent: DEFAULT_GLOBAL_MULTIPLIER,
    }
  }
}

export async function loadStoredCombinations(): Promise<CombinationConfig[] | null> {
  const groups = await loadStoredGroups()
  const fallbackGroupId = groups[0]?.id ?? createDefaultGroup().id
  const stored = await readFromStore<CombinationConfig[]>(STORAGE_KEY)
  if (stored) {
    return stored.map((combination) => normalizeCombination(combination as LegacyCombinationConfig, fallbackGroupId))
  }

  const legacy = loadLegacyCombinations()
  if (legacy) {
    await writeToStore(STORAGE_KEY, legacy)
    return legacy
  }

  return null
}

export function saveStoredCombinations(combinations: CombinationConfig[]) {
  return writeToStore(STORAGE_KEY, combinations)
}

export async function loadStoredGroups(): Promise<CombinationGroup[]> {
  const stored = await loadLegacyGroups()
  return stored ?? [createDefaultGroup()]
}

export function saveStoredGroups(groups: CombinationGroup[]) {
  return writeToStore(GROUPS_STORAGE_KEY, groups)
}

export async function loadStoredSettings(): Promise<AppSettings> {
  const stored = await readFromStore<AppSettings>(SETTINGS_STORAGE_KEY)
  if (stored) {
    const luckLevels = normalizeLuckLevels(stored.luckLevels)

    return {
      luckLevel:
        typeof stored.luckLevel === 'number' && luckLevels.includes(stored.luckLevel)
          ? stored.luckLevel
          : luckLevels.includes(DEFAULT_LUCK_LEVEL)
            ? DEFAULT_LUCK_LEVEL
            : luckLevels[0],
      luckLevels,
      rewardMultiplierPercent:
        typeof stored.rewardMultiplierPercent === 'number'
          ? stored.rewardMultiplierPercent
          : DEFAULT_GLOBAL_MULTIPLIER,
    }
  }

  const legacy = loadLegacySettings()
  await writeToStore(SETTINGS_STORAGE_KEY, legacy)
  return legacy
}

export function saveStoredSettings(settings: AppSettings) {
  return writeToStore(SETTINGS_STORAGE_KEY, settings)
}

function deriveLuckLevelsFromCombinations(combinations: CombinationConfig[]) {
  const maxLevel = combinations.reduce((currentMax, combination) =>
    combination.symbols.reduce((symbolMax, symbol) =>
      Object.keys(symbol.probabilityByLuck).reduce((keyMax, key) => {
        const level = Number(key)
        return Number.isInteger(level) && level > keyMax ? level : keyMax
      }, symbolMax),
      currentMax,
    ),
    0,
  )

  return Array.from({ length: maxLevel + 1 }, (_, index) => index)
}

export async function loadDefaultTemplate(): Promise<{ groups: CombinationGroup[]; combinations: CombinationConfig[]; luckLevels: number[] } | null> {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}default-template.json`)
    if (!response.ok) {
      return null
    }

    const parsed = await response.json()
    if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as ImportPayload).combinations)) {
      return null
    }

    const normalizedGroups = normalizeGroups((parsed as ImportPayload).groups)
    const fallbackGroupId = normalizedGroups[0].id
    const normalizedCombinations = (parsed as ImportPayload).combinations!.map((combination) => normalizeCombination(combination, fallbackGroupId))
    return {
      groups: normalizedGroups,
      combinations: normalizedCombinations,
      luckLevels: deriveLuckLevelsFromCombinations(normalizedCombinations),
    }
  } catch {
    return null
  }
}

export function exportCombinations(groups: CombinationGroup[], combinations: CombinationConfig[]) {
  const blob = new Blob([JSON.stringify({ groups, combinations }, null, 2)], {
    type: 'application/json',
  })

  const now = new Date()
  const timestamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-') + `-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`

  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `scritchy-combinations-${timestamp}.json`
  anchor.click()
  URL.revokeObjectURL(url)
}

export async function importCombinations(file: File): Promise<{ groups: CombinationGroup[]; combinations: CombinationConfig[] }> {
  const text = await file.text()
  const parsed = JSON.parse(text)
  if (Array.isArray(parsed)) {
    const defaultGroup = createDefaultGroup()
    return {
      groups: [defaultGroup],
      combinations: parsed.map((combination) => normalizeCombination(combination as LegacyCombinationConfig, defaultGroup.id)),
    }
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as ImportPayload).combinations)) {
    throw new Error('导入文件必须是组合数组，或包含 groups / combinations 的对象。')
  }

  const normalizedGroups = normalizeGroups((parsed as ImportPayload).groups)
  const fallbackGroupId = normalizedGroups[0].id
  return {
    groups: normalizedGroups,
    combinations: (parsed as ImportPayload).combinations!.map((combination) => normalizeCombination(combination, fallbackGroupId)),
  }
}
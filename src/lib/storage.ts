import {
  DEFAULT_CARD_LEVEL,
  DEFAULT_GLOBAL_MULTIPLIER,
  DEFAULT_LUCK_LEVEL,
  DEFAULT_LUCK_LEVELS,
  normalizeLuckLevels,
} from './gameConfig'
import type { AppSettings, CombinationConfig, LuckProbabilityMap, MatchTier, SymbolReward } from '../types'

const STORAGE_KEY = 'scritchy-combinations'
const SETTINGS_STORAGE_KEY = 'scritchy-settings'
const DATABASE_NAME = 'scritchy-db'
const DATABASE_VERSION = 1
const APP_STORE = 'app-state'

type LegacyPrizeRule = {
  id: string
  symbolId: string
  matchCount: number
  reward: number
}

type LegacySymbolConfig = {
  id: string
  name: string
  rewardMode?: 'set' | 'threshold'
  triggerThreshold?: number | null
  probabilityInput?: string
  probabilityByLuck?: LuckProbabilityMap
  rewards?: SymbolReward[]
}

type LegacyCombinationConfig = {
  id: string
  name: string
  enabled?: boolean
  cost: number
  scratchCount: number
  cardLevel?: number
  symbols: LegacySymbolConfig[]
  tiers?: MatchTier[]
  rules?: LegacyPrizeRule[]
}

function createId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
}

function createDefaultProbabilityMap(probabilityInput = '0') {
  return Object.fromEntries(DEFAULT_LUCK_LEVELS.map((level) => [String(level), probabilityInput]))
}

function normalizeProbabilityMap(symbol: LegacySymbolConfig) {
  return {
    ...createDefaultProbabilityMap(symbol.probabilityInput ?? '0'),
    ...(symbol.probabilityByLuck ?? {}),
  }
}

function normalizeTriggerThreshold(symbol: LegacySymbolConfig, scratchCount: number) {
  if (Number.isInteger(symbol.triggerThreshold) && (symbol.triggerThreshold ?? 0) >= 1) {
    return Math.min(symbol.triggerThreshold as number, scratchCount)
  }

  if (symbol.rewardMode === 'threshold') {
    return 1
  }

  return null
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
    enabled: typeof combination.enabled === 'boolean' ? combination.enabled : true,
    cost: combination.cost,
    scratchCount: combination.scratchCount,
    cardLevel:
      Number.isInteger(combination.cardLevel) && (combination.cardLevel ?? -1) >= 0
        ? (combination.cardLevel as number)
        : DEFAULT_CARD_LEVEL,
    tiers: fallbackTiers,
    symbols: combination.symbols.map((symbol) => ({
      id: symbol.id,
      name: symbol.name,
      triggerThreshold: normalizeTriggerThreshold(symbol, combination.scratchCount),
      probabilityByLuck: normalizeProbabilityMap(symbol),
      rewards: normalizeSymbolRewards(symbol, fallbackTiers, legacyRules),
    })),
  }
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
    return Array.isArray(parsed)
      ? parsed.map((combination) => normalizeCombination(combination as LegacyCombinationConfig))
      : null
  } catch {
    return null
  }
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
  const stored = await readFromStore<CombinationConfig[]>(STORAGE_KEY)
  if (stored) {
    return stored.map((combination) => normalizeCombination(combination as LegacyCombinationConfig))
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
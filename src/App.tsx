import { startTransition, useEffect, useId, useRef, useState } from 'react'
import './App.css'
import {
  DEFAULT_CARD_LEVEL,
  DEFAULT_LUCK_LEVEL,
  DEFAULT_LUCK_LEVELS,
  createDefaultCardLevelRules,
  getCardLevelRewardPercent,
  getLuckLevelLabel,
  normalizeCardLevelRules,
} from './lib/gameConfig'
import { calculateCombination, formatCurrency, formatPercent } from './lib/scratcher'
import {
  exportCombinations,
  importCombinations,
  loadStoredCombinations,
  loadStoredSettings,
  saveStoredCombinations,
  saveStoredSettings,
} from './lib/storage'
import type { AppSettings, CalculationResult, CombinationConfig, LuckProbabilityMap, MatchTier, SymbolConfig } from './types'

function createId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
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
  rewards?: number[],
): SymbolConfig {
  return {
    id: createId('symbol'),
    name,
    probabilityByLuck,
    rewards: tiers.map((tier, index) => ({
      tierId: tier.id,
      reward: rewards?.[index] ?? 0,
    })),
  }
}

function createExamples(luckLevels = DEFAULT_LUCK_LEVELS): CombinationConfig[] {
  const baseTiers = [createTier(1), createTier(2), createTier(3)]
  const teamTiers = [createTier(2), createTier(3)]

  const apple = createSymbol('苹果', createProbabilityMap(luckLevels, '38', { 1: '34', 2: '36', 4: '40', 5: '42' }), baseTiers, [2, 8, 40])
  const star = createSymbol('星星', createProbabilityMap(luckLevels, '34', { 1: '36', 2: '35', 4: '33', 5: '32' }), baseTiers, [-1, 12, 55])
  const bell = createSymbol('铃铛', createProbabilityMap(luckLevels, '28', { 1: '30', 2: '29', 4: '27', 5: '26' }), baseTiers, [0, 16, 60])

  const coin = createSymbol('金币', createProbabilityMap(luckLevels, '42.2', { 1: '39', 2: '40.6', 4: '43.8', 5: '45.4' }), teamTiers, [6, 18])
  const clover = createSymbol('四叶草', createProbabilityMap(luckLevels, '32.8', { 1: '35', 2: '33.9', 4: '31.7', 5: '30.6' }), teamTiers, [9, 28])
  const crown = createSymbol('皇冠', createProbabilityMap(luckLevels, '25', { 1: '26', 2: '25.5', 4: '24.5', 5: '24' }), teamTiers, [-4, 66])

  return [
    {
      id: createId('combo'),
      name: '三格基础卡',
      cost: 8,
      scratchCount: 3,
      cardLevel: 1,
      tiers: baseTiers,
      symbols: [apple, star, bell],
    },
    {
      id: createId('combo'),
      name: '六格组队卡',
      cost: 20,
      scratchCount: 6,
      cardLevel: 2,
      tiers: teamTiers,
      symbols: [coin, clover, crown],
    },
  ]
}

function createBlankCombination(luckLevels: number[]): CombinationConfig {
  const tiers = [createTier(2), createTier(3)]
  const apple = createSymbol('苹果', createProbabilityMap(luckLevels, '40'), tiers, [10, 25])
  const star = createSymbol('星星', createProbabilityMap(luckLevels, '35'), tiers, [6, 18])
  const diamond = createSymbol('钻石', createProbabilityMap(luckLevels, '25'), tiers, [-3, 40])

  return {
    id: createId('combo'),
    name: '新组合',
    cost: 10,
    scratchCount: 4,
    cardLevel: DEFAULT_CARD_LEVEL,
    tiers,
    symbols: [apple, star, diamond],
  }
}

function cloneCombination(combination: CombinationConfig): CombinationConfig {
  const tierMap = new Map<string, string>()
  const tiers = combination.tiers.map((tier) => {
    const nextId = createId('tier')
    tierMap.set(tier.id, nextId)
    return { ...tier, id: nextId }
  })

  const symbols = combination.symbols.map((symbol) => ({
    ...symbol,
    id: createId('symbol'),
    probabilityByLuck: { ...symbol.probabilityByLuck },
    rewards: symbol.rewards.map((rewardEntry) => ({
      tierId: tierMap.get(rewardEntry.tierId) ?? tiers[0].id,
      reward: rewardEntry.reward,
    })),
  }))

  return {
    ...combination,
    id: createId('combo'),
    name: `${combination.name} 副本`,
    tiers,
    symbols,
  }
}

function createDefaultRewardEntries(tiers: MatchTier[]) {
  return tiers.map((tier) => ({ tierId: tier.id, reward: 0 }))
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

function shiftLuckLevel(luckLevels: number[], currentLevel: number, delta: -1 | 1) {
  const currentIndex = Math.max(0, luckLevels.indexOf(currentLevel))
  const nextIndex = Math.min(luckLevels.length - 1, Math.max(0, currentIndex + delta))
  return luckLevels[nextIndex]
}

function getMaxCardLevel(combinations: CombinationConfig[]) {
  return combinations.reduce((maxLevel, combination) => Math.max(maxLevel, combination.cardLevel), DEFAULT_CARD_LEVEL)
}

function syncCombinationsToCardLevelRules(combinations: CombinationConfig[], maxCardLevel: number) {
  return combinations.map((combination) => ({
    ...combination,
    cardLevel: Math.min(Math.max(combination.cardLevel, DEFAULT_CARD_LEVEL), maxCardLevel),
  }))
}

function buildSymbolRowTemplate(tierCount: number) {
  return `1.2fr minmax(120px, 0.9fr) repeat(${tierCount}, minmax(110px, 0.8fr)) auto`
}

type ComboBadge = {
  label: string
  tone: 'neutral' | 'good' | 'warn' | 'bad'
}

function getCombinationBadges(combination: CombinationConfig, result: CalculationResult): ComboBadge[] {
  if (!result.valid) {
    return [{ label: '待校验', tone: 'warn' }]
  }

  const hasPenalty = combination.symbols.some((symbol) => symbol.rewards.some((rewardEntry) => rewardEntry.reward < 0))
  const lossProbability = result.payoutDistribution
    .filter((bucket) => bucket.reward - combination.cost < 0)
    .reduce((sum, bucket) => sum + bucket.probability, 0)
  const penaltyHitProbability = result.payoutDistribution
    .filter((bucket) => bucket.reward < 0)
    .reduce((sum, bucket) => sum + bucket.probability, 0)
  const volatilityRatio = combination.cost > 0 ? result.maxReward / combination.cost : result.maxReward

  let riskLabel = '低风险'
  let riskTone: ComboBadge['tone'] = 'good'

  if (lossProbability >= 0.75 || penaltyHitProbability >= 0.18 || volatilityRatio >= 5) {
    riskLabel = '高风险'
    riskTone = 'bad'
  } else if (lossProbability >= 0.45 || penaltyHitProbability >= 0.06 || volatilityRatio >= 2.5) {
    riskLabel = '中风险'
    riskTone = 'warn'
  }

  const badges: ComboBadge[] = [{ label: riskLabel, tone: riskTone }]
  badges.push({
    label: result.expectedNet >= 0 ? '正期望' : '负期望',
    tone: result.expectedNet >= 0 ? 'good' : 'bad',
  })

  if (hasPenalty) {
    badges.push({ label: '含扣钱项', tone: 'warn' })
  }

  return badges
}

function App() {
  const fileInputId = useId()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [notice, setNotice] = useState('')
  const [combinations, setCombinations] = useState<CombinationConfig[]>(createExamples())
  const [settings, setSettings] = useState<AppSettings>({
    luckLevel: DEFAULT_LUCK_LEVEL,
    luckLevels: [...DEFAULT_LUCK_LEVELS],
    cardLevelRules: createDefaultCardLevelRules(),
    rewardMultiplierPercent: 0,
  })
  const [expandedCombinationId, setExpandedCombinationId] = useState<string | null>(null)
  const [editingLuckLevel, setEditingLuckLevel] = useState<number>(DEFAULT_LUCK_LEVEL)
  const [hasHydrated, setHasHydrated] = useState(false)

  useEffect(() => {
    let disposed = false

    const hydrate = async () => {
      const [storedCombinations, storedSettings] = await Promise.all([
        loadStoredCombinations(),
        loadStoredSettings(),
      ])

      if (disposed) {
        return
      }

      const nextCombinations = syncCombinationsToLuckLevels(storedCombinations ?? createExamples(storedSettings.luckLevels), storedSettings.luckLevels)
      const nextSettings = {
        ...storedSettings,
        cardLevelRules: normalizeCardLevelRules(storedSettings.cardLevelRules, getMaxCardLevel(nextCombinations)),
      }

      setCombinations(nextCombinations)
      setSettings(nextSettings)
      setEditingLuckLevel(storedSettings.luckLevel)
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

    void saveStoredCombinations(combinations)
  }, [combinations, hasHydrated])

  useEffect(() => {
    if (!hasHydrated) {
      return
    }

    void saveStoredSettings(settings)
  }, [settings, hasHydrated])

  useEffect(() => {
    if (combinations.length === 0) {
      setExpandedCombinationId(null)
      return
    }

    setExpandedCombinationId((current) => {
      if (current && combinations.some((combination) => combination.id === current)) {
        return current
      }

      return null
    })
  }, [combinations])

  const results = combinations.map((combination) => ({
    combination,
    result: calculateCombination(combination, {
      luckLevel: settings.luckLevel,
      cardLevelRules: settings.cardLevelRules,
      rewardMultiplierPercent: settings.rewardMultiplierPercent,
    }),
  }))

  const validResults = results.filter((entry) => entry.result.valid)
  const bestNet = [...validResults].sort((left, right) => right.result.expectedNet - left.result.expectedNet)[0]
  const bestRoi = [...validResults].sort((left, right) => right.result.roi - left.result.roi)[0]
  const maxCardLevel = settings.cardLevelRules[settings.cardLevelRules.length - 1]?.level ?? DEFAULT_CARD_LEVEL

  const updateCombination = (combinationId: string, updater: (current: CombinationConfig) => CombinationConfig) => {
    setCombinations((current) => current.map((combination) => (combination.id === combinationId ? updater(combination) : combination)))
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

  const shiftGlobalMultiplier = (delta: number) => {
    setSettings((current) => ({
      ...current,
      rewardMultiplierPercent: Math.max(-100, Number((current.rewardMultiplierPercent + delta).toFixed(2))),
    }))
  }

  const addCardLevelRule = () => {
    setSettings((current) => ({
      ...current,
      cardLevelRules: normalizeCardLevelRules(current.cardLevelRules, current.cardLevelRules.length + 1),
    }))
  }

  const removeCardLevelRule = () => {
    if (settings.cardLevelRules.length <= 1) {
      return
    }

    const nextCardLevelRules = settings.cardLevelRules.slice(0, -1)
    const maxCardLevel = nextCardLevelRules[nextCardLevelRules.length - 1].level

    setCombinations((current) => syncCombinationsToCardLevelRules(current, maxCardLevel))
    setSettings((current) => ({
      ...current,
      cardLevelRules: nextCardLevelRules,
    }))
  }

  const updateCardLevelRule = (level: number, rewardMultiplierPercent: number) => {
    setSettings((current) => ({
      ...current,
      cardLevelRules: current.cardLevelRules.map((rule) =>
        rule.level === level ? { ...rule, rewardMultiplierPercent } : rule,
      ),
    }))
  }

  const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) {
      return
    }

    try {
      const imported = await importCombinations(file)
      startTransition(() => {
        const nextCombinations = syncCombinationsToLuckLevels(imported, settings.luckLevels)
        const nextCardLevelRules = normalizeCardLevelRules(settings.cardLevelRules, getMaxCardLevel(nextCombinations))

        setCombinations(nextCombinations)
        setSettings((current) => ({
          ...current,
          cardLevelRules: nextCardLevelRules,
        }))
        setExpandedCombinationId(null)
        setNotice(`已导入 ${imported.length} 个组合。`)
      })
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '导入失败，请检查 JSON 文件格式。')
    } finally {
      event.target.value = ''
    }
  }

  return (
    <main className="app-shell">
      <section className="global-controls">
        <article className="global-control-card">
          <span>全局运气等级</span>
          <div className="stepper-row luck-stepper">
            <button
              className="secondary-button small stepper-button"
              onClick={() => shiftGlobalLuckLevel(-1)}
              disabled={settings.luckLevel === settings.luckLevels[0]}
            >
              ←
            </button>
            <div className="luck-display" aria-live="polite">
              <strong>{getLuckLevelLabel(settings.luckLevel)}</strong>
              <div className="luck-meter" aria-hidden="true">
                {settings.luckLevels.map((level) => (
                  <span key={level} className={level <= settings.luckLevel ? 'is-filled' : ''} />
                ))}
              </div>
            </div>
            <button
              className="secondary-button small stepper-button"
              onClick={() => shiftGlobalLuckLevel(1)}
              disabled={settings.luckLevel === settings.luckLevels[settings.luckLevels.length - 1]}
            >
              →
            </button>
          </div>
          <div className="level-actions">
            <button className="secondary-button small" onClick={removeLuckLevel} disabled={settings.luckLevels.length <= 1}>
              删去最高等级
            </button>
            <button className="secondary-button small" onClick={addLuckLevel}>
              新增一级
            </button>
          </div>
          <small>当前共 {settings.luckLevels.length} 个可编辑运气等级，所有组合的收益、风险和对比都按当前等级计算。</small>
        </article>
        <article className="global-control-card">
          <span>全局倍率</span>
          <div className="stepper-row multiplier-row">
            <button className="secondary-button small" onClick={() => shiftGlobalMultiplier(-5)}>
              -5%
            </button>
            <input
              type="number"
              step="0.1"
              value={settings.rewardMultiplierPercent}
              onChange={(event) =>
                setSettings((current) => ({
                  ...current,
                  rewardMultiplierPercent: Number(event.target.value),
                }))
              }
            />
            <button className="secondary-button small" onClick={() => shiftGlobalMultiplier(5)}>
              +5%
            </button>
          </div>
          <small>倍率只放大奖惩，不影响成本。例如 45 表示所有奖惩额外增加 45%。</small>
        </article>
        <article className="global-control-card">
          <span>卡面等级规则</span>
          <div className="card-level-rule-list">
            {settings.cardLevelRules.map((rule) => (
              <label key={rule.level} className="card-level-rule-row">
                <strong>Lv {rule.level}</strong>
                <input
                  type="number"
                  step="0.1"
                  value={rule.rewardMultiplierPercent}
                  onChange={(event) => updateCardLevelRule(rule.level, Number(event.target.value))}
                />
                <small>%</small>
              </label>
            ))}
          </div>
          <div className="level-actions">
            <button className="secondary-button small" onClick={removeCardLevelRule} disabled={settings.cardLevelRules.length <= 1}>
              删去最高卡面等级
            </button>
            <button className="secondary-button small" onClick={addCardLevelRule}>
              新增卡面等级
            </button>
          </div>
          <small>这里定义每个卡面等级对应的奖惩增幅，组合里的卡面等级会直接引用这套规则。</small>
        </article>
      </section>

      <section className="hero-panel">
        <div>
          <span className="eyebrow">Scritchy</span>
          <h1>刮刮乐模拟器收益期望计算器</h1>
          <p className="hero-copy">
            顶部控制全局运气等级和倍率；每个组合单独维护卡面等级。收益显示统一按当前全局运气等级、组合卡面等级和全局倍率计算，其中倍率只影响奖惩，不影响成本。
          </p>
        </div>
        <div className="hero-stats">
          <article>
            <span>组合数量</span>
            <strong>{combinations.length}</strong>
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

      <section className="toolbar">
        <div className="toolbar-group">
          <button
            className="primary-button"
            onClick={() => {
              const nextCombination = createBlankCombination(settings.luckLevels)
              setCombinations((current) => [...current, nextCombination])
              setExpandedCombinationId(nextCombination.id)
            }}
          >
            新增组合
          </button>
          <button
            className="secondary-button"
            onClick={() => {
              setCombinations(createExamples(settings.luckLevels))
              setExpandedCombinationId(null)
            }}
          >
            重置示例
          </button>
        </div>
        <div className="toolbar-group">
          <button className="secondary-button" onClick={() => exportCombinations(combinations)}>
            导出 JSON
          </button>
          <button className="secondary-button" onClick={() => fileInputRef.current?.click()}>
            导入 JSON
          </button>
          <input id={fileInputId} ref={fileInputRef} type="file" accept="application/json" onChange={handleImport} hidden />
        </div>
      </section>

      {notice ? <p className="notice-banner">{notice}</p> : null}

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
                <th>组合</th>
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
                <tr key={combination.id} className={!result.valid ? 'is-invalid' : ''}>
                  <td>{combination.name}</td>
                  <td>{formatCurrency(combination.cost)}</td>
                  <td>Lv {combination.cardLevel}</td>
                  <td>{combination.scratchCount}</td>
                  <td className={result.expectedGross >= 0 ? 'positive' : 'negative'}>{result.valid ? formatCurrency(result.expectedGross) : '待修正'}</td>
                  <td className={result.expectedNet >= 0 ? 'positive' : 'negative'}>{result.valid ? formatCurrency(result.expectedNet) : '待修正'}</td>
                  <td className={result.roi >= 0 ? 'positive' : 'negative'}>{result.valid ? formatPercent(result.roi) : '待修正'}</td>
                  <td>{result.valid ? formatCurrency(result.maxReward) : '待修正'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="cards-grid">
        {results.map(({ combination, result }) => (
          <article key={combination.id} className="combo-card">
            <div className="combo-summary">
              <div className="summary-main">
                <span className="card-tag">组合编辑</span>
                <h2>{combination.name || '未命名组合'}</h2>
                <p className="summary-copy">{combination.scratchCount} 格 · {combination.symbols.length} 个符号 · {combination.tiers.length} 个固定档位 · 当前按 {getLuckLevelLabel(settings.luckLevel)}</p>
                <div className="summary-badges">
                  {getCombinationBadges(combination, result).map((badge) => (
                    <span key={`${combination.id}-${badge.label}`} className={`summary-badge tone-${badge.tone}`}>
                      {badge.label}
                    </span>
                  ))}
                </div>
                {!result.valid ? <p className="summary-warning">有 {result.issues.length} 个校验问题待修正</p> : null}
              </div>
              <div className="summary-side">
                <div className="summary-level-strip">
                  <div>
                    <span>卡面等级</span>
                    <small>当前 Lv {combination.cardLevel} 对应 {getCardLevelRewardPercent(settings.cardLevelRules, combination.cardLevel)}% 奖惩增幅</small>
                  </div>
                  <div className="stepper-row small-stepper">
                    <button className="secondary-button small" onClick={() => updateCombination(combination.id, (current) => ({ ...current, cardLevel: Math.max(1, current.cardLevel - 1) }))} disabled={combination.cardLevel <= 1}>
                      -
                    </button>
                    <strong>Lv {combination.cardLevel}</strong>
                    <button className="secondary-button small" onClick={() => updateCombination(combination.id, (current) => ({ ...current, cardLevel: Math.min(maxCardLevel, current.cardLevel + 1) }))} disabled={combination.cardLevel >= maxCardLevel}>
                      +
                    </button>
                  </div>
                </div>
                <div className="summary-metrics">
                  <article>
                    <span>成本</span>
                    <strong>{formatCurrency(combination.cost)}</strong>
                  </article>
                  <article>
                    <span>期望净收益</span>
                    <strong className={result.expectedNet >= 0 ? 'positive' : 'negative'}>{result.valid ? formatCurrency(result.expectedNet) : '待修正'}</strong>
                  </article>
                  <article>
                    <span>ROI</span>
                    <strong className={result.roi >= 0 ? 'positive' : 'negative'}>{result.valid ? formatPercent(result.roi) : '待修正'}</strong>
                  </article>
                  <article>
                    <span>单次最高结果</span>
                    <strong className={result.maxReward >= 0 ? 'positive' : 'negative'}>{result.valid ? formatCurrency(result.maxReward) : '待修正'}</strong>
                  </article>
                </div>
                <div className="card-actions compact-actions">
                  <button className="secondary-button small" onClick={() => setExpandedCombinationId((current) => current === combination.id ? null : combination.id)}>
                    {expandedCombinationId === combination.id ? '完成编辑' : '编辑'}
                  </button>
                  <button
                    className="text-button"
                    onClick={() => {
                      const clonedCombination = cloneCombination(combination)
                      setCombinations((current) => [...current, clonedCombination])
                      setExpandedCombinationId(clonedCombination.id)
                    }}
                  >
                    复制
                  </button>
                  <button
                    className="text-button danger"
                    onClick={() => {
                      if (combinations.length === 1) {
                        return
                      }

                      setCombinations((current) => current.filter((entry) => entry.id !== combination.id))
                      if (expandedCombinationId === combination.id) {
                        setExpandedCombinationId(null)
                      }
                    }}
                  >
                    删除
                  </button>
                </div>
              </div>
            </div>

            {expandedCombinationId === combination.id ? (
              <div className="combo-editor-body">
                <div className="field-grid base-grid compact-grid">
                  <label>
                    <span>组合名称</span>
                    <input value={combination.name} onChange={(event) => updateCombination(combination.id, (current) => ({ ...current, name: event.target.value }))} />
                  </label>
                  <label>
                    <span>购卡成本</span>
                    <input type="number" min="0" step="0.01" value={combination.cost} onChange={(event) => updateCombination(combination.id, (current) => ({ ...current, cost: Number(event.target.value) }))} />
                  </label>
                  <label>
                    <span>卡面数量</span>
                    <input type="number" min="1" step="1" value={combination.scratchCount} onChange={(event) => updateCombination(combination.id, (current) => ({ ...current, scratchCount: Number(event.target.value) }))} />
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
                        updateCombination(combination.id, (current) => {
                          const nextTier = createTier(Math.min(current.scratchCount, Math.max(...current.tiers.map((tier) => tier.matchCount), 1) + 1))

                          return {
                            ...current,
                            tiers: [...current.tiers, nextTier],
                            symbols: current.symbols.map((symbol) => ({
                              ...symbol,
                              rewards: [...symbol.rewards, { tierId: nextTier.id, reward: 0 }],
                            })),
                          }
                        })
                      }
                    >
                      新增档位
                    </button>
                  </div>
                  <div className="tier-list">
                    {combination.tiers.map((tier) => (
                      <div key={tier.id} className="tier-item">
                        <label>
                          <span>相同图案数量</span>
                          <input type="number" min="1" step="1" value={tier.matchCount} onChange={(event) => updateCombination(combination.id, (current) => ({ ...current, tiers: current.tiers.map((entry) => entry.id === tier.id ? { ...entry, matchCount: Number(event.target.value) } : entry) }))} />
                        </label>
                        <button
                          className="text-button danger"
                          onClick={() =>
                            updateCombination(combination.id, (current) => {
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
                    <div className="luck-editor-strip">
                      {settings.luckLevels.map((level) => (
                        <button key={level} className={`secondary-button small ${editingLuckLevel === level ? 'is-active' : ''}`} onClick={() => setEditingLuckLevel(level)}>
                          {getLuckLevelLabel(level)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="section-header subtle-header">
                    <div>
                      <p>当前正在编辑 {getLuckLevelLabel(editingLuckLevel)} 的概率。支持 0 到 100 的小数，例如 42.2 表示 42.2%。</p>
                    </div>
                    <button
                      className="secondary-button small"
                      onClick={() =>
                        updateCombination(combination.id, (current) => ({
                          ...current,
                          symbols: [
                            ...current.symbols,
                            {
                              id: createId('symbol'),
                              name: `符号${current.symbols.length + 1}`,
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
                    <div className="editor-row editor-head dynamic-row" style={{ gridTemplateColumns: buildSymbolRowTemplate(combination.tiers.length) }}>
                      <span>名称</span>
                      <span>{getLuckLevelLabel(editingLuckLevel)} 概率</span>
                      {combination.tiers.map((tier) => (
                        <span key={tier.id}>{tier.matchCount} 个相同</span>
                      ))}
                      <span>操作</span>
                    </div>
                    {combination.symbols.map((symbol) => (
                      <div key={symbol.id} className="editor-row dynamic-row" style={{ gridTemplateColumns: buildSymbolRowTemplate(combination.tiers.length) }}>
                        <input value={symbol.name} onChange={(event) => updateCombination(combination.id, (current) => ({ ...current, symbols: current.symbols.map((entry) => entry.id === symbol.id ? { ...entry, name: event.target.value } : entry) }))} />
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={symbol.probabilityByLuck[String(editingLuckLevel)] ?? '0'}
                          placeholder="例如 42.2"
                          onChange={(event) =>
                            updateCombination(combination.id, (current) => ({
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
                        {combination.tiers.map((tier) => {
                          const rewardEntry = symbol.rewards.find((entry) => entry.tierId === tier.id)

                          return (
                            <input
                              key={`${symbol.id}-${tier.id}`}
                              type="number"
                              step="0.01"
                              value={rewardEntry?.reward ?? 0}
                              onChange={(event) =>
                                updateCombination(combination.id, (current) => ({
                                  ...current,
                                  symbols: current.symbols.map((entry) => {
                                    if (entry.id !== symbol.id) {
                                      return entry
                                    }

                                    return {
                                      ...entry,
                                      rewards: entry.rewards.map((reward) => reward.tierId === tier.id ? { ...reward, reward: Number(event.target.value) } : reward),
                                    }
                                  }),
                                }))
                              }
                            />
                          )
                        })}
                        <button
                          className="text-button danger"
                          onClick={() =>
                            updateCombination(combination.id, (current) => {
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
                      <p>当前按 {getLuckLevelLabel(settings.luckLevel)}、卡面等级 Lv {combination.cardLevel} 和全局倍率 {settings.rewardMultiplierPercent}% 计算。</p>
                    </div>
                    <span className="chip">状态数 {result.stateCount.toLocaleString()}</span>
                  </div>

                  {result.valid ? (
                    <>
                      <div className="result-grid">
                        <article>
                          <span>期望奖惩</span>
                          <strong className={result.expectedGross >= 0 ? 'positive' : 'negative'}>{formatCurrency(result.expectedGross)}</strong>
                        </article>
                        <article>
                          <span>期望净收益</span>
                          <strong className={result.expectedNet >= 0 ? 'positive' : 'negative'}>{formatCurrency(result.expectedNet)}</strong>
                        </article>
                        <article>
                          <span>ROI</span>
                          <strong className={result.roi >= 0 ? 'positive' : 'negative'}>{formatPercent(result.roi)}</strong>
                        </article>
                        <article>
                          <span>最高单次结果</span>
                          <strong>{formatCurrency(result.maxReward)}</strong>
                        </article>
                      </div>

                      <div className="details-grid">
                        <div>
                          <h4>规则贡献</h4>
                          <ul className="detail-list">
                            {result.ruleSummaries.map((summary) => (
                              <li key={summary.ruleId}>
                                <span>{summary.label}</span>
                                <strong>{formatCurrency(summary.expectedContribution)}</strong>
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <h4>结果分布</h4>
                          <ul className="detail-list">
                            {result.payoutDistribution.map((bucket) => (
                              <li key={`${combination.id}-${bucket.reward}`}>
                                <span>{formatCurrency(bucket.reward)}</span>
                                <strong>{formatPercent(bucket.probability)}</strong>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="issues-panel">
                      <h4>当前组合无法计算</h4>
                      <ul>
                        {result.issues.map((issue) => (
                          <li key={issue}>{issue}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              </div>
            ) : null}
          </article>
        ))}
      </section>
    </main>
  )
}

export default App

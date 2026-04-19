import { calculateCombinationCached } from '../lib/scratcher'
import type { CalculationDetailLevel, CalculationResult, CombinationConfig } from '../types'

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

self.addEventListener('message', (event: MessageEvent<CalculationWorkerRequest>) => {
  const { requestId, cacheKey, config, options } = event.data
  const result = calculateCombinationCached(config, options)
  const payload: CalculationWorkerResponse = {
    requestId,
    cacheKey,
    result,
  }

  self.postMessage(payload)
})

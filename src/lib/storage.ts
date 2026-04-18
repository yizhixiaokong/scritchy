import type { CombinationConfig } from '../types'

const STORAGE_KEY = 'scritchy-combinations'

export function loadStoredCombinations(): CombinationConfig[] | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return null
    }
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function saveStoredCombinations(combinations: CombinationConfig[]) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(combinations))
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
  return parsed
}
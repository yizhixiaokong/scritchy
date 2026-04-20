import Decimal from 'decimal.js'
import type { AmountUnit } from '../types'

Decimal.set({
  precision: 80,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -1000,
  toExpPos: 1000,
})

const AMOUNT_UNIT_SCALE_MAP: Record<AmountUnit, string> = {
  base: '1',
  K: '1000',
  M: '1000000',
  B: '1000000000',
  T: '1000000000000',
  Qa: '1000000000000000',
  Qi: '1000000000000000000',
  Sx: '1000000000000000000000',
  Sp: '1000000000000000000000000',
  Oc: '1000000000000000000000000000',
  No: '1000000000000000000000000000000',
  Dc: '1000000000000000000000000000000000',
  Ud: '1000000000000000000000000000000000000',
}

function toDecimal(value: Decimal.Value) {
  return value instanceof Decimal ? value : new Decimal(value)
}

function trimTrailingZeros(value: string) {
  return value.replace(/\.0+$|(\.\d*[1-9])0+$/, '$1')
}

function addGrouping(integerPart: string) {
  return integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function formatPlainCurrency(value: Decimal.Value, maximumFractionDigits = 2) {
  const decimalValue = toDecimal(value)
  const sign = decimalValue.isNegative() ? '-' : ''
  const rounded = decimalValue.abs().toDecimalPlaces(maximumFractionDigits)
  const fixed = trimTrailingZeros(rounded.toFixed(maximumFractionDigits))
  const [integerPart, fractionPart] = fixed.split('.')

  return `${sign}$${addGrouping(integerPart)}${fractionPart ? `.${fractionPart}` : ''}`
}

export function normalizeStoredDecimal(value: unknown, fallback = '0') {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return fallback
  }

  try {
    const decimalValue = toDecimal(value)
    return decimalValue.isZero() ? '0' : decimalValue.toFixed()
  } catch {
    return fallback
  }
}

export function isValidStoredDecimal(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return false
  }

  try {
    const decimalValue = toDecimal(value)
    return decimalValue.isFinite()
  } catch {
    return false
  }
}

export function compareDecimalValues(left: Decimal.Value, right: Decimal.Value) {
  return toDecimal(left).cmp(toDecimal(right))
}

export function decimalToApproxNumber(value: Decimal.Value) {
  return toDecimal(value).toNumber()
}

export function getAmountUnitScale(unit: AmountUnit) {
  return decimalToApproxNumber(AMOUNT_UNIT_SCALE_MAP[unit])
}

export function convertUnitInputToStoredValue(input: string, unit: AmountUnit) {
  const normalized = input.trim()
  if (!normalized) {
    return null
  }

  try {
    const decimalValue = toDecimal(normalized)
    return decimalValue.mul(AMOUNT_UNIT_SCALE_MAP[unit]).toFixed()
  } catch {
    return null
  }
}

export function convertStoredValueToUnitInput(value: Decimal.Value, unit: AmountUnit) {
  const decimalValue = toDecimal(value)
  return trimTrailingZeros(decimalValue.div(AMOUNT_UNIT_SCALE_MAP[unit]).toFixed(12))
}

export function formatCompactCurrency(value: Decimal.Value) {
  const decimalValue = toDecimal(value)
  const absoluteValue = decimalValue.abs()
  const sign = decimalValue.isNegative() ? '-' : ''

  const compactUnits = [
    { threshold: '1000000000000000000000000000000000000', suffix: 'Ud' },
    { threshold: '1000000000000000000000000000000000', suffix: 'Dc' },
    { threshold: '1000000000000000000000000000000', suffix: 'No' },
    { threshold: '1000000000000000000000000000', suffix: 'Oc' },
    { threshold: '1000000000000000000000000', suffix: 'Sp' },
    { threshold: '1000000000000000000000', suffix: 'Sx' },
    { threshold: '1000000000000000000', suffix: 'Qi' },
    { threshold: '1000000000000000', suffix: 'Qa' },
    { threshold: '1000000000000', suffix: 'T' },
    { threshold: '1000000000', suffix: 'B' },
    { threshold: '1000000', suffix: 'M' },
    { threshold: '1000', suffix: 'K' },
  ]

  const unit = compactUnits.find((entry) => absoluteValue.greaterThanOrEqualTo(entry.threshold))
  if (!unit) {
    return formatPlainCurrency(decimalValue)
  }

  const scaledValue = absoluteValue.div(unit.threshold)
  const fractionDigits = scaledValue.greaterThanOrEqualTo(100) ? 0 : scaledValue.greaterThanOrEqualTo(10) ? 1 : 2
  return `${sign}$${trimTrailingZeros(scaledValue.toFixed(fractionDigits))}${unit.suffix}`
}

export function formatCurrency(value: Decimal.Value) {
  const fullCurrency = formatPlainCurrency(value)
  const compactCurrency = formatCompactCurrency(value)

  return compactCurrency === fullCurrency
    ? fullCurrency
    : `${fullCurrency} (${compactCurrency})`
}

export function formatCurrencyByUnit(value: Decimal.Value, unit: AmountUnit) {
  if (unit === 'base') {
    return formatCurrency(value)
  }

  const scaledValue = toDecimal(value).div(AMOUNT_UNIT_SCALE_MAP[unit])
  const sign = scaledValue.isNegative() ? '-' : ''
  const absoluteScaledValue = scaledValue.abs()
  const fractionDigits = absoluteScaledValue.greaterThanOrEqualTo(100) ? 0 : absoluteScaledValue.greaterThanOrEqualTo(10) ? 1 : 2
  const shortValue = `${sign}$${trimTrailingZeros(absoluteScaledValue.toFixed(fractionDigits))}${unit}`
  const compactValue = formatCompactCurrency(value)

  return compactValue === shortValue
    ? shortValue
    : `${shortValue} (${compactValue})`
}
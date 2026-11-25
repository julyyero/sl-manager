import type { Side } from './types'

export const MAX_DISTANCE = 0.5
export const STEP_PCT = 0.0025
export const ALERT_PCT = 0.015

export const round2 = (n: number) => Math.round(n * 100) / 100

export function stopBounds(side: Side, current: number): { min: number; max: number } {
  if (side === 'LONG') {
    return { min: Math.max(0.01, round2(current * (1 - MAX_DISTANCE) + 0.005)), max: round2(current - 0.01) }
  }
  return { min: round2(current + 0.01), max: round2(current * (1 + MAX_DISTANCE) - 0.005) }
}

export function validateStop(side: Side, current: number, price: number): string | null {
  if (!Number.isFinite(price) || price <= 0) return 'Stop price must be positive'
  if (round2(price) !== price) return 'Stop price must have at most 2 decimals'
  if (side === 'LONG' && price >= current) return `Stop must be below current price $${current.toFixed(2)}`
  if (side === 'SHORT' && price <= current) return `Stop must be above current price $${current.toFixed(2)}`
  if (Math.abs(price - current) / current > MAX_DISTANCE) return 'Stop is more than 50% away from price'
  return null
}

export function stepSize(current: number): number {
  return Math.max(0.01, round2(current * STEP_PCT))
}

export function defaultStop(side: Side, current: number): number {
  return round2(side === 'LONG' ? current * 0.98 : current * 1.02)
}

export function isNearStop(side: Side, current: number, stop: number | null): boolean {
  if (stop === null) return false
  return side === 'LONG' ? current < stop * (1 + ALERT_PCT) : current > stop * (1 - ALERT_PCT)
}

export function pickTightestStop<T extends { price: number }>(stops: T[], current: number): T | null {
  if (stops.length === 0) return null
  return stops.reduce((best, s) => (Math.abs(s.price - current) < Math.abs(best.price - current) ? s : best))
}

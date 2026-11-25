import type { Side, TickRule } from './types'

export const MAX_DISTANCE = 0.5
export const STEP_PCT = 0.0025
export const ALERT_PCT = 0.015

export const CENT_RULES: TickRule[] = [{ lowerEdge: 0, increment: 0.01 }]

export const round2 = (n: number) => Math.round(n * 100) / 100

const clean = (n: number) => Number(n.toFixed(6))

export function tickAt(price: number, rules: TickRule[] = CENT_RULES): number {
  let tick = rules[0]?.increment ?? 0.01
  for (const r of rules) if (price >= r.lowerEdge) tick = r.increment
  return tick
}

export const roundToTick = (price: number, rules?: TickRule[]) => {
  const t = tickAt(price, rules)
  return clean(Math.round(price / t) * t)
}
const floorToTick = (price: number, rules?: TickRule[]) => {
  const t = tickAt(price, rules)
  return clean(Math.floor(price / t + 1e-9) * t)
}
const ceilToTick = (price: number, rules?: TickRule[]) => {
  const t = tickAt(price, rules)
  return clean(Math.ceil(price / t - 1e-9) * t)
}

export const onTick = (price: number, rules?: TickRule[]) => Math.abs(roundToTick(price, rules) - price) < 1e-7

export function stopBounds(side: Side, current: number, rules?: TickRule[]): { min: number; max: number } {
  if (side === 'LONG') {
    let max = floorToTick(current, rules)
    if (max >= current) max = clean(max - tickAt(max, rules))
    return { min: ceilToTick(current * (1 - MAX_DISTANCE), rules), max }
  }
  let min = ceilToTick(current, rules)
  if (min <= current) min = clean(min + tickAt(min, rules))
  return { min, max: floorToTick(current * (1 + MAX_DISTANCE), rules) }
}

export function validateStop(side: Side, current: number, price: number, rules?: TickRule[]): string | null {
  if (!Number.isFinite(price) || price <= 0) return 'Stop price must be positive'
  if (!onTick(price, rules)) return `Stop price must be a multiple of ${tickAt(price, rules)}`
  if (side === 'LONG' && price >= current) return `Stop must be below current price ${current.toFixed(2)}`
  if (side === 'SHORT' && price <= current) return `Stop must be above current price ${current.toFixed(2)}`
  if (Math.abs(price - current) / current > MAX_DISTANCE) return 'Stop is more than 50% away from price'
  return null
}

export function stepSize(current: number, rules?: TickRule[]): number {
  const t = tickAt(current, rules)
  return clean(Math.max(1, Math.round((current * STEP_PCT) / t)) * t)
}

export function defaultStop(side: Side, current: number, rules?: TickRule[]): number {
  return roundToTick(side === 'LONG' ? current * 0.98 : current * 1.02, rules)
}

export function isNearStop(side: Side, current: number, stop: number | null): boolean {
  if (stop === null) return false
  return side === 'LONG' ? current < stop * (1 + ALERT_PCT) : current > stop * (1 - ALERT_PCT)
}

export function pickTightestStop<T extends { price: number }>(stops: T[], current: number): T | null {
  if (stops.length === 0) return null
  return stops.reduce((best, s) => (Math.abs(s.price - current) < Math.abs(best.price - current) ? s : best))
}

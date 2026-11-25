import type { Bar, Position } from '../shared/types'
import { CENT_RULES } from '../shared/validation'
import { IbkrError } from './ibkr'

const positions: Position[] = [
  { conid: 265598, ticker: 'AAPL', name: 'Apple Inc', side: 'LONG', currency: 'USD', quantity: 100, avgCost: 182.5, currentPrice: 186.75, pnl: 0, pnlPct: 0, stopLoss: 178.0, stopOrderId: 1001, tickRules: CENT_RULES },
  { conid: 76792991, ticker: 'TSLA', name: 'Tesla Inc', side: 'SHORT', currency: 'USD', quantity: 50, avgCost: 245.0, currentPrice: 248.5, pnl: 0, pnlPct: 0, stopLoss: 255.0, stopOrderId: 1002, tickRules: CENT_RULES },
  { conid: 756733, ticker: 'SPY', name: 'SPDR S&P 500', side: 'LONG', currency: 'USD', quantity: 200, avgCost: 450.0, currentPrice: 452.25, pnl: 0, pnlPct: 0, stopLoss: null, stopOrderId: null, tickRules: CENT_RULES },
  { conid: 272093, ticker: 'MSFT', name: 'Microsoft Corp', side: 'LONG', currency: 'USD', quantity: 75, avgCost: 378.0, currentPrice: 390.1, pnl: 0, pnlPct: 0, stopLoss: 385.0, stopOrderId: 1003, tickRules: CENT_RULES },
]

let nextOrderId = 2000
const history = new Map<number, Bar[]>()

const delay = () => new Promise(r => setTimeout(r, 200 + Math.random() * 300))

function seeded(seed: number) {
  let s = seed % 2147483647
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

// 78 five-minute bars (a 6.5h session) that random-walk into the position's current price.
function buildHistory(p: Position): Bar[] {
  const rand = seeded(p.conid)
  const n = 78
  const closes: number[] = new Array(n)
  closes[n - 1] = p.currentPrice
  for (let i = n - 2; i >= 0; i--) {
    closes[i] = closes[i + 1] * (1 + (rand() - 0.5) * 0.006)
  }
  const start = new Date()
  start.setHours(9, 30, 0, 0)
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c
    return { t: start.getTime() + i * 300_000, o, c, h: Math.max(o, c) * 1.001, l: Math.min(o, c) * 0.999 }
  })
}

function tick() {
  for (const p of positions) {
    p.currentPrice = Math.round(p.currentPrice * (1 + (Math.random() - 0.5) * 0.002) * 100) / 100
    const bars = history.get(p.conid)
    if (bars) bars[bars.length - 1].c = p.currentPrice
  }
}

function withPnl(p: Position): Position {
  const sign = p.side === 'LONG' ? 1 : -1
  const pnl = (p.currentPrice - p.avgCost) * p.quantity * sign
  return { ...p, pnl, pnlPct: ((p.currentPrice - p.avgCost) / p.avgCost) * 100 * sign }
}

export async function getPositions(): Promise<Position[]> {
  await delay()
  tick()
  return positions.map(withPnl)
}

export async function getPrices(conids: number[]): Promise<Record<number, number>> {
  await delay()
  tick()
  const out: Record<number, number> = {}
  for (const p of positions) if (conids.includes(p.conid)) out[p.conid] = p.currentPrice
  return out
}

export async function getHistory(conid: number): Promise<Bar[]> {
  await delay()
  const p = positions.find(x => x.conid === conid)
  if (!p) throw new IbkrError('Unknown contract', 'UNKNOWN', 404)
  if (!history.has(conid)) history.set(conid, buildHistory(p))
  return history.get(conid)!
}

export function findPosition(conid: number) {
  const p = positions.find(x => x.conid === conid)
  return p ? withPnl(p) : undefined
}

export async function placeOrModifyStop(conid: number, price: number): Promise<{ orderId: number; action: 'created' | 'modified' }> {
  await delay()
  if (Math.random() < Number(process.env.MOCK_REJECT_RATE ?? 0.1)) throw new IbkrError('Order rejected: simulated IBKR reject (mock mode)', 'ORDER_REJECTED', 400)
  const p = positions.find(x => x.conid === conid)!
  const action = p.stopOrderId === null ? 'created' : 'modified'
  p.stopOrderId ??= nextOrderId++
  p.stopLoss = price
  console.log(`[mock] ${action} STP ${p.side === 'LONG' ? 'SELL' : 'BUY'} ${p.quantity} ${p.ticker} @ ${price}`)
  return { orderId: p.stopOrderId, action }
}

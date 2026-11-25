import type { Bar } from '../shared/types'

// IBKR listing exchange -> Yahoo Finance symbol suffix.
const SUFFIX: Record<string, string> = {
  SBF: '.PA',
  AEB: '.AS',
  ENEXT_BE: '.BR',
  IBIS: '.DE',
  FWB: '.F',
  LSE: '.L',
  BVME: '.MI',
  BM: '.MC',
  EBS: '.SW',
}

export function yahooSymbol(ticker: string, exchange: string): string {
  return ticker.replace(/[ .]/g, '-') + (SUFFIX[exchange.replace('.', '_')] ?? '')
}

// Used when the IBKR account has no market data subscription: delayed intraday bars from Yahoo Finance.
export async function yahooHistory(ticker: string, exchange: string): Promise<Bar[]> {
  const symbol = yahooSymbol(ticker, exchange)
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=5m&range=1d`, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(8_000),
  })
  if (!res.ok) throw new Error(`Yahoo ${symbol}: HTTP ${res.status}`)
  const data: any = await res.json()
  const result = data?.chart?.result?.[0]
  const q = result?.indicators?.quote?.[0]
  const ts: number[] = result?.timestamp ?? []
  const bars: Bar[] = []
  ts.forEach((t, i) => {
    const c = q?.close?.[i]
    if (typeof c !== 'number') return
    bars.push({ t: t * 1000, o: q.open?.[i] ?? c, h: q.high?.[i] ?? c, l: q.low?.[i] ?? c, c })
  })
  if (!bars.length) throw new Error(`Yahoo ${symbol}: no intraday data`)
  return bars
}

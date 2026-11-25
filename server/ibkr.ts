import https from 'node:https'
import type { Bar, ErrorCode, Position, Side, TickRule } from '../shared/types'
import { CENT_RULES, pickTightestStop } from '../shared/validation'
import { yahooHistory } from './fallback'

// Read lazily: this module is imported before index.ts loads .env.
const host = () => process.env.IBKR_HOST ?? 'https://localhost:5000'
const basePath = () => process.env.IBKR_BASE_PATH ?? '/v1/api'
const TIMEOUT_MS = 10_000

// IB Gateway ships a self-signed certificate; scope the bypass to this agent only.
const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true })

export class IbkrError extends Error {
  constructor(message: string, public code: ErrorCode, public status = 502) {
    super(message)
  }
}

function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const url = new URL(basePath() + path, host())
  // IBKR's edge rejects body-less POSTs sent chunked (HTTP 411), so non-GET requests always carry a length.
  const payload = body === undefined ? (method === 'GET' ? undefined : '') : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method,
        agent,
        timeout: TIMEOUT_MS,
        headers: {
          'User-Agent': 'sl-manager/1.0',
          Accept: 'application/json',
          ...(payload !== undefined ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      },
      res => {
        let raw = ''
        res.setEncoding('utf8')
        res.on('data', chunk => (raw += chunk))
        res.on('end', () => {
          const status = res.statusCode ?? 0
          let data: any = null
          try {
            data = raw ? JSON.parse(raw) : null
          } catch {
            data = { error: raw.slice(0, 200) }
          }
          if (status === 401) return reject(new IbkrError('Session expired - reauthenticate in IB Gateway', 'SESSION_EXPIRED', 401))
          if (status >= 400) {
            const msg = data?.error ?? data?.message ?? `IBKR HTTP ${status}`
            return reject(new IbkrError(String(msg), 'UNKNOWN', status))
          }
          resolve(data as T)
        })
      },
    )
    req.on('timeout', () => req.destroy(new IbkrError('IBKR request timeout', 'TIMEOUT', 504)))
    req.on('error', err => {
      if (err instanceof IbkrError) return reject(err)
      reject(new IbkrError(`IB Gateway unreachable at ${host()} (${(err as NodeJS.ErrnoException).code ?? err.message})`, 'NOT_CONNECTED', 503))
    })
    if (payload) req.write(payload)
    req.end()
  })
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

let accountId: string | null = null
let iserverAccountsLoaded = false

export function getAccountId() {
  return accountId
}

export async function authStatus(): Promise<{ authenticated: boolean; connected: boolean }> {
  const s = await request<any>('POST', '/iserver/auth/status')
  return { authenticated: !!s?.authenticated, connected: !!s?.connected }
}

export async function ensureSession(): Promise<string> {
  const status = await authStatus()
  if (!status.authenticated) {
    try {
      await request('POST', '/iserver/auth/ssodh/init', { publish: true, compete: true })
    } catch {
      // ssodh/init fails when the gateway itself is not logged in; the status check below reports that.
    }
    const retry = await authStatus()
    if (!retry.authenticated) {
      throw new IbkrError(`Not authenticated - open ${host()} in a browser and log in`, 'SESSION_EXPIRED', 401)
    }
  }
  if (!accountId) {
    const accounts = await request<any[]>('GET', '/portfolio/accounts')
    const first = accounts?.[0]
    if (!first) throw new IbkrError('No account found', 'NO_ACCOUNT', 404)
    accountId = String(first.accountId ?? first.id)
  }
  if (!iserverAccountsLoaded) {
    // Order endpoints reject requests until /iserver/accounts has been called once per session.
    await request('GET', '/iserver/accounts')
    iserverAccountsLoaded = true
  }
  return accountId
}

export function resetSession() {
  iserverAccountsLoaded = false
}

export async function tickle() {
  await request('POST', '/tickle')
}

const num = (v: unknown): number => {
  if (typeof v === 'number') return v
  if (typeof v === 'string') {
    const n = parseFloat(v.replace(/^[A-Za-z]+/, '').replace(/,/g, ''))
    return Number.isFinite(n) ? n : NaN
  }
  return NaN
}

const ACTIVE_STATUSES = new Set(['presubmitted', 'submitted', 'pendingsubmit', 'inactive'])

interface StopOrder {
  orderId: number
  conid: number
  price: number
  side: string
}

async function fetchStopOrders(): Promise<StopOrder[]> {
  let res = await request<any>('GET', '/iserver/account/orders')
  // The first call after login often returns an empty snapshot while IBKR warms its order cache.
  if (!res?.orders?.length) {
    await sleep(800)
    res = await request<any>('GET', '/iserver/account/orders')
  }
  const orders: any[] = res?.orders ?? []
  return orders
    .filter(o => /^(STP|STOP)$/i.test(String(o.orderType ?? o.origOrderType ?? '')))
    .filter(o => ACTIVE_STATUSES.has(String(o.status ?? '').toLowerCase().replace(/\s/g, '')))
    .map(o => ({
      orderId: Number(o.orderId),
      conid: Number(o.conid),
      price: num(o.auxPrice ?? o.stop_price ?? o.price),
      side: String(o.side).toUpperCase(),
    }))
    .filter(o => Number.isFinite(o.price))
}

export async function snapshot(conids: number[]): Promise<Record<number, number>> {
  if (conids.length === 0) return {}
  const path = `/iserver/marketdata/snapshot?conids=${conids.join(',')}&fields=31,84,86`
  const read = (rows: any[]) => {
    const out: Record<number, number> = {}
    for (const row of rows ?? []) {
      const last = num(row['31'])
      const bid = num(row['84'])
      const ask = num(row['86'])
      const price = Number.isFinite(last) ? last : Number.isFinite(bid) && Number.isFinite(ask) ? (bid + ask) / 2 : NaN
      if (Number.isFinite(price)) out[Number(row.conid)] = price
    }
    return out
  }
  // First snapshot call only subscribes the stream; values arrive on the second call.
  let prices = read(await request<any[]>('GET', path))
  if (Object.keys(prices).length < conids.length) {
    await sleep(500)
    prices = { ...prices, ...read(await request<any[]>('GET', path)) }
  }
  return prices
}

const tickCache = new Map<number, TickRule[]>()

// Price increments vary by exchange and price band (Euronext large caps trade in 0.02-0.10 steps).
async function tickRules(conid: number): Promise<TickRule[]> {
  const cached = tickCache.get(conid)
  if (cached) return cached
  try {
    const res = await request<any>('GET', `/iserver/contract/${conid}/info-and-rules?isBuy=true`)
    const rules: TickRule[] = (res?.rules?.incrementRules ?? [])
      .map((r: any) => ({ lowerEdge: Number(r.lowerEdge), increment: Number(r.increment) }))
      .filter((r: TickRule) => Number.isFinite(r.lowerEdge) && r.increment > 0)
    if (rules.length) {
      tickCache.set(conid, rules)
      return rules
    }
  } catch (err) {
    console.warn(`[ibkr] tick rules unavailable for ${conid}: ${(err as Error).message}`)
  }
  return CENT_RULES
}

export async function getPositions(): Promise<Position[]> {
  const acct = await ensureSession()
  const [rawPositions, stops] = await Promise.all([
    request<any[]>('GET', `/portfolio/${acct}/positions/0`),
    fetchStopOrders(),
  ])
  const open = (rawPositions ?? []).filter(p => Number(p.position) !== 0)
  const [prices, rules] = await Promise.all([
    snapshot(open.map(p => Number(p.conid))).catch(() => ({}) as Record<number, number>),
    Promise.all(open.map(p => tickRules(Number(p.conid)))),
  ])

  return open.map((p, i) => {
    const conid = Number(p.conid)
    const qty = Number(p.position)
    const side: Side = qty > 0 ? 'LONG' : 'SHORT'
    const quantity = Math.abs(qty)
    const avgCost = num(p.avgPrice ?? p.avgCost)
    const currentPrice = prices[conid] ?? num(p.mktPrice)
    const closingSide = side === 'LONG' ? 'SELL' : 'BUY'
    const stop = pickTightestStop(
      stops.filter(s => s.conid === conid && s.side === closingSide),
      currentPrice,
    )
    const pnl = (currentPrice - avgCost) * qty
    const ticker = String(p.ticker ?? p.contractDesc ?? conid).split(' ')[0]
    contracts.set(conid, { ticker, exchange: String(p.listingExchange ?? '') })
    return {
      conid,
      ticker,
      name: String(p.name ?? p.fullName ?? p.contractDesc ?? ''),
      side,
      currency: String(p.currency ?? 'USD'),
      quantity,
      avgCost,
      currentPrice,
      pnl,
      pnlPct: avgCost ? ((currentPrice - avgCost) / avgCost) * 100 * (side === 'LONG' ? 1 : -1) : 0,
      stopLoss: stop?.price ?? null,
      stopOrderId: stop?.orderId ?? null,
      tickRules: rules[i],
    }
  })
}

const contracts = new Map<number, { ticker: string; exchange: string }>()

export async function getHistory(conid: number): Promise<Bar[]> {
  await ensureSession()
  let ibkrError: unknown
  try {
    const res = await request<any>('GET', `/iserver/marketdata/history?conid=${conid}&period=1d&bar=5min&outsideRth=false`)
    const bars: Bar[] = (res?.data ?? []).map((b: any) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c }))
    if (bars.length) return bars
  } catch (err) {
    ibkrError = err
  }
  const contract = contracts.get(conid)
  if (!contract) throw ibkrError ?? new IbkrError('No chart data', 'UNKNOWN', 404)
  try {
    return await yahooHistory(contract.ticker, contract.exchange)
  } catch (err) {
    throw new IbkrError(`No chart data (${(err as Error).message})`, 'UNKNOWN', 502)
  }
}

// IBKR answers some orders with warnings ({id, message}) that must be confirmed before the order is live.
async function submitWithReplies(first: any): Promise<number> {
  let res = first
  for (let i = 0; i < 5; i++) {
    const item = Array.isArray(res) ? res[0] : res
    if (!item) throw new IbkrError('Empty order response', 'ORDER_REJECTED', 502)
    if (item.error) throw new IbkrError(String(item.error), 'ORDER_REJECTED', 400)
    const orderId = item.order_id ?? item.orderId
    if (orderId !== undefined) {
      const status = String(item.order_status ?? '').toLowerCase()
      if (status === 'rejected' || status === 'cancelled') {
        throw new IbkrError(String(item.text ?? item.warning_message ?? `Order ${status}`), 'ORDER_REJECTED', 400)
      }
      return Number(orderId)
    }
    if (item.id) {
      console.log(`[ibkr] auto-confirming: ${[].concat(item.message ?? []).join(' | ')}`)
      res = await request('POST', `/iserver/reply/${item.id}`, { confirmed: true })
      continue
    }
    throw new IbkrError(`Unexpected order response: ${JSON.stringify(item).slice(0, 160)}`, 'ORDER_REJECTED', 502)
  }
  throw new IbkrError('Too many confirmation prompts from IBKR', 'ORDER_REJECTED', 502)
}

export async function placeOrModifyStop(pos: Position, price: number): Promise<{ orderId: number; action: 'created' | 'modified' }> {
  const acct = await ensureSession()
  const order = {
    conid: pos.conid,
    orderType: 'STP',
    price,
    side: pos.side === 'LONG' ? 'SELL' : 'BUY',
    quantity: pos.quantity,
    tif: 'GTC',
  }
  if (pos.stopOrderId !== null) {
    const res = await request('POST', `/iserver/account/${acct}/order/${pos.stopOrderId}`, order)
    const orderId = await submitWithReplies(res)
    return { orderId: orderId || pos.stopOrderId, action: 'modified' }
  }
  const res = await request('POST', `/iserver/account/${acct}/orders`, { orders: [order] })
  return { orderId: await submitWithReplies(res), action: 'created' }
}

import express, { type Request, type Response } from 'express'
import cors from 'cors'
import { existsSync, readFileSync } from 'node:fs'
import type { ApiError, Position, PositionsResponse, StatusResponse, StopLossResponse } from '../shared/types'
import { roundToTick, validateStop } from '../shared/validation'
import * as ibkr from './ibkr'
import * as mock from './mock'

if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2]
  }
}

const MOCK = process.env.MOCK_MODE === 'true' || process.argv.includes('--mock')
const PORT = Number(process.env.PORT ?? 3001)
const mode = MOCK ? 'mock' : 'ibkr'

// Regular equity sessions by trading currency, ignoring exchange holidays.
const SESSIONS: Record<string, { tz: string; open: number; close: number }> = {
  USD: { tz: 'America/New_York', open: 570, close: 960 },
  EUR: { tz: 'Europe/Paris', open: 540, close: 1050 },
}

function isMarketOpen(currencies: string[] = ['USD'], now = new Date()): boolean {
  return currencies.some(cur => {
    const s = SESSIONS[cur] ?? SESSIONS.USD
    const local = new Date(now.toLocaleString('en-US', { timeZone: s.tz }))
    const day = local.getDay()
    const minutes = local.getHours() * 60 + local.getMinutes()
    return day >= 1 && day <= 5 && minutes >= s.open && minutes < s.close
  })
}

function sendError(res: Response, err: unknown) {
  const e = err instanceof ibkr.IbkrError ? err : new ibkr.IbkrError(err instanceof Error ? err.message : String(err), 'UNKNOWN', 500)
  if (e.code === 'SESSION_EXPIRED') ibkr.resetSession()
  console.error(`[error] ${e.code}: ${e.message}`)
  const body: ApiError = { error: e.message, code: e.code }
  res.status(e.status).json(body)
}

const getPositions = (): Promise<Position[]> => (MOCK ? mock.getPositions() : ibkr.getPositions())

const app = express()
app.use(cors())
app.use(express.json())

app.get('/api/status', async (_req, res) => {
  const base = { mode, marketOpen: isMarketOpen() } as const
  if (MOCK) return res.json({ ...base, ok: true, accountId: 'DU0MOCK' } satisfies StatusResponse)
  try {
    const accountId = await ibkr.ensureSession()
    res.json({ ...base, ok: true, accountId } satisfies StatusResponse)
  } catch (err) {
    const e = err as ibkr.IbkrError
    res.json({ ...base, ok: false, accountId: null, code: e.code ?? 'UNKNOWN', error: e.message } satisfies StatusResponse)
  }
})

app.get('/api/positions', async (_req, res) => {
  try {
    const positions = await getPositions()
    const currencies = positions.length ? [...new Set(positions.map(p => p.currency))] : undefined
    res.json({ positions, marketOpen: isMarketOpen(currencies), mode, fetchedAt: Date.now() } satisfies PositionsResponse)
  } catch (err) {
    sendError(res, err)
  }
})

app.get('/api/prices', async (req, res) => {
  try {
    const conids = String(req.query.conids ?? '').split(',').map(Number).filter(Number.isFinite)
    const prices = MOCK ? await mock.getPrices(conids) : await ibkr.snapshot(conids)
    res.json({ prices })
  } catch (err) {
    sendError(res, err)
  }
})

app.get('/api/history/:conid', async (req: Request<{ conid: string }>, res) => {
  try {
    const conid = Number(req.params.conid)
    const bars = MOCK ? await mock.getHistory(conid) : await ibkr.getHistory(conid)
    res.json({ bars })
  } catch (err) {
    sendError(res, err)
  }
})

app.post('/api/stop-loss', async (req, res) => {
  try {
    const conid = Number(req.body?.conid)
    // Re-read the position server-side so validation and quantity never trust the client.
    const pos = MOCK ? mock.findPosition(conid) : (await ibkr.getPositions()).find(p => p.conid === conid)
    if (!pos) return res.status(404).json({ error: 'Position not found', code: 'UNKNOWN' } satisfies ApiError)
    const price = roundToTick(Number(req.body?.price), pos.tickRules)
    const invalid = validateStop(pos.side, pos.currentPrice, price, pos.tickRules)
    if (invalid) return res.status(400).json({ error: invalid, code: 'INVALID_PRICE' } satisfies ApiError)

    const result = MOCK ? await mock.placeOrModifyStop(conid, price) : await ibkr.placeOrModifyStop(pos, price)
    console.log(`[order] ${result.action} stop ${pos.ticker} ${pos.stopLoss ?? '-'} -> ${price} (#${result.orderId})`)
    res.json({ ok: true, action: result.action, orderId: result.orderId, previous: pos.stopLoss, price } satisfies StopLossResponse)
  } catch (err) {
    sendError(res, err)
  }
})

app.listen(PORT, async () => {
  console.log(`SL Manager backend on http://localhost:${PORT} (${mode} mode)`)
  if (MOCK) return
  try {
    const acct = await ibkr.ensureSession()
    console.log(`[ibkr] connected, account ${acct}`)
  } catch (err) {
    const e = err as ibkr.IbkrError
    console.warn(`[ibkr] WARNING ${e.code}: ${e.message}`)
    const host = process.env.IBKR_HOST ?? 'https://localhost:5000'
    if (e.code === 'SESSION_EXPIRED') console.warn(`[ibkr] Open ${host} in your browser to log in.`)
    if (e.code === 'TIMEOUT' && process.platform === 'darwin' && host.endsWith(':5000')) {
      console.warn('[ibkr] On macOS, port 5000 is taken by AirPlay Receiver. Disable it (System Settings > General > AirDrop & Handoff)')
      console.warn('[ibkr] or run the Client Portal Gateway on another port and set IBKR_HOST in .env.')
    }
  }
  setInterval(() => {
    ibkr.tickle().catch(e => console.warn('[ibkr] keepalive failed:', e.message))
  }, 55_000)
})

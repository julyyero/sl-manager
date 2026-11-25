import { waitForEvenAppBridge, OsEventTypeList } from '@evenrealities/even_hub_sdk'
import type { Bar, ErrorCode, Position } from '../shared/types'
import { defaultStop, isNearStop, roundToTick, stepSize, stopBounds } from '../shared/validation'
import { api, ApiFailure } from './api'
import { adjustRange, renderChart, type ChartRange } from './chart'
import { Display } from './display'
import * as screens from './screens'

type Screen =
  | { kind: 'loading' }
  | { kind: 'error'; code: ErrorCode; message: string; retryAt: number }
  | { kind: 'list' }
  | { kind: 'detail'; conid: number }
  | { kind: 'adjust'; conid: number; proposed: number; limitHit: boolean }
  | { kind: 'sending'; conid: number; price: number }
  | { kind: 'result'; conid: number; price: number; outcome: { ok: true; previous: number | null; orderId: number; action: string } | { ok: false; error: string; code: ErrorCode } }

const POSITIONS_MS = 30_000
const PRICES_MS = 15_000
const BLINK_MS = 2_000
const ERROR_RETRY_MS = 10_000
const HISTORY_TTL_MS = 5 * 60_000

const mirror = document.querySelector<HTMLPreElement>('#mirror')
const statusEl = document.querySelector<HTMLDivElement>('#status')

const bridge = await waitForEvenAppBridge()
const display = new Display(bridge)

let screen: Screen = { kind: 'loading' }
let positions: Position[] = []
let cursor = 0
let mode: 'mock' | 'ibkr' = 'ibkr'
let marketOpen = false
let lastRefresh: number | null = null
let stale = false
let refreshing = false
let banner: string | null = null
let blinkOn = true
let foreground = true
const alerted = new Set<number>()
const history = new Map<number, { bars: Bar[]; fetchedAt: number }>()
const chartErrors = new Map<number, string>()

const byConid = (conid: number) => positions.find(p => p.conid === conid)
const errInfo = (err: unknown): { code: ErrorCode; message: string } =>
  err instanceof ApiFailure ? { code: err.code, message: err.message } : { code: 'UNKNOWN', message: String((err as Error)?.message ?? err) }

function setScreen(next: Screen) {
  screen = next
  void render()
}

async function render() {
  const s = screen
  let main = ''
  switch (s.kind) {
    case 'loading':
      main = screens.loadingScreen()
      await display.show('full', { main })
      break
    case 'error':
      main = screens.errorScreen(s.code, s.message, Math.max(0, Math.ceil((s.retryAt - Date.now()) / 1000)))
      await display.show('full', { main })
      break
    case 'list':
      main = screens.listScreen({ positions, cursor, blinkOn, marketOpen, refreshing, lastRefresh, stale, banner, mode })
      await display.show('full', { main })
      break
    case 'detail': {
      const p = byConid(s.conid)!
      main = screens.detailScreen(p, lastRefresh ?? Date.now())
      await display.show('chart', { main, side: screens.detailSide(p, history.get(p.conid)?.bars ?? null, chartErrors.get(p.conid) ?? null) })
      break
    }
    case 'adjust': {
      const p = byConid(s.conid)!
      main = screens.adjustScreen(p, s.proposed, stepSize(p.currentPrice, p.tickRules), s.limitHit)
      await display.show('chart', { main, side: screens.adjustSide(p) })
      break
    }
    case 'sending':
      main = screens.sendingScreen(byConid(s.conid)!, s.price)
      await display.show('full', { main })
      break
    case 'result': {
      const p = byConid(s.conid)!
      main = s.outcome.ok
        ? screens.successScreen(p, s.outcome.previous, s.price, s.outcome.orderId, s.outcome.action, mode)
        : screens.failureScreen(p, s.price, s.outcome.error, s.outcome.code)
      await display.show('full', { main })
      break
    }
  }
  if (mirror) mirror.textContent = main
  if (statusEl) statusEl.textContent = `${mode.toUpperCase()} · ${screen.kind} · ${lastRefresh ? new Date(lastRefresh).toLocaleTimeString() : 'no data'}${stale ? ' (stale)' : ''}`
}

let lockedRange: ChartRange | null = null

function pushChart() {
  const s = screen
  if (s.kind !== 'detail' && s.kind !== 'adjust') return
  const p = byConid(s.conid)
  const cached = history.get(s.conid)
  if (!p || !cached?.bars.length) return
  const stop = s.kind === 'adjust' ? s.proposed : p.stopLoss
  let range: ChartRange | undefined
  if (s.kind === 'adjust') {
    if (!lockedRange || s.proposed < lockedRange.min || s.proposed > lockedRange.max) {
      lockedRange = adjustRange(cached.bars, { stop, current: p.currentPrice })
    }
    range = lockedRange
  } else lockedRange = null
  display.pushImage(() => renderChart(cached.bars, { stop, entry: p.avgCost, current: p.currentPrice, editing: s.kind === 'adjust' }, range))
}

async function loadHistory(conid: number): Promise<boolean> {
  const cached = history.get(conid)
  if (cached && Date.now() - cached.fetchedAt < HISTORY_TTL_MS) return false
  try {
    const bars = await api.history(conid)
    history.set(conid, { bars, fetchedAt: Date.now() })
    chartErrors.delete(conid)
  } catch (err) {
    chartErrors.set(conid, errInfo(err).message)
  }
  return true
}

const onChartScreen = (conid: number) => (screen.kind === 'detail' || screen.kind === 'adjust') && screen.conid === conid

async function openDetail(conid: number) {
  setScreen({ kind: 'detail', conid })
  const fetched = await loadHistory(conid)
  if (!onChartScreen(conid)) return
  if (fetched) await render()
  pushChart()
}

function checkAlerts() {
  let newest: Position | null = null
  for (const p of positions) {
    if (isNearStop(p.side, p.currentPrice, p.stopLoss)) {
      if (!alerted.has(p.conid)) newest = p
      alerted.add(p.conid)
    } else alerted.delete(p.conid)
  }
  if (!newest) return
  banner = `!! ALERT: ${newest.ticker} within 1.5% of stop ${newest.stopLoss!.toFixed(2)} !!`
  // Never yank the user out of an in-progress adjustment or order.
  if (screen.kind === 'detail' || screen.kind === 'list') {
    cursor = positions.indexOf(newest)
    setScreen({ kind: 'list' })
  }
}

function applyPositions(next: Position[]) {
  const selected = positions[cursor]?.conid
  positions = next
  const idx = positions.findIndex(p => p.conid === selected)
  cursor = idx >= 0 ? idx : Math.min(cursor, positions.length)
  const s = screen
  if ((s.kind === 'detail' || s.kind === 'adjust') && !byConid(s.conid)) {
    banner = 'Position closed outside the app'
    screen = { kind: 'list' }
  }
  if (s.kind === 'adjust' && byConid(s.conid)) {
    const p = byConid(s.conid)!
    const { min, max } = stopBounds(p.side, p.currentPrice, p.tickRules)
    s.proposed = Math.min(max, Math.max(min, s.proposed))
  }
}

async function refreshPositions(manual = false) {
  if (refreshing) return
  refreshing = true
  if (manual && screen.kind === 'list') void render()
  try {
    const res = await api.positions()
    mode = res.mode
    marketOpen = res.marketOpen
    lastRefresh = res.fetchedAt
    stale = false
    if (banner && !banner.startsWith('!!')) banner = null
    applyPositions(res.positions)
    refreshing = false
    if (screen.kind === 'loading' || screen.kind === 'error') screen = { kind: 'list' }
    checkAlerts()
    await render()
  } catch (err) {
    refreshing = false
    const { code, message } = errInfo(err)
    if (positions.length === 0 || screen.kind === 'error' || screen.kind === 'loading') {
      setScreen({ kind: 'error', code, message, retryAt: Date.now() + ERROR_RETRY_MS })
    } else {
      stale = true
      banner = `(stale) ${code.replace('_', ' ')}: ${message.slice(0, 40)}`
      await render()
    }
  }
}

async function refreshPrices() {
  if (positions.length === 0 || refreshing) return
  try {
    const { prices } = await api.prices(positions.map(p => p.conid))
    positions = positions.map(p => {
      const price = prices[p.conid]
      if (price === undefined) return p
      const sign = p.side === 'LONG' ? 1 : -1
      return { ...p, currentPrice: price, pnl: (price - p.avgCost) * p.quantity * sign, pnlPct: ((price - p.avgCost) / p.avgCost) * 100 * sign }
    })
    applyPositions(positions)
    checkAlerts()
    if (screen.kind !== 'sending' && screen.kind !== 'result') await render()
  } catch {
    stale = true
  }
}

async function boot() {
  setScreen({ kind: 'loading' })
  try {
    const status = await api.status()
    mode = status.mode
    marketOpen = status.marketOpen
    if (!status.ok) {
      setScreen({ kind: 'error', code: status.code ?? 'UNKNOWN', message: status.error ?? '', retryAt: Date.now() + ERROR_RETRY_MS })
      return
    }
    await refreshPositions()
  } catch (err) {
    const { code, message } = errInfo(err)
    setScreen({ kind: 'error', code, message, retryAt: Date.now() + ERROR_RETRY_MS })
  }
}

let limitTimer: ReturnType<typeof setTimeout> | undefined

function moveStop(direction: 1 | -1) {
  const s = screen
  if (s.kind !== 'adjust') return
  const p = byConid(s.conid)!
  const { min, max } = stopBounds(p.side, p.currentPrice, p.tickRules)
  const wanted = roundToTick(s.proposed + direction * stepSize(p.currentPrice, p.tickRules), p.tickRules)
  const clamped = Math.min(max, Math.max(min, wanted))
  const limitHit = clamped !== wanted
  setScreen({ ...s, proposed: clamped, limitHit })
  clearTimeout(limitTimer)
  if (limitHit) {
    limitTimer = setTimeout(() => {
      if (screen.kind === 'adjust' && screen.limitHit) setScreen({ ...screen, limitHit: false })
    }, 1200)
  } else pushChart()
}

async function sendStop(conid: number, price: number) {
  setScreen({ kind: 'sending', conid, price })
  try {
    const res = await api.setStop(conid, price)
    positions = positions.map(p => (p.conid === conid ? { ...p, stopLoss: res.price, stopOrderId: res.orderId } : p))
    alerted.delete(conid)
    setScreen({ kind: 'result', conid, price, outcome: { ok: true, previous: res.previous, orderId: res.orderId, action: res.action } })
  } catch (err) {
    const { code, message } = errInfo(err)
    setScreen({ kind: 'result', conid, price, outcome: { ok: false, error: message, code } })
  }
}

function backToList() {
  setScreen({ kind: 'list' })
}

type Gesture = 'up' | 'down' | 'tap' | 'double'

function onGesture(g: Gesture) {
  const s = screen
  switch (s.kind) {
    case 'loading':
      if (g === 'double') void bridge.shutDownPageContainer(1)
      return
    case 'error':
      if (g === 'tap') void boot()
      if (g === 'double') void bridge.shutDownPageContainer(1)
      return
    case 'list': {
      const rows = positions.length + 1
      if (g === 'up' || g === 'down') {
        cursor = (cursor + (g === 'down' ? 1 : -1) + rows) % rows
        if (banner?.startsWith('!!')) banner = null
        void render()
      } else if (g === 'tap') {
        if (cursor === positions.length) void refreshPositions(true)
        else void openDetail(positions[cursor].conid)
      } else void bridge.shutDownPageContainer(1)
      return
    }
    case 'detail': {
      const p = byConid(s.conid)!
      if (g === 'tap') {
        const { min, max } = stopBounds(p.side, p.currentPrice, p.tickRules)
        const start = Math.min(max, Math.max(min, p.stopLoss ?? defaultStop(p.side, p.currentPrice, p.tickRules)))
        setScreen({ kind: 'adjust', conid: p.conid, proposed: start, limitHit: false })
        pushChart()
      } else if (g === 'double') backToList()
      else if (positions.length > 1) {
        cursor = (positions.indexOf(p) + (g === 'down' ? 1 : -1) + positions.length) % positions.length
        void openDetail(positions[cursor].conid)
      }
      return
    }
    case 'adjust':
      if (g === 'up') moveStop(1)
      else if (g === 'down') moveStop(-1)
      else if (g === 'tap') void sendStop(s.conid, s.proposed)
      else {
        setScreen({ kind: 'detail', conid: s.conid })
        pushChart()
      }
      return
    case 'sending':
      return
    case 'result':
      if (!s.outcome.ok && g === 'tap') void sendStop(s.conid, s.price)
      else if (g === 'tap' || g === 'double') {
        backToList()
        void refreshPositions()
      }
      return
  }
}

// Same envelope handling as the official templates: protobuf omits CLICK_EVENT (0), so a present
// envelope with no eventType is a tap. Scrolls arrive on textEvent, taps on sysEvent.
function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

bridge.onEvenHubEvent(event => {
  const types = [eventTypeOf(event.sysEvent), eventTypeOf(event.textEvent), eventTypeOf(event.listEvent)]
  const has = (t: OsEventTypeList) => types.includes(t)
  if (has(OsEventTypeList.FOREGROUND_EXIT_EVENT)) foreground = false
  else if (has(OsEventTypeList.FOREGROUND_ENTER_EVENT)) {
    foreground = true
    void refreshPositions()
  } else if (has(OsEventTypeList.DOUBLE_CLICK_EVENT)) onGesture('double')
  else if (has(OsEventTypeList.SCROLL_TOP_EVENT)) onGesture('up')
  else if (has(OsEventTypeList.SCROLL_BOTTOM_EVENT)) onGesture('down')
  else if (has(OsEventTypeList.CLICK_EVENT)) onGesture('tap')
})

setInterval(() => {
  if (foreground && screen.kind !== 'error' && screen.kind !== 'loading' && screen.kind !== 'sending') void refreshPositions()
}, POSITIONS_MS)

setInterval(() => {
  if (foreground && (screen.kind === 'list' || screen.kind === 'detail' || screen.kind === 'adjust')) void refreshPrices()
}, PRICES_MS)

setInterval(() => {
  const s = screen
  if (s.kind !== 'detail' || !foreground) return
  void loadHistory(s.conid).then(async fetched => {
    if (!fetched || !onChartScreen(s.conid)) return
    await render()
    pushChart()
  })
}, 60_000)

setInterval(() => {
  blinkOn = !blinkOn
  if (screen.kind === 'list' && positions.some(p => isNearStop(p.side, p.currentPrice, p.stopLoss))) void render()
}, BLINK_MS)

setInterval(() => {
  const s = screen
  if (s.kind !== 'error' || !foreground) return
  if (Date.now() >= s.retryAt) void boot()
  else void render()
}, 1_000)

void boot()

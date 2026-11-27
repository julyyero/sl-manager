import type { Bar, ErrorCode, Position } from '../shared/types'
import { isNearStop } from '../shared/validation'

const CURRENCY_SYMBOLS: Record<string, string> = { USD: '$', EUR: '€', GBP: '£' }
const sym = (cur: string) => CURRENCY_SYMBOLS[cur] ?? `${cur} `
const money = (n: number, cur: string) => `${sym(cur)}${n.toFixed(2)}`
const signed = (n: number, digits = 2) => `${n >= 0 ? '+' : '-'}${Math.abs(n).toFixed(digits)}`
const signedMoney = (n: number, cur: string) => `${n >= 0 ? '+' : '-'}${sym(cur)}${Math.abs(n).toFixed(2)}`
const hhmm = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

export const LIST_ROWS = 5

export interface ListView {
  positions: Position[]
  cursor: number
  blinkOn: boolean
  marketOpen: boolean
  refreshing: boolean
  lastRefresh: number | null
  stale: boolean
  banner: string | null
  mode: 'mock' | 'ibkr'
}

export function listScreen(v: ListView): string {
  const header = `SL MANAGER${v.mode === 'mock' ? ' [DEMO]' : ''}`
  const status = v.refreshing ? 'Refreshing...' : v.marketOpen ? 'MARKET OPEN' : 'MARKET CLOSED'
  const lines = [`${header}   ${status}`]
  lines.push(v.banner ?? '-'.repeat(44))

  const rowCount = v.positions.length + 1
  const start = Math.min(Math.max(0, v.cursor - LIST_ROWS + 1), Math.max(0, rowCount - LIST_ROWS))
  for (let i = start; i < Math.min(rowCount, start + LIST_ROWS); i++) {
    const mark = i === v.cursor ? '>' : '  '
    if (i === v.positions.length) {
      lines.push(`${mark} [ Refresh now ]`)
      continue
    }
    const p = v.positions[i]
    const sl = p.stopLoss === null ? 'no SL' : `SL ${p.stopLoss.toFixed(2)}`
    const alert = isNearStop(p.side, p.currentPrice, p.stopLoss) ? (v.blinkOn ? '  !! NEAR SL' : '') : ''
    lines.push(`${mark} ${p.ticker.padEnd(5)} ${p.side.padEnd(5)} ${money(p.currentPrice, p.currency)}  ${signed(p.pnlPct, 1)}%  ${sl}${alert}`)
  }
  if (v.positions.length === 0) lines.splice(2, 0, '  No open positions')

  const counter = v.cursor < v.positions.length ? `${v.cursor + 1}/${v.positions.length}` : ''
  const updated = v.lastRefresh ? `${hhmm(v.lastRefresh)}${v.stale ? ' (stale)' : ''}` : ''
  while (lines.length < 8) lines.push('')
  lines.push(`Swipe: select  Tap: open  2xTap: exit   ${counter}  ${updated}`)
  return lines.join('\n')
}

export function detailScreen(p: Position, now: number): string {
  const dist = p.stopLoss === null ? '' : `  (${signed(((p.stopLoss - p.currentPrice) / p.currentPrice) * 100)}%)`
  const near = isNearStop(p.side, p.currentPrice, p.stopLoss) ? '  !! NEAR' : ''
  return [
    `${p.ticker}  ${p.name}    ${p.side} x${p.quantity}    ${hhmm(now)}`,
    `Entry ${money(p.avgCost, p.currency)}    Now ${money(p.currentPrice, p.currency)}`,
    `P&L ${signedMoney(p.pnl, p.currency)} (${signed(p.pnlPct)}%)`,
    p.stopLoss === null ? 'Stop Loss: NONE' : `Stop Loss: ${money(p.stopLoss, p.currency)}${dist}${near}`,
  ].join('\n')
}

export function detailSide(p: Position, bars: Bar[] | null, chartError: string | null): string {
  const lines: string[] = []
  if (chartError) lines.push('No IBKR market data')
  else if (!bars) lines.push('Loading chart...')
  else if (bars.length) {
    const hi = Math.max(...bars.map(b => b.h))
    const lo = Math.min(...bars.map(b => b.l))
    lines.push(`Hi ${hi.toFixed(2)}  Lo ${lo.toFixed(2)}`)
  } else lines.push('No intraday data')
  lines.push(p.stopLoss === null ? 'No stop set' : '- - -  stop line')
  lines.push(p.stopLoss === null ? 'Tap: set stop' : 'Tap: adjust stop', 'Swipe: prev/next', '2xTap: back')
  return lines.join('\n')
}

export function adjustScreen(p: Position, proposed: number, step: number, limitHit: boolean): string {
  const base = p.stopLoss
  const delta = base === null ? '(new)' : `(${signedMoney(proposed - base, p.currency)})`
  return [
    `ADJUST STOP LOSS - ${p.ticker}  ${p.side}`,
    `Current: ${base === null ? 'none' : money(base, p.currency)}     Price: ${money(p.currentPrice, p.currency)}`,
    limitHit ? `>> LIMIT: ${money(proposed, p.currency)} <<` : `>> New: ${money(proposed, p.currency)} <<  ${delta}`,
    `${signed(((proposed - p.currentPrice) / p.currentPrice) * 100)}% from price    step ${money(step, p.currency)}`,
  ].join('\n')
}

export function adjustSide(p: Position): string {
  const towards = p.side === 'LONG' ? 'tighter' : 'looser'
  const away = p.side === 'LONG' ? 'looser' : 'tighter'
  return [`Up: raise (${towards})`, `Down: lower (${away})`, 'Tap: send to IBKR', '2xTap: cancel'].join('\n')
}

export function sendingScreen(p: Position, price: number): string {
  const side = p.side === 'LONG' ? 'SELL' : 'BUY'
  return ['SENDING ORDER...', '', `${p.ticker}  STP ${side} ${p.quantity} @ ${money(price, p.currency)}  GTC`].join('\n')
}

export function successScreen(p: Position, previous: number | null, price: number, orderId: number, action: string, mode: 'mock' | 'ibkr'): string {
  return [
    `OK  STOP LOSS ${action === 'created' ? 'CREATED' : 'UPDATED'}`,
    '',
    p.ticker,
    `${previous === null ? 'none' : money(previous, p.currency)}  ->  ${money(price, p.currency)}`,
    mode === 'mock' ? `Order #${orderId} accepted (demo mode).` : `Order #${orderId} confirmed by IBKR.`,
    '',
    'Tap: back to positions',
  ].join('\n')
}

export function failureScreen(p: Position, price: number, error: string, code: ErrorCode): string {
  return [
    code === 'TIMEOUT' ? 'X  REQUEST TIMEOUT' : 'X  ORDER FAILED',
    '',
    `${p.ticker}  stop ${money(price, p.currency)}`,
    `Error: ${error.slice(0, 120)}`,
    '',
    'Tap: retry     2xTap: back',
  ].join('\n')
}

const ERROR_TEXT: Partial<Record<ErrorCode, [string, string]>> = {
  BACKEND_OFFLINE: ['BACKEND OFFLINE', 'Start the server: npm run server'],
  NOT_CONNECTED: ['IBKR NOT CONNECTED', 'Start IB Gateway on your PC'],
  SESSION_EXPIRED: ['SESSION EXPIRED', 'Reauthenticate in IB Gateway'],
  NO_ACCOUNT: ['NO ACCOUNT FOUND', 'Check your IBKR paper login'],
  TIMEOUT: ['REQUEST TIMEOUT', 'IBKR did not answer in 10s'],
}

export function errorScreen(code: ErrorCode, message: string, retryIn: number): string {
  const [title, hint] = ERROR_TEXT[code] ?? ['ERROR', 'Something went wrong']
  return [
    title,
    '',
    hint,
    message.slice(0, 140),
    '',
    `Retrying in ${retryIn}s...`,
    'Tap: retry now     2xTap: exit',
  ].join('\n')
}

export function loadingScreen(): string {
  return 'SL MANAGER\n\nConnecting to IBKR...'
}

export type Side = 'LONG' | 'SHORT'

export interface Position {
  conid: number
  ticker: string
  name: string
  side: Side
  currency: string
  quantity: number
  avgCost: number
  currentPrice: number
  pnl: number
  pnlPct: number
  stopLoss: number | null
  stopOrderId: number | null
  tickRules: TickRule[]
}

export interface TickRule {
  lowerEdge: number
  increment: number
}

export interface Bar {
  t: number
  o: number
  h: number
  l: number
  c: number
}

export type ErrorCode =
  | 'NOT_CONNECTED'
  | 'SESSION_EXPIRED'
  | 'NO_ACCOUNT'
  | 'TIMEOUT'
  | 'ORDER_REJECTED'
  | 'INVALID_PRICE'
  | 'BACKEND_OFFLINE'
  | 'UNKNOWN'

export interface ApiError {
  error: string
  code: ErrorCode
}

export interface StatusResponse {
  ok: boolean
  mode: 'mock' | 'ibkr'
  accountId: string | null
  marketOpen: boolean
  code?: ErrorCode
  error?: string
}

export interface PositionsResponse {
  positions: Position[]
  marketOpen: boolean
  mode: 'mock' | 'ibkr'
  fetchedAt: number
}

export interface PricesResponse {
  prices: Record<number, number>
}

export interface StopLossRequest {
  conid: number
  price: number
}

export interface StopLossResponse {
  ok: true
  action: 'created' | 'modified'
  orderId: number
  previous: number | null
  price: number
}

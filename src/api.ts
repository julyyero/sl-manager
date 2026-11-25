import type { ApiError, Bar, ErrorCode, PositionsResponse, PricesResponse, StatusResponse, StopLossResponse } from '../shared/types'

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? ''
const TIMEOUT_MS = 10_000

export class ApiFailure extends Error {
  constructor(message: string, public code: ErrorCode) {
    super(message)
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(BASE + path, {
      ...init,
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    })
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw new ApiFailure('Request timeout', 'TIMEOUT')
    throw new ApiFailure('Backend unreachable', 'BACKEND_OFFLINE')
  } finally {
    clearTimeout(timer)
  }
  let body: unknown
  try {
    body = await res.json()
  } catch {
    // Vite's proxy answers 5xx with an empty/HTML body when the backend process is down.
    throw new ApiFailure(res.status >= 500 ? 'Backend unreachable' : `Malformed response (HTTP ${res.status})`, res.status >= 500 ? 'BACKEND_OFFLINE' : 'UNKNOWN')
  }
  if (!res.ok) {
    const e = body as Partial<ApiError>
    throw new ApiFailure(e.error ?? `HTTP ${res.status}`, e.code ?? 'UNKNOWN')
  }
  return body as T
}

export const api = {
  status: () => call<StatusResponse>('/api/status'),
  positions: () => call<PositionsResponse>('/api/positions'),
  prices: (conids: number[]) => call<PricesResponse>(`/api/prices?conids=${conids.join(',')}`),
  history: (conid: number) => call<{ bars: Bar[] }>(`/api/history/${conid}`).then(r => r.bars),
  setStop: (conid: number, price: number) =>
    call<StopLossResponse>('/api/stop-loss', { method: 'POST', body: JSON.stringify({ conid, price }) }),
}

import type { Bar } from '../shared/types'

export const CHART_W = 288
export const CHART_H = 144

// Greyscale 0-15 as the G2 renders it; the SDK maps PNG luminance to 4-bit green.
const grey = (level: number) => {
  const v = Math.round((level / 15) * 255)
  return `rgb(${v},${v},${v})`
}

export interface ChartOptions {
  stop: number | null
  entry: number
  current: number
  editing: boolean
}

export interface ChartRange {
  min: number
  max: number
}

export function chartRange(bars: Bar[], opts: Pick<ChartOptions, 'stop' | 'current'>): ChartRange {
  const values = [...bars.map(b => b.c), opts.current]
  if (opts.stop !== null) values.push(opts.stop)
  let min = Math.min(...values)
  let max = Math.max(...values)
  if (max - min < max * 0.002) {
    min -= max * 0.001
    max += max * 0.001
  }
  // Generous padding keeps the stop line off the frame edge, where it is unreadable on glass.
  const pad = (max - min) * 0.1 + max * 0.0005
  return { min: min - pad, max: max + pad }
}

// Wider range for adjust mode, held fixed while swiping so the stop line visibly travels instead of
// the axis rescaling around it.
export function adjustRange(bars: Bar[], opts: Pick<ChartOptions, 'stop' | 'current'>): ChartRange {
  const r = chartRange(bars, opts)
  const span = r.max - r.min
  return { min: r.min - span * 0.3, max: r.max + span * 0.3 }
}

export async function renderChart(bars: Bar[], opts: ChartOptions, range?: ChartRange): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  canvas.width = CHART_W
  canvas.height = CHART_H
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, CHART_W, CHART_H)

  const { min, max } = range ?? chartRange(bars, opts)
  const plotW = CHART_W - 8
  const y = (p: number) => Math.round((1 - (p - min) / (max - min)) * (CHART_H - 1)) + 0.5
  const x = (i: number) => Math.round((i / Math.max(1, bars.length - 1)) * (plotW - 1)) + 0.5

  ctx.strokeStyle = grey(3)
  ctx.lineWidth = 1
  ctx.strokeRect(0.5, 0.5, CHART_W - 1, CHART_H - 1)

  ctx.setLineDash([1, 4])
  ctx.strokeStyle = grey(4)
  ctx.beginPath()
  ctx.moveTo(0, y(opts.entry))
  ctx.lineTo(CHART_W, y(opts.entry))
  ctx.stroke()

  if (opts.stop !== null) {
    ctx.setLineDash(opts.editing ? [10, 4] : [5, 4])
    ctx.strokeStyle = grey(opts.editing ? 11 : 6)
    ctx.lineWidth = opts.editing ? 3 : 2
    ctx.beginPath()
    ctx.moveTo(0, y(opts.stop))
    ctx.lineTo(CHART_W, y(opts.stop))
    ctx.stroke()
  }

  ctx.setLineDash([])
  ctx.strokeStyle = grey(13)
  ctx.lineWidth = 2
  ctx.lineJoin = 'round'
  ctx.beginPath()
  bars.forEach((b, i) => (i ? ctx.lineTo(x(i), y(b.c)) : ctx.moveTo(x(i), y(b.c))))
  ctx.stroke()

  ctx.fillStyle = grey(15)
  ctx.beginPath()
  ctx.arc(x(bars.length - 1), y(opts.current), 3.5, 0, Math.PI * 2)
  ctx.fill()

  const blob: Blob = await new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'),
  )
  return new Uint8Array(await blob.arrayBuffer())
}

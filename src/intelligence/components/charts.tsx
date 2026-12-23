import { useEffect, useRef, useState } from 'react'

export interface SeriesPoint {
  t: number
  v: number
}
export interface Series {
  id: string
  label: string
  color: string
  data: SeriesPoint[]
  dashed?: boolean
}

export function Sparkline({ values, color = 'var(--primary)', width = 96, height = 28 }: { values: number[]; color?: string; width?: number; height?: number }) {
  if (values.length < 2) {
    return (
      <span className="text-xs" style={{ color: 'var(--muted)' }}>
        no data
      </span>
    )
  }
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const points = values.map((v, i) => `${(i / (values.length - 1)) * width},${height - 2 - ((v - min) / span) * (height - 4)}`).join(' ')
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="30-day APY trend">
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

interface LineChartProps {
  series: Series[]
  height?: number
  formatY?: (v: number) => string
  /** Message shown when no series has data. */
  emptyText?: string
}

const PAD = { left: 52, right: 14, top: 12, bottom: 26 }

const dateLabel = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** Interactive multi-series line chart: hover for exact values, click the legend to hide a series. */
export function LineChart({ series, height = 260, formatY = (v) => v.toFixed(2), emptyText = 'No data to chart yet.' }: LineChartProps) {
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [hover, setHover] = useState<number | null>(null)
  const ref = useRef<SVGSVGElement>(null)
  const [width, setWidth] = useState(640)

  const visible = series.filter((s) => !hidden.has(s.id) && s.data.length > 0)
  const all = visible.flatMap((s) => s.data)

  useEffect(() => {
    const node = ref.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setWidth(Math.max(320, node.getBoundingClientRect().width)))
    observer.observe(node)
    setWidth(Math.max(320, node.getBoundingClientRect().width))
    return () => observer.disconnect()
  }, [])

  let geometry: { tMin: number; tMax: number; vMin: number; vMax: number } | undefined
  if (all.length > 0) {
    const tMin = Math.min(...all.map((p) => p.t))
    const tMax = Math.max(...all.map((p) => p.t))
    const vMin = Math.min(...all.map((p) => p.v))
    const vMax = Math.max(...all.map((p) => p.v))
    const pad = (vMax - vMin || Math.abs(vMax) || 1) * 0.1
    geometry = { tMin, tMax: tMax === tMin ? tMin + 1 : tMax, vMin: vMin - pad, vMax: vMax + pad }
  }

  if (!geometry) {
    return (
      <div className="well flex items-center justify-center p-8 text-sm" style={{ minHeight: height, color: 'var(--muted)' }}>
        {emptyText}
      </div>
    )
  }

  const innerW = width - PAD.left - PAD.right
  const innerH = height - PAD.top - PAD.bottom
  const x = (t: number) => PAD.left + ((t - geometry.tMin) / (geometry.tMax - geometry.tMin)) * innerW
  const y = (v: number) => PAD.top + (1 - (v - geometry.vMin) / (geometry.vMax - geometry.vMin)) * innerH
  const yTicks = Array.from({ length: 5 }, (_, i) => geometry.vMin + ((geometry.vMax - geometry.vMin) * i) / 4)
  const xTicks = Array.from({ length: 5 }, (_, i) => geometry.tMin + ((geometry.tMax - geometry.tMin) * i) / 4)

  const times = [...new Set(all.map((p) => p.t))].sort((a, b) => a - b)
  const hoverT = hover === null ? undefined : times.reduce((best, t) => (Math.abs(t - hover) < Math.abs(best - hover) ? t : best), times[0])
  const valueAt = (s: Series, t: number): number | undefined => {
    let found: SeriesPoint | undefined
    for (const p of s.data) if (p.t <= t) found = p
    return found && t - found.t <= 3 * 86_400_000 ? found.v : undefined
  }

  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const px = ((event.clientX - rect.left) / rect.width) * width
    setHover(geometry.tMin + ((px - PAD.left) / innerW) * (geometry.tMax - geometry.tMin))
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Series">
        {series.map((s) => {
          const off = hidden.has(s.id)
          return (
            <button
              key={s.id}
              type="button"
              aria-pressed={!off}
              onClick={() => setHidden((prev) => { const next = new Set(prev); if (next.has(s.id)) next.delete(s.id); else next.add(s.id); return next })}
              className="flex min-h-8 items-center gap-2 rounded-full px-3 text-xs font-bold transition-opacity"
              style={{ background: 'var(--card-2)', color: 'var(--text)', opacity: off ? 0.45 : 1, border: '1px solid var(--border)' }}
            >
              <span className="size-2.5 rounded-full" style={{ background: s.color }} />
              {s.label}
            </button>
          )
        })}
      </div>
      <svg
        ref={ref}
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label="Line chart"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        style={{ touchAction: 'pan-y' }}
      >
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} stroke="var(--border)" />
            <text x={PAD.left - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">
              {formatY(v)}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={x(t)} y={height - 6} textAnchor="middle" fontSize="11" fill="var(--muted)">
            {dateLabel(t)}
          </text>
        ))}
        {visible.map((s) => (
          <polyline
            key={s.id}
            points={s.data.map((p) => `${x(p.t)},${y(p.v)}`).join(' ')}
            fill="none"
            stroke={s.color}
            strokeWidth="2"
            strokeDasharray={s.dashed ? '5 4' : undefined}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {hoverT !== undefined ? (
          <g>
            <line x1={x(hoverT)} x2={x(hoverT)} y1={PAD.top} y2={height - PAD.bottom} stroke="var(--muted)" strokeDasharray="3 3" />
            {visible.map((s) => {
              const v = valueAt(s, hoverT)
              return v === undefined ? null : <circle key={s.id} cx={x(hoverT)} cy={y(v)} r="4" fill={s.color} stroke="var(--card)" strokeWidth="2" />
            })}
          </g>
        ) : null}
      </svg>
      {hoverT !== undefined ? (
        <div className="mt-2 rounded-xl p-3 text-xs" style={{ background: 'var(--card-2)', color: 'var(--text-2)' }} aria-live="polite">
          <p className="mb-1 font-bold" style={{ color: 'var(--text)' }}>
            {new Date(hoverT).toLocaleDateString(undefined, { dateStyle: 'medium' })}
          </p>
          <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
            {visible.map((s) => {
              const v = valueAt(s, hoverT)
              return (
                <span key={s.id} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full" style={{ background: s.color }} />
                    {s.label}
                  </span>
                  <span className="font-semibold tabular-nums" style={{ color: 'var(--text)' }}>
                    {v === undefined ? 'no data' : formatY(v)}
                  </span>
                </span>
              )
            })}
          </div>
        </div>
      ) : null}
    </div>
  )
}

export interface Slice {
  id: string
  label: string
  value: number
  color: string
}

/** Donut chart with hover and keyboard focus on each slice. */
export function DonutChart({ slices, size = 200, center }: { slices: Slice[]; size?: number; center?: { title: string; subtitle: string } }) {
  const [active, setActive] = useState<string | null>(null)
  const total = slices.reduce((s, x) => s + x.value, 0)
  if (total <= 0) return null
  const radius = size / 2 - 14
  const circumference = 2 * Math.PI * radius
  const offsets = slices.map((_, i) => slices.slice(0, i).reduce((sum, x) => sum + (x.value / total) * circumference, 0))
  const current = slices.find((s) => s.id === active)
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Allocation donut chart" className="shrink-0">
      <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
        {slices.map((s, index) => {
          const length = (s.value / total) * circumference
          const dash = `${Math.max(0, length - 2)} ${circumference - Math.max(0, length - 2)}`
          const node = (
            <circle
              key={s.id}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={s.color}
              strokeWidth={active === s.id ? 26 : 20}
              strokeDasharray={dash}
              strokeDashoffset={-offsets[index]}
              tabIndex={0}
              role="img"
              aria-label={`${s.label} ${((s.value / total) * 100).toFixed(1)}%`}
              onPointerEnter={() => setActive(s.id)}
              onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(s.id)}
              onBlur={() => setActive(null)}
              style={{ transition: 'stroke-width 0.15s ease', outline: 'none' }}
            />
          )
          return node
        })}
      </g>
      <text x="50%" y="47%" textAnchor="middle" fontSize="20" fontWeight="800" fill="var(--text)">
        {current ? `${((current.value / total) * 100).toFixed(1)}%` : center?.title}
      </text>
      <text x="50%" y="60%" textAnchor="middle" fontSize="11" fill="var(--muted)">
        {current ? current.label.slice(0, 22) : center?.subtitle}
      </text>
    </svg>
  )
}
